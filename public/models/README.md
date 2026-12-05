# Model assets

`htdemucs-ft-{drums,bass,vocals,other}-v2/` hold the four separation networks that DRUMLESS downloads **into the browser** and runs locally. A model is downloaded only when the user selects that instrument for removal, then kept in Cache Storage. Nothing here is executed on a server.

| Directory | Instrument | Checkpoint | Size |
| --- | --- | --- | --- |
| `htdemucs-ft-drums-v2/` | drums | `f7e0c4bc-ba3fe64a.th` | 90.7 MB |
| `htdemucs-ft-bass-v2/` | bass | `d12395a8-e57c48e6.th` | 90.7 MB |
| `htdemucs-ft-vocals-v2/` | vocals | `04573f0d-f3cf25b2.th` | 90.7 MB |
| `htdemucs-ft-other-v2/` | other | `92cfc3b6-ef3bcb9c.th` | 90.7 MB |

Each directory contains:

| File | Purpose |
| --- | --- |
| `manifest.json` | Model id, total size, SHA-256 of the whole model and of every part |
| `part-00.bin`, `part-01.bin` | The ONNX model split into ≤45 MB pieces (fits GitHub's 50 MB soft limit and static hosting limits) |

## What the models are

- **Network:** HTDemucs v4 (Hybrid Transformer Demucs), the four fine-tuned specialists from Meta AI's `htdemucs_ft` bundle (drums checkpoint SHA-256 `ba3fe64ae8ef66ac9a4857222ce48efbdc5eb3ad375cb79dd13debee5aaa4066`; the export script checks each checkpoint's hash prefix: drums `ba3fe64a`, bass `e57c48e6`, vocals `f3cf25b2`, other `ef3bcb9c`).
- **Licence:** MIT for all four (Demucs code and pretrained weights, © Meta Platforms, Inc.).
- **Format:** ONNX opset 17. Weights stored as float16 (lossless: the official checkpoints are themselves float16) and cast to float32 inside the graph, so compute is float32. About 90.7 MB per model.
- **Low-memory export (v2).** v1 needed about 2.6 GB of browser memory per inference, more than iPhone Safari allows a tab (~1.5–2 GB; Safari then reloads the page with "A problem repeatedly occurred"). v2 is the same network, rearranged so it peaks at about 1.2 GB:
  - attention is computed one head at a time, with a zero-valued data dependency between heads so no runtime can schedule all heads' score matrices at once (`export_onnx.py`, `HeadwiseMHA`);
  - the frequency-branch decoder's 3×3 convolutions run in frequency strips, shrinking ONNX Runtime's im2col workspace (`FreqChunkedConv2d`);
  - the nodes are stored in a memory-aware topological order (`reorder_graph.py`), which ONNX Runtime follows.

  The app runs these models with `graphOptimizationLevel: "disabled"` (`lowMemoryGraph` in `src/lib/separation/model-config.ts`): the optimiser would otherwise re-fuse and reorder the graph (peak back to ~2.2 GB) and pre-cast the fp16 weights to float32 (~180 MB more). The output is unchanged (75–86 dB vs PyTorch, same SDRs) and WASM speed is the same.
- **Graph I/O (identical for all four, `<inst>` = drums/bass/vocals/other):** `mix [1,2,343980]` + `mag [1,4,2048,336]` → `<inst>_spec [1,4,2048,336]` + `<inst>_wave [1,2,343980]`. The STFT/iSTFT run in TypeScript (`src/lib/dsp/stft.ts`) because ONNX has no iSTFT op and ONNX Runtime's WebGPU backend has no STFT kernel.

## Rebuilding the model (optional)

The committed parts are ready to deploy. To regenerate one from the official checkpoint (drums shown; for the others pass `bass`, `vocals` or `other` as the third argument to `export_onnx.py` and use that instrument's checkpoint and directory name):

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r scripts/model/requirements.txt
curl -L -o f7e0c4bc-ba3fe64a.th https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/f7e0c4bc-ba3fe64a.th
python scripts/model/export_onnx.py f7e0c4bc-ba3fe64a.th htdemucs_ft_drums.onnx   # verifies the checksum; head-wise attention
python scripts/model/fp16_weights.py htdemucs_ft_drums.onnx htdemucs_ft_drums_fp16.onnx
python scripts/model/reorder_graph.py htdemucs_ft_drums_fp16.onnx htdemucs_ft_drums_lowmem.onnx   # memory-aware node order
python scripts/model/make_fixture.py fx 20                                       # synthetic test song
python scripts/model/validate.py f7e0c4bc-ba3fe64a.th htdemucs_ft_drums_lowmem.onnx fx   # ONNX vs PyTorch
node scripts/model/split_model.mjs htdemucs_ft_drums_lowmem.onnx public/models/htdemucs-ft-drums-v2 htdemucs-ft-drums-v2
```

If you change the model, bump the directory/id (e.g. `-v3`) and update `src/lib/separation/model-config.ts`. Part URLs carry their hash, so browsers never mix cached parts from different versions.

## Hosting the model elsewhere

By default the model is served from this app's own `/models/` path. To serve it from a CDN or object store instead, upload the `htdemucs-ft-*-v2/` directories and set:

```
NEXT_PUBLIC_MODEL_BASE_URL=https://cdn.example.com/models
```

The host must send `Access-Control-Allow-Origin` (the app's origin or `*`) and `Cross-Origin-Resource-Policy: cross-origin`, because the app is cross-origin isolated (COEP `require-corp`). Inference still runs entirely in the user's browser — the CDN only serves static weight files.
