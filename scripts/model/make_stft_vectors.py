"""Write reference STFT/iSTFT vectors computed by Demucs' own PyTorch code, for the TS unit tests."""
import sys
import numpy as np
import torch
from demucs.htdemucs import HTDemucs

out = sys.argv[1]
rng = np.random.default_rng(7)
L = 20000
x = rng.standard_normal((1, 1, L)).astype(np.float32)
m = HTDemucs(sources=["drums", "bass", "other", "vocals"])
z = m._spec(torch.from_numpy(x))[0, 0]  # [2048, T] complex
y = m._ispec(z[None, None] * 0.5 + 0.1j, length=L)[0, 0]  # perturbed spectrum -> waveform
x.tofile(f"{out}/stft_x.f32")
np.stack([z.real.numpy(), z.imag.numpy()]).astype(np.float32).tofile(f"{out}/stft_z.f32")
y.numpy().astype(np.float32).tofile(f"{out}/istft_y.f32")
print(z.shape)
