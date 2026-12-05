// Copies the browser runtimes (ONNX Runtime Web, LAME MP3 encoder) from node_modules into
// public/ so they are served as static files. Runs automatically before dev and build.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const ortDist = path.join(root, "node_modules/onnxruntime-web/dist");
// ort.all.min.mjs: WebGPU + CPU (desktop, Android). ort.wasm.min.mjs: CPU only, used whenever
// WebGPU won't be (always on iOS, where the larger bundle alone can exhaust Safari's memory).
// Both load ort-wasm-simd-threaded.mjs/.wasm (the .jsep variant is the WebGPU build).
const copies = [
  ...["ort.all.min.mjs", "ort.wasm.min.mjs", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"].map((f) => [
    path.join(ortDist, f),
    path.join(root, "public/ort", f),
  ]),
  [path.join(root, "node_modules/wasm-media-encoders/wasm/mp3.wasm"), path.join(root, "public/encoders/mp3.wasm")],
];
for (const [src, dst] of copies) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
console.log(`copied ${copies.length} runtime assets to public/`);
