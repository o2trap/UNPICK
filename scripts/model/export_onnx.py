"""Export a Demucs v4 (HTDemucs) network to ONNX for browser inference: one of the four
fine-tuned specialists (drums, bass, vocals or other, from Meta's htdemucs_ft bundle), or the
six-source htdemucs_6s network restricted to its guitar and piano outputs.

The STFT / iSTFT are deliberately kept OUTSIDE the ONNX graph: ONNX Runtime Web's
WebGPU backend does not implement the DFT/STFT ops and ONNX has no iSTFT op, so the
browser computes them in TypeScript (src/lib/dsp/stft.ts) with identical maths to
`demucs.spec.spectro` / `ispectro`.

Graph inputs
  mix  float32 [1, 2, 343980]        time-domain stereo segment (already normalised)
  mag  float32 [1, 4, 2048, 336]     complex-as-channels spectrogram of `mix`
                                     (channel order: L.re, L.im, R.re, R.im)
Graph outputs (<src> is the instrument, e.g. drums; one pair per exported source, in the order
given on the command line)
  <src>_spec  float32 [1, 4, 2048, 336]  stem estimate, freq branch, complex-as-channels
  <src>_wave  float32 [1, 2, 343980]     stem estimate, time branch

Final stem = <src>_wave + iSTFT(<src>_spec).

Usage: python export_onnx.py <checkpoint.th> <out.onnx> [drums|bass|vocals|other|guitar,piano]
  The source argument is a comma-separated list of sources the checkpoint has. htdemucs_ft
  specialists export one source; htdemucs_6s (5c90dfd2-34c22ccb.th) exports guitar,piano by
  default — its other four outputs are skipped because the htdemucs_ft specialists are better.
"""
import hashlib
import sys

import torch
from torch import nn
from demucs.states import load_model

SEGMENT = 343980  # int(44100 * 7.8): HTDemucs training segment
FREQS = 2048
FRAMES = 336      # ceil(SEGMENT / 1024)


# Known checkpoints: SHA-256 prefix -> (bundle, sources it may be exported for).
# The four htdemucs_ft specialists each export their own instrument; htdemucs_6s is a single
# six-source network (drums, bass, other, vocals, guitar, piano) exported for guitar + piano.
CHECKPOINTS = {
    "ba3fe64a": ("htdemucs_ft", {"drums"}),            # f7e0c4bc-ba3fe64a.th
    "e57c48e6": ("htdemucs_ft", {"bass"}),             # d12395a8-e57c48e6.th
    "ef3bcb9c": ("htdemucs_ft", {"other"}),            # 92cfc3b6-ef3bcb9c.th
    "f3cf25b2": ("htdemucs_ft", {"vocals"}),           # 04573f0d-f3cf25b2.th
    "34c22ccb": ("htdemucs_6s", {"guitar", "piano"}),  # 5c90dfd2-34c22ccb.th
}


class HeadwiseMHA(nn.Module):
    """Drop-in replacement for nn.MultiheadAttention (batch_first, no masks, eval) that computes
    attention one head at a time. Mathematically identical, but the [heads, Lq, Lk] score
    tensor (220 MB per layer for HTDemucs' 2688-token self-attention) is never materialised at
    once: each head's 28 MB scores are freed before the next head starts. This brings the
    model's peak inference memory within iPhone Safari's ~1.5-2 GB per-tab limit."""

    def __init__(self, mha: nn.MultiheadAttention):
        super().__init__()
        assert mha.batch_first and mha._qkv_same_embed_dim and mha.in_proj_bias is not None
        self.h = mha.num_heads
        self.d = mha.embed_dim // mha.num_heads
        self.w = mha.in_proj_weight
        self.b = mha.in_proj_bias
        self.out = mha.out_proj

    def forward(self, q, k, v, attn_mask=None, key_padding_mask=None, need_weights=False, **_):
        assert attn_mask is None and key_padding_mask is None
        E = self.h * self.d
        scale = self.d ** -0.5
        heads = []
        dep = None
        for i in range(self.h):
            sl = slice(i * self.d, (i + 1) * self.d)
            qi = nn.functional.linear(q, self.w[sl], self.b[sl])
            if dep is not None:
                # Zero-valued data dependency on the previous head, so runtimes cannot schedule
                # every head's score matrix concurrently (which would undo the memory saving).
                qi = qi + dep
            ki = nn.functional.linear(k, self.w[E + i * self.d:E + (i + 1) * self.d], self.b[E + i * self.d:E + (i + 1) * self.d])
            vi = nn.functional.linear(v, self.w[2 * E + i * self.d:2 * E + (i + 1) * self.d], self.b[2 * E + i * self.d:2 * E + (i + 1) * self.d])
            a = torch.softmax((qi * scale) @ ki.transpose(-1, -2), dim=-1)
            hi = a @ vi
            heads.append(hi)
            dep = hi[:, :1, :1] * 0.0
        return self.out(torch.cat(heads, dim=-1)), None


def headwise_attention(model: nn.Module) -> int:
    """Swap every nn.MultiheadAttention in the model for HeadwiseMHA. Returns the count."""
    n = 0
    for parent in model.modules():
        for name, child in list(parent.named_children()):
            if isinstance(child, nn.MultiheadAttention):
                setattr(parent, name, HeadwiseMHA(child))
                n += 1
    return n


