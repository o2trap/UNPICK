// Split an ONNX file into <= 45 MB parts (fits GitHub's 50 MB soft limit and static hosting
// limits) and write manifest.json with SHA-256 checksums used by the browser loader.
// Usage: node scripts/model/split_model.mjs <model.onnx> <out-dir> <model-id>
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const [src, outDir, id] = process.argv.slice(2);
if (!src || !outDir || !id) throw new Error("usage: split_model.mjs <model.onnx> <out-dir> <model-id>");
const PART = 45 * 1024 * 1024;
const data = fs.readFileSync(src);
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.startsWith("part-")) fs.rmSync(path.join(outDir, f));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const parts = [];
for (let o = 0, i = 0; o < data.length; o += PART, i++) {
  const chunk = data.subarray(o, Math.min(data.length, o + PART));
  const file = `part-${String(i).padStart(2, "0")}.bin`;
  fs.writeFileSync(path.join(outDir, file), chunk);
  parts.push({ file, bytes: chunk.length, sha256: sha(chunk) });
}
const manifest = { id, file: path.basename(src), totalBytes: data.length, sha256: sha(data), parts };
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`wrote ${parts.length} parts, ${data.length} bytes`);
