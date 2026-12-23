// Body of the cyclist, written by scripts/ciclista.py: a dressed human sitting on the bicycle.
import * as T from "./three/three.module.min.js";
import { gunzip } from "./engine/land.js?v=2";

export async function loadBody(assets) {
  const bytes = await gunzip(assets + "cyclist.bin?v=1"), { buffer } = bytes.byteOffset % 4 ? bytes.slice() : bytes;
  const base = buffer.byteLength === bytes.length ? 0 : bytes.byteOffset;
  const size = new Uint32Array(buffer, base, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, base + 4, size)));
  const n = head.vertices;
  let at = base + 4 + size;
  const read = (Type, count, scale) => {
    const list = new Type(buffer, at, count);
    at += list.byteLength;
    return scale ? Float32Array.from(list, (x) => x * scale) : list;
  };
  const position = read(Int16Array, 3 * n, 1 / 16000), rest = read(Int16Array, 3 * n, 1 / 16000);
  const limb = read(Int16Array, 2 * n, 1 / 8000), index = read(Uint16Array, 3 * head.triangles);
  const normal = read(Int8Array, 3 * n, 1 / 127), shade = read(Uint8Array, n, 1 / 255);
  const joints = read(Uint8Array, 4 * n), shares = read(Uint8Array, 4 * n, 1 / 255);
  if (at !== base + bytes.length) throw Error("Ciclista incompleto");
  // Frame of every bone in the stored position.
  const frames = head.bones.map((name) => new T.Matrix4().fromArray(head.rest[name]));
  return { n, names: head.bones, frames, position, rest, limb, index, normal, shade, joints, shares };
}
