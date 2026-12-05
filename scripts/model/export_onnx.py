"""Export one Demucs v4 (HTDemucs) fine-tuned specialist (drums, bass, vocals or other) to ONNX
for browser inference.

The STFT / iSTFT are deliberately kept OUTSIDE the ONNX graph: ONNX Runtime Web's
WebGPU backend does not implement the DFT/STFT ops and ONNX has no iSTFT op, so the
browser computes them in TypeScript (src/lib/dsp/stft.ts) with identical maths to
`demucs.spec.spectro` / `ispectro`.

Graph inputs
  mix  float32 [1, 2, 343980]        time-domain stereo segment (already normalised)
  mag  float32 [1, 4, 2048, 336]     complex-as-channels spectrogram of `mix`
                                     (channel order: L.re, L.im, R.re, R.im)
Graph outputs (<src> is the instrument, e.g. drums)
  <src>_spec  float32 [1, 4, 2048, 336]  stem estimate, freq branch, complex-as-channels
  <src>_wave  float32 [1, 2, 343980]     stem estimate, time branch

Final stem = <src>_wave + iSTFT(<src>_spec).

Usage: python export_onnx.py <checkpoint.th> <out.onnx> [drums|bass|vocals|other]
"""
import hashlib
import sys

import torch
from torch import nn
from demucs.states import load_model

SEGMENT = 343980  # int(44100 * 7.8): HTDemucs training segment
FREQS = 2048
FRAMES = 336      # ceil(SEGMENT / 1024)


# The four htdemucs_ft specialists: checkpoint SHA-256 prefix per instrument.
CHECKPOINTS = {
    "drums": "ba3fe64a",   # f7e0c4bc-ba3fe64a.th
    "bass": "e57c48e6",    # d12395a8-e57c48e6.th
    "other": "ef3bcb9c",   # 92cfc3b6-ef3bcb9c.th
    "vocals": "f3cf25b2",  # 04573f0d-f3cf25b2.th
}


class StemCore(nn.Module):
    def __init__(self, m, source):
        super().__init__()
        self.m = m
        self.src = m.sources.index(source)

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
        return x[:, self.src], xt[:, self.src]


def main():
    ckpt, out = sys.argv[1], sys.argv[2]
    source = sys.argv[3] if len(sys.argv) > 3 else "drums"
    digest = hashlib.sha256(open(ckpt, "rb").read()).hexdigest()
    assert digest.startswith(CHECKPOINTS[source]), f"checkpoint {digest[:8]} is not the htdemucs_ft {source} model"
    # The fused "fast path" MHA kernel has no ONNX symbolic; use the decomposed path.
    torch.backends.mha.set_fastpath_enabled(False)
    model = load_model(ckpt)
    model.eval()
    assert model.cac and model.nfft == 4096 and model.samplerate == 44100
    core = StemCore(model, source).eval()
    mix = torch.randn(1, 2, SEGMENT)
    mag = torch.randn(1, 4, FREQS, FRAMES)
    with torch.no_grad():
        torch.onnx.export(
            core, (mix, mag), out,
            input_names=["mix", "mag"],
            output_names=[f"{source}_spec", f"{source}_wave"],
            opset_version=17,
            do_constant_folding=True,
            dynamo=False,
        )
    print("exported", source, out)


if __name__ == "__main__":
    main()
