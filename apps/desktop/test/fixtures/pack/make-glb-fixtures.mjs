// Pack the self-contained synthetic .gltf fixtures (JSON + one base64 data-URI buffer) into binary
// .glb so the Electron renderer's GLTFLoader can load them (it cannot fetch a data: URI buffer under
// the app's protocol, while the .gltf form still works for the node unit tests). Dependency-free GLB
// writer: header + JSON chunk + BIN chunk, per the glTF 2.0 binary spec.
//   node test/fixtures/pack/make-glb-fixtures.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const GLTFS = ['synthetic-char.gltf', 'synthetic-fp.gltf', 'synthetic-weapon.gltf'];

function pad4(n) { return (4 - (n % 4)) % 4; }

function toGlb(gltf) {
  const json = JSON.parse(JSON.stringify(gltf));
  const buf = json.buffers?.[0];
  if (!buf || !buf.uri) throw new Error('expected a single data-URI buffer');
  const m = /^data:[^,]*;base64,(.*)$/.exec(buf.uri);
  if (!m) throw new Error('buffer is not a base64 data URI');
  const bin = Buffer.from(m[1], 'base64');
  delete json.buffers[0].uri;            // GLB buffer 0 is the BIN chunk (no uri)
  json.buffers[0].byteLength = bin.length;

  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = pad4(jsonBuf.length), binPad = pad4(bin.length);
  const jsonChunkLen = jsonBuf.length + jsonPad;
  const binChunkLen = bin.length + binPad;
  const total = 12 + 8 + jsonChunkLen + 8 + binChunkLen;

  const out = Buffer.alloc(total);
  let o = 0;
  out.writeUInt32LE(0x46546c67, o); o += 4;   // 'glTF'
  out.writeUInt32LE(2, o); o += 4;            // version
  out.writeUInt32LE(total, o); o += 4;        // total length
  out.writeUInt32LE(jsonChunkLen, o); o += 4; // JSON chunk length
  out.writeUInt32LE(0x4e4f534a, o); o += 4;   // 'JSON'
  jsonBuf.copy(out, o); o += jsonBuf.length;
  for (let i = 0; i < jsonPad; i++) out[o++] = 0x20; // space padding
  out.writeUInt32LE(binChunkLen, o); o += 4;  // BIN chunk length
  out.writeUInt32LE(0x004e4942, o); o += 4;   // 'BIN\0'
  bin.copy(out, o); o += bin.length;
  for (let i = 0; i < binPad; i++) out[o++] = 0x00;
  return out;
}

for (const f of GLTFS) {
  const gltf = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const glb = toGlb(gltf);
  const out = f.replace(/\.gltf$/, '.glb');
  fs.writeFileSync(path.join(dir, out), glb);
  console.log(`${f} → ${out}  (${glb.length} bytes)`);
}
