# Model assets

`htdemucs-ft-drums-v1/` holds the separation network that DRUMLESS downloads **into the browser** and runs locally. Nothing here is executed on a server.

| File | Purpose |
| --- | --- |
| `manifest.json` | Model id, total size, SHA-256 of the whole model and of every part |
| `part-00.bin`, `part-01.bin` | The ONNX model split into ≤45 MB pieces (fits GitHub's 50 MB soft limit and static hosting limits) |

## What the model is

- **Network:** HTDemucs v4 (Hybrid Transformer Demucs), the fine-tuned **drums** specialist from Meta AI's `htdemucs_ft` bundle (checkpoint `f7e0c4bc-ba3fe64a.th`, SHA-256 `ba3fe64ae8ef66ac9a4857222ce48efbdc5eb3ad375cb79dd13debee5aaa4066`).
- **Licence:** MIT (Demucs code and pretrained weights, © Meta Platforms, Inc.).
- **Format:** ONNX opset 17. Weights stored as float16 (lossless: the official checkpoint is itself float16) and cast to float32 at load, so compute is float32. 90.4 MB total.
- **Graph I/O:** `mix [1,2,343980]` + `mag [1,4,2048,336]` → `drums_spec [1,4,2048,336]` + `drums_wave [1,2,343980]`. The STFT/iSTFT run in TypeScript (`src/lib/dsp/stft.ts`) because ONNX has no iSTFT op and ONNX Runtime's WebGPU backend has no STFT kernel.

## Rebuilding the model (optional)

The committed parts are ready to deploy. To regenerate them from the official checkpoint:

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r scripts/model/requirements.txt
curl -L -o f7e0c4bc-ba3fe64a.th https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/f7e0c4bc-ba3fe64a.th
python scripts/model/export_onnx.py f7e0c4bc-ba3fe64a.th htdemucs_ft_drums.onnx   # verifies the checksum
python scripts/model/fp16_weights.py htdemucs_ft_drums.onnx htdemucs_ft_drums_fp16.onnx
python scripts/model/make_fixture.py fx 20                                       # synthetic test song
python scripts/model/validate.py f7e0c4bc-ba3fe64a.th htdemucs_ft_drums_fp16.onnx fx   # ONNX vs PyTorch
node scripts/model/split_model.mjs htdemucs_ft_drums_fp16.onnx public/models/htdemucs-ft-drums-v1 htdemucs-ft-drums-v1
```

If you change the model, bump the directory/id (e.g. `-v2`) and update `src/lib/separation/model-config.ts`. Part URLs carry their hash, so browsers never mix cached parts from different versions.

## Hosting the model elsewhere

By default the model is served from this app's own `/models/` path. To serve it from a CDN or object store instead, upload the `htdemucs-ft-drums-v1/` directory and set:

```
NEXT_PUBLIC_MODEL_BASE_URL=https://cdn.example.com/models
```

The host must send `Access-Control-Allow-Origin` (the app's origin or `*`) and `Cross-Origin-Resource-Policy: cross-origin`, because the app is cross-origin isolated (COEP `require-corp`). Inference still runs entirely in the user's browser — the CDN only serves static weight files.
