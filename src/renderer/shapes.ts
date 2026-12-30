// Распаковывает формы, вылепленные в Blender (папка art): точки, наклоны, узоры, цвета и веса суставов.
import * as THREE from 'three';

type Obj = any;
interface Info { name: string; n: number; t: number; lo: number[]; size: number[]; uv: number[]; color?: 1; skin?: 1 }

const ready = new Map<Uint8Array, Map<string, Obj>>();
/** Достаёт формы из файла. Один раз за запуск. */
export function unpack(packed: Uint8Array): Map<string, Obj> {
  const done = ready.get(packed); if (done) return done;
  const bytes = packed.slice().buffer as ArrayBuffer, head = new DataView(bytes).getUint32(0, true), all = new Map<string, Obj>();
  let at = 4 + head; const pad = (n: number) => n + ((4 - (n % 4)) % 4);
  for (const p of JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, head))) as Info[]) {
    const g = new THREE.BufferGeometry(), take = <T>(Kind: new (b: ArrayBuffer, at: number, n: number) => T, n: number, size: number): T => { const a = new Kind(bytes, at, n); at += pad(n * size); return a; };
    const spots = take(Uint16Array, p.n * 3, 2), normals = take(Int8Array, p.n * 3, 1), uvs = take(Uint16Array, p.n * 2, 2), faces = take(Uint16Array, p.t * 3, 2);
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(spots, (v, i) => p.lo[i % 3]! + (v / 65535) * p.size[i % 3]!), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(normals, (v) => v / 127), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(uvs, (v, i) => p.uv[i % 2]! + (v / 65535) * p.uv[2 + (i % 2)]!), 2));
    g.setIndex(new THREE.BufferAttribute(faces, 1));
    if (p.color) g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(take(Uint8Array, p.n * 3, 1), (v) => v / 255), 3));
    if (p.skin) { // у точки пять весов, а видеокарта берёт четыре: самый слабый отбрасываем
      const w = take(Uint8Array, p.n * 5, 1), bone = new Uint16Array(p.n * 4), weight = new Float32Array(p.n * 4);
      for (let i = 0; i < p.n; i++) { const top = [0, 1, 2, 3, 4].sort((a, b) => w[i * 5 + b]! - w[i * 5 + a]!).slice(0, 4), sum = top.reduce((s, b) => s + w[i * 5 + b]!, 0); top.forEach((b, k) => { bone[i * 4 + k] = b; weight[i * 4 + k] = w[i * 5 + b]! / sum; }); }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(bone, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
    }
    all.set(p.name, g);
  }
  ready.set(packed, all); return all;
}