class FreqChunkedConv2d(nn.Module):
    """Drop-in replacement for a stride-1 nn.Conv2d that convolves the input in frequency
    strips (with the kernel's halo rows), then concatenates. Mathematically identical, but
    ONNX Runtime's im2col workspace shrinks by the chunk count: HTDemucs' last decoder
    rewrite (48 ch, 3x3, 512x336) otherwise needs a ~300 MB temporary buffer."""

    def __init__(self, conv: nn.Conv2d, chunks: int = 8):
        super().__init__()
        assert conv.stride == (1, 1) and conv.dilation == (1, 1) and conv.groups == 1
        assert isinstance(conv.padding, tuple)
        self.conv = conv
        self.chunks = chunks
        self.kh = conv.kernel_size[0]
        self.ph, self.pw = conv.padding

    def forward(self, x):
        Fq = x.shape[2]
        out_rows = Fq + 2 * self.ph - self.kh + 1
        xp = nn.functional.pad(x, (0, 0, self.ph, self.ph))
        step = -(-out_rows // self.chunks)
        parts = []
        for r0 in range(0, out_rows, step):
            r1 = min(out_rows, r0 + step)
            parts.append(nn.functional.conv2d(xp[:, :, r0:r1 + self.kh - 1], self.conv.weight, self.conv.bias, 1, (0, self.pw)))
        return torch.cat(parts, dim=2)


def chunk_decoder_convs(model: nn.Module) -> int:
    """Wrap the frequency-branch decoder 'rewrite' convolutions (the im2col memory peak)."""
    n = 0
    for dec in model.decoder:
        if isinstance(dec.rewrite, nn.Conv2d) and dec.rewrite.stride == (1, 1) and dec.rewrite.kernel_size != (1, 1):
            dec.rewrite = FreqChunkedConv2d(dec.rewrite)
            n += 1
    return n


class StemCore(nn.Module):
    """Returns (spec, wave) for each requested source, flattened: s0_spec, s0_wave, s1_spec, ..."""

    def __init__(self, m, sources):
        super().__init__()
        self.m = m
        self.srcs = [m.sources.index(s) for s in sources]

    def forward(self, mix, mag):
        m = self.m
        x = mag
        B, C, Fq, T = x.shape
        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = x.std(dim=(1, 2, 3), keepdim=True)
        x = (x - mean) / (1e-5 + std)
        xt = mix
        meant = xt.mean(dim=(1, 2), keepdim=True)
        stdt = xt.std(dim=(1, 2), keepdim=True)
        xt = (xt - meant) / (1e-5 + stdt)

        saved, saved_t, lengths, lengths_t = [], [], [], []
        for idx, encode in enumerate(m.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(m.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = m.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and m.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + m.freq_emb_scale * emb
            saved.append(x)

        if m.crosstransformer:
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = x.reshape(b, c, f * t)
                x = m.channel_upsampler(x)
                x = x.reshape(b, -1, f, t)
                xt = m.channel_upsampler_t(xt)
            x, xt = m.crosstransformer(x, xt)
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = x.reshape(b, c, f * t)
                x = m.channel_downsampler(x)
                x = x.reshape(b, -1, f, t)
                xt = m.channel_downsampler_t(xt)

        for idx, decode in enumerate(m.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))
            offset = m.depth - len(m.tdecoder)
            if idx >= offset:
                tdec = m.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip, length_t)

        S = len(m.sources)
        x = x.view(B, S, -1, Fq, T)
        x = x * std[:, None] + mean[:, None]
        xt = xt.view(B, S, -1, SEGMENT)
        xt = xt * stdt[:, None] + meant[:, None]
        out = []
        for i in self.srcs:
            out += [x[:, i], xt[:, i]]
        return tuple(out)


def main():
    ckpt, out = sys.argv[1], sys.argv[2]
    digest = hashlib.sha256(open(ckpt, "rb").read()).hexdigest()
    assert digest[:8] in CHECKPOINTS, f"unknown checkpoint {digest[:8]}"
    bundle, allowed = CHECKPOINTS[digest[:8]]
    default = "guitar,piano" if bundle == "htdemucs_6s" else next(iter(allowed))
    sources = (sys.argv[3] if len(sys.argv) > 3 else default).split(",")
    assert set(sources) <= allowed, f"checkpoint {digest[:8]} ({bundle}) exports {sorted(allowed)}, not {sources}"
    # The fused "fast path" MHA kernel has no ONNX symbolic; use the decomposed path.
    torch.backends.mha.set_fastpath_enabled(False)
    model = load_model(ckpt)
    model.eval()
    assert model.cac and model.nfft == 4096 and model.samplerate == 44100 and model.audio_channels == 2
    assert int(model.segment * model.samplerate) == SEGMENT, model.segment
    mix = torch.randn(1, 2, SEGMENT)
    mag = torch.randn(1, 4, FREQS, FRAMES)
    with torch.no_grad():
        ref = StemCore(model, sources).eval()(mix, mag)
    swapped = headwise_attention(model)
    chunked = chunk_decoder_convs(model)
    print(f"frequency-chunked decoder convolutions: {chunked}")
    core = StemCore(model, sources).eval()
    with torch.no_grad():
        got = core(mix, mag)
    err = max((a - b).abs().max().item() for a, b in zip(ref, got))
    print(f"head-wise attention: {swapped} layers swapped, max abs diff vs original {err:.2e}")
    assert err < 1e-3, "head-wise attention changed the output"
    with torch.no_grad():
        torch.onnx.export(
            core, (mix, mag), out,
            input_names=["mix", "mag"],
            output_names=[f"{s}_{kind}" for s in sources for kind in ("spec", "wave")],
            opset_version=17,
            do_constant_folding=True,
            dynamo=False,
        )
    print("exported", bundle, ",".join(sources), out)


if __name__ == "__main__":
    main()
