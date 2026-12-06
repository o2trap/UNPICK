"""Validate an exported ONNX stem model against the reference PyTorch Demucs implementation.

Implements the exact same pipeline the browser uses (numpy STFT, segmenting, overlap-add)
and compares each exported stem with demucs.apply.apply_model(). Where the synthetic fixture
has the true stem (drums, bass), also reports the SDR of the stem-free residual.
Usage: python validate.py <checkpoint.th> <model.onnx> <fixture_prefix> [source[,source...]]
  source defaults to drums; for htdemucs_6s pass guitar,piano (the fixture has no guitar or
  piano ground truth, so only ONNX-vs-PyTorch agreement is reported for those).
"""
import sys
import numpy as np
import soundfile as sf
import onnxruntime as ort
import torch

SEG = 343980
NFFT, HOP = 4096, 1024


def hann(n):
    return 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(n) / n)  # periodic, like torch.hann_window


def reflect(x, l, r):
    return np.pad(x, ((0, 0), (l, r)), mode="reflect")


def spec(x):
    """demucs HTDemucs._spec: x [C, L] -> complex [C, 2048, ceil(L/1024)]"""
    le = int(np.ceil(x.shape[-1] / HOP))
    pad = HOP // 2 * 3
    x = reflect(x, pad, pad + le * HOP - x.shape[-1])
    x = reflect(x, NFFT // 2, NFFT // 2)  # torch.stft center=True
    nfr = 1 + (x.shape[-1] - NFFT) // HOP
    w = hann(NFFT)
    idx = np.arange(NFFT)[None, :] + HOP * np.arange(nfr)[:, None]
    frames = x[:, idx] * w  # [C, nfr, NFFT]
    z = np.fft.rfft(frames, axis=-1) / np.sqrt(NFFT)  # normalized=True
    z = z.transpose(0, 2, 1)[:, :-1, :]  # drop nyquist
    return z[:, :, 2:2 + le]


def ispec(z, length):
    """demucs HTDemucs._ispec: complex [C, 2048, T] -> [C, length]"""
    C, F, T = z.shape
    z = np.concatenate([z, np.zeros((C, 1, T), z.dtype)], axis=1)
    z = np.pad(z, ((0, 0), (0, 0), (2, 2)))
    pad = HOP // 2 * 3
    le = HOP * int(np.ceil(length / HOP)) + 2 * pad
    w = hann(NFFT)
    frames = np.fft.irfft(z.transpose(0, 2, 1), n=NFFT, axis=-1) * np.sqrt(NFFT) * w
    nfr = frames.shape[1]
    total = NFFT + HOP * (nfr - 1)
    out = np.zeros((C, total))
    wsum = np.zeros(total)
    for f in range(nfr):
        out[:, f * HOP:f * HOP + NFFT] += frames[:, f]
        wsum[f * HOP:f * HOP + NFFT] += w * w
    out = out / np.where(wsum > 1e-11, wsum, 1.0)
    out = out[:, NFFT // 2:NFFT // 2 + le]  # center=True trim, length=le
    return out[:, pad:pad + length]


def run_segment(sess, full, off, length, sources):
    """Like demucs TensorChunk.padded(): centre the chunk in a SEG window, using real
    neighbouring audio as context and zeros beyond the track edges."""
    L = length
    delta = SEG - L
    start = off - delta // 2
    x = np.zeros((2, SEG), np.float32)
    s0, s1 = max(0, start), min(full.shape[-1], start + SEG)
    x[:, s0 - start:s1 - start] = full[:, s0:s1]
    z = spec(x)
    mag = np.stack([z[0].real, z[0].imag, z[1].real, z[1].imag])[None].astype(np.float32)
    names = [f"{s}_{k}" for s in sources for k in ("spec", "wave")]
    outs = dict(zip(names, sess.run(names, {"mix": x[None], "mag": mag})))
    res = {}
    for s in sources:
        ds, dw = outs[f"{s}_spec"], outs[f"{s}_wave"]
        assert ds.shape == (1, 4, 2048, 336) and dw.shape == (1, 2, SEG), (ds.shape, dw.shape)
        zc = ds[0].reshape(2, 2, 2048, -1)
        zc = zc[:, 0] + 1j * zc[:, 1]
        stem = dw[0] + ispec(zc, SEG)
        res[s] = stem[:, delta // 2:delta // 2 + L]
    return res


def separate(sess, mix, sources, overlap=0.25):
    ref = mix.mean(0)
    mu, sd = ref.mean(), ref.std()
    x = (mix - mu) / sd
    n = x.shape[-1]
    stride = int((1 - overlap) * SEG)
    w = np.concatenate([np.arange(1, SEG // 2 + 1), np.arange(SEG - SEG // 2, 0, -1)]).astype(np.float64)
    w /= w.max()
    out = {s: np.zeros_like(x, dtype=np.float64) for s in sources}
    ws = np.zeros(n)
    for off in range(0, n, stride):
        seg = run_segment(sess, x, off, min(SEG, n - off), sources)
        for s, d in seg.items():
            cl = d.shape[-1]
            out[s][:, off:off + cl] += w[:cl] * d
        ws[off:off + cl] += w[:cl]
    return {s: o / ws * sd + mu for s, o in out.items()}


def sdr(ref, est):
    return 10 * np.log10(np.sum(ref ** 2) / (np.sum((ref - est) ** 2) + 1e-12))


def main():
    ckpt, onnx_path, fx = sys.argv[1:4]
    sources = (sys.argv[4] if len(sys.argv) > 4 else "drums").split(",")
    import os
    mix, sr = sf.read(f"{fx}_mix.wav", dtype="float32")
    mix = mix.T
    so = ort.SessionOptions()
    # Same setting the app uses for the low-memory (v2) models (lowMemoryGraph).
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    sess = ort.InferenceSession(onnx_path, so, providers=["CPUExecutionProvider"])
    import time
    t0 = time.time()
    stems = separate(sess, mix.astype(np.float64), sources)
    print(f"onnx separate: {time.time()-t0:.1f}s for {mix.shape[-1]/sr:.1f}s audio")

    from demucs.states import load_model
    from demucs.apply import apply_model
    torch.backends.mha.set_fastpath_enabled(False)
    model = load_model(ckpt).eval()
    wav = torch.from_numpy(mix)
    ref = wav.mean(0)
    w = (wav - ref.mean()) / ref.std()
    with torch.no_grad():
        o = apply_model(model, w[None], shifts=0, split=True, overlap=0.25, progress=False)[0]
    o = o * ref.std() + ref.mean()
    for source in sources:
        drums = stems[source]
        ref_drums = o[model.sources.index(source)].numpy()
        print(f"ONNX vs PyTorch {source}: SDR {sdr(ref_drums, drums):.1f} dB, max abs diff {np.abs(ref_drums-drums).max():.2e}, "
              f"stem rms {np.sqrt(np.mean(ref_drums ** 2)):.2e}")
        if os.path.exists(f"{fx}_{source}.wav"):
            true_drums = sf.read(f"{fx}_{source}.wav", dtype="float32")[0].T
            nod = sf.read(f"{fx}_no{source}.wav", dtype="float32")[0].T
            print(f"{source} stem SDR vs truth: onnx {sdr(true_drums, drums):.2f} dB, torch {sdr(true_drums, ref_drums):.2f} dB")
            resid = mix - drums
            print(f"no-{source} SDR vs truth: {sdr(nod, resid):.2f} dB (input mix baseline {sdr(nod, mix):.2f} dB)")


if __name__ == "__main__":
    main()
