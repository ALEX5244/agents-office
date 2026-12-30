// Из чего сделаны вещи в объёмном офисе: дерево, вязка, ворс, штукатурка, снег. Все узоры считаются на месте, картинок в приложении нет.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

type Obj = any;
/** Узор: по месту внутри плитки (0…1) возвращает яркость краски и высоту, тоже 0…1. */
type Pattern = (u: number, v: number) => [number, number];
interface Kind { size: number; metres: number; relief: number; rough: number; metal?: number; pattern: Pattern }

/** Плавный шум без швов: across и down говорят, сколько пятен помещается в плитке. */
function noise(across: number, down: number, seed: number) {
  const grid = new Float32Array(across * down); let s = seed * 7919 + 17;
  for (let i = 0; i < grid.length; i++) { s = (s * 16807) % 2147483647; grid[i] = s / 2147483647; }
  const at = (x: number, y: number) => grid[(((y % down) + down) % down) * across + (((x % across) + across) % across)]!, ease = (t: number) => t * t * (3 - 2 * t);
  return (u: number, v: number) => {
    const x = u * across, y = v * down, i = Math.floor(x), j = Math.floor(y), a = ease(x - i), b = ease(y - j);
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
}
const mix = (...parts: [(u: number, v: number) => number, number][]) => (u: number, v: number) => parts.reduce((sum, [f, k]) => sum + f(u, v) * k, 0);

const soft = mix([noise(4, 4, 1), 0.5], [noise(11, 11, 2), 0.3], [noise(37, 37, 3), 0.2]), grit = noise(128, 128, 4), fine = noise(256, 256, 5);
const grain = mix([noise(3, 40, 6), 0.5], [noise(6, 110, 7), 0.35], [noise(24, 200, 8), 0.15]), rings = noise(2, 7, 9), hairs = mix([noise(90, 5, 10), 0.6], [noise(200, 9, 11), 0.4]);
const ROWS = 8;
const KINDS: Record<string, Kind> = {
  /** Пол: доски вдоль комнаты, у каждой свой оттенок. */
  planks: { size: 1024, metres: 3.2, relief: 1.6, rough: 0.42, pattern: (u, v) => {
    const row = Math.floor(v * ROWS), along = (u + row * 0.37) % 1, half = Math.floor(along * 2), y = v * ROWS - row, x = (along * 2 - half) * 1.6, tint = Math.abs(Math.sin(row * 12.9 + half * 78.2)) % 1;
    const edge = Math.min(y * 0.4, (1 - y) * 0.4, x, 1.6 - x), gap = Math.min(1, edge / 0.012), g = grain(u, (v + tint) % 1);
    return [(0.7 + tint * 0.16 + g * 0.24) * (0.5 + 0.5 * gap), gap * 0.75 + g * 0.18];
  } },
  wood: { size: 512, metres: 1, relief: 1.2, rough: 0.58, pattern: (u, v) => { const g = grain(u, v), r = 0.5 + 0.5 * Math.sin(rings(u, v) * 34); return [0.66 + g * 0.3 + r * 0.1, g * 0.5 + r * 0.12]; } },
  plaster: { size: 512, metres: 2.4, relief: 0.9, rough: 0.92, pattern: (u, v) => { const n = soft(u, v); return [0.92 + n * 0.1, n * 0.55 + grit(u, v) * 0.25]; } },
  cloth: { size: 256, metres: 0.3, relief: 1.6, rough: 0.95, pattern: (u, v) => { const w = Math.sin(u * Math.PI * 48) * Math.sin(v * Math.PI * 48); return [0.88 + w * 0.08 + grit(u, v) * 0.08, 0.5 + w * 0.3]; } },
  /** Вязка: столбики из петель-галочек. */
  knit: { size: 512, metres: 0.4, relief: 2.8, rough: 1, pattern: (u, v) => {
    const x = (u * 12) % 1, lean = Math.abs(x - 0.5), y = (v * 16 + lean * 1.1) % 1, loop = Math.sin(y * Math.PI) * Math.sqrt(Math.max(0, Math.sin(((lean * 2) * 0.94 + 0.03) * Math.PI)));
    return [0.6 + loop * 0.36 + fine(u, v) * 0.08, loop * 0.9 + fine(u, v) * 0.1];
  } },
  /** Резинка на манжетах, воротнике и поясе. */
  rib: { size: 256, metres: 0.4, relief: 3.2, rough: 1, pattern: (u, v) => { const r = Math.abs(Math.sin(u * 12 * Math.PI)) ** 0.7; return [0.58 + r * 0.38 + fine(u, v) * 0.06, r]; } },
  /** Ворс ковра и помпоны. */
  pile: { size: 512, metres: 0.9, relief: 2.6, rough: 1, pattern: (u, v) => { const n = grit(u, v) * 0.6 + fine(u, v) * 0.4, big = soft(u, v); return [0.62 + n * 0.32 + big * 0.12, n]; } },
  fur: { size: 512, metres: 0.8, relief: 1.8, rough: 0.78, pattern: (u, v) => { const n = hairs(u, v); return [0.8 + n * 0.22, n]; } },
  needles: { size: 512, metres: 0.9, relief: 3, rough: 0.9, pattern: (u, v) => { const n = hairs(u, v) * 0.7 + fine(u, v) * 0.3; return [0.5 + n * 0.6, n]; } },
  snow: { size: 512, metres: 5, relief: 2.4, rough: 0.85, pattern: (u, v) => { const n = soft(u, v), g = fine(u, v); return [0.93 + n * 0.05 + g * 0.03, n * 0.86 + g * 0.05]; } },
  grass: { size: 512, metres: 4, relief: 2.4, rough: 1, pattern: (u, v) => { const n = soft(u, v), g = fine(u, v); return [0.6 + n * 0.28 + g * 0.22, g * 0.4 + n * 0.4]; } },
  rock: { size: 256, metres: 6, relief: 2, rough: 1, pattern: (u, v) => { const n = soft(u, v); return [0.8 + n * 0.25, n]; } },
};
/** Без узора: крашеное, металл, кожа, глазурь. */
const PLAIN: Record<string, [rough: number, metal: number]> = { paint: [0.5, 0], metal: [0.38, 0.45], skin: [0.62, 0], glaze: [0.18, 0], leaf: [0.45, 0], shoe: [0.42, 0] };

// Рисуем один раз за запуск: повторный вход в комнату быстрый.
const drawn = new Map<string, [HTMLCanvasElement, HTMLCanvasElement]>();
function draw(name: string): [HTMLCanvasElement, HTMLCanvasElement] {
  const ready = drawn.get(name); if (ready) return ready;
  const { size, relief, pattern } = KINDS[name]!, high = new Float32Array(size * size);
  const sheet = (fill: (d: Uint8ClampedArray) => void) => { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d')!, img = g.createImageData(size, size); fill(img.data); g.putImageData(img, 0, 0); return c; };
  const color = sheet((d) => { for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) { const [tone, h] = pattern(x / size, y / size), c = Math.min(1, tone) * 255; high[i] = h; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = c; d[i * 4 + 3] = 255; } });
  // Рельеф: наклон поверхности в каждой точке
  const normal = sheet((d) => { for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const at = (a: number, b: number) => high[((b + size) % size) * size + ((a + size) % size)]!, dx = (at(x - 1, y) - at(x + 1, y)) * relief, dy = (at(x, y + 1) - at(x, y - 1)) * relief, l = Math.hypot(dx, dy, 1);
    d[i * 4] = (dx / l / 2 + 0.5) * 255; d[i * 4 + 1] = (dy / l / 2 + 0.5) * 255; d[i * 4 + 2] = (1 / l / 2 + 0.5) * 255; d[i * 4 + 3] = 255;
  } });
  const both: [HTMLCanvasElement, HTMLCanvasElement] = [color, normal]; drawn.set(name, both); return both;
}

/** Материалы одной прогулки. Название: «узор:цвет», без узора просто краска. */
export function wardrobe() {
  const maps = new Map<string, Obj[]>(), mats = new Map<string, Obj>();
  const pair = (name: string) => {
    let two = maps.get(name);
    if (!two) maps.set(name, two = draw(name).map((c, i) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.repeat.setScalar(1 / KINDS[name]!.metres); if (!i) t.colorSpace = THREE.SRGBColorSpace; return t; }));
    return two;
  };
  /** Новый материал, цвет которого можно менять отдельно. */
  const fresh = (kind: string, color = '#ffffff', more: object = {}): Obj => {
    const k = KINDS[kind];
    if (!k) { const [roughness, metalness] = PLAIN[kind]!; return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more }); }
    const [map, normalMap] = pair(kind); return new THREE.MeshStandardMaterial({ color, map, normalMap, roughness: k.rough, ...more });
  };
  const mat = (name: string): Obj => {
    let m = mats.get(name);
    if (!m) { const [kind, color] = name.includes(':') ? name.split(':') as [string, string] : ['paint', name]; mats.set(name, m = fresh(kind, color === '#ffffff' && kind !== 'snow' ? '#f6f1e7' : color)); }
    return m;
  };
  return { mat, fresh, pair, free: () => { for (const two of maps.values()) for (const t of two) t.dispose(); for (const m of mats.values()) m.dispose(); } };
}

/** Узор в метрах, а не «на всю грань»: иначе на длинной доске он растянется. */
const stretch = (shape: Obj, u: number, v: number) => { const uv = shape.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v); return shape; };
const faces = (shape: Obj, w: number, h: number, d: number) => {
  const uv = shape.attributes.uv, side = uv.count / 6, sizes = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]] as const;
  for (let i = 0; i < uv.count; i++) { const [a, b] = sizes[Math.floor(i / side)]!, x = uv.getX(i) * a, y = uv.getY(i) * b; if (b > a) uv.setXY(i, y, x); else uv.setXY(i, x, y); } // волокна дерева идут вдоль длинной стороны
  return shape;
};
/** Ровная плита для стен и пола. */
export const slab = (w: number, h: number, d: number) => faces(new THREE.BoxGeometry(w, h, d), w, h, d);
/** Коробка со скруглёнными краями: на них ложится блик. */
export const box = (w: number, h: number, d: number) => { const least = Math.min(w, h, d); return least < 0.035 ? slab(w, h, d) : faces(new RoundedBoxGeometry(w, h, d, 2, Math.min(0.045, least * 0.3)), w, h, d); };
export const plane = (w: number, h: number) => stretch(new THREE.PlaneGeometry(w, h), w, h);
export const ball = (r: number) => stretch(new THREE.SphereGeometry(r, 32, 24), Math.max(1, Math.round(r * 6)), r * 3);
export const dome = (r: number, arc: number) => stretch(new THREE.SphereGeometry(r, 36, 18, 0, Math.PI * 2, 0, arc), Math.round(r * 6), r * arc);
export const cone = (r: number, h: number) => stretch(new THREE.ConeGeometry(r, h, 32, 4), r * 5, h);
export const ring = (r: number, thick: number, arc = Math.PI * 2) => stretch(new THREE.TorusGeometry(r, thick, 12, 96, arc), r * arc, thick * 6);
/** Цилиндр со скруглёнными краями. */
export const tube = (top: number, bottom: number, h: number, n = 32) => {
  const soft = Math.min(0.035, h * 0.3, Math.min(top, bottom) * 0.35);
  if (h < 0.04) return stretch(new THREE.CylinderGeometry(top, bottom, h, n), bottom * 2, bottom * 2);
  const line: Obj[] = [new THREE.Vector2(0, -h / 2)];
  for (let i = 0; i <= 3; i++) { const a = (i / 3) * (Math.PI / 2); line.push(new THREE.Vector2(bottom - soft + Math.sin(a) * soft, -h / 2 + soft - Math.cos(a) * soft)); }
  for (let i = 0; i <= 3; i++) { const a = (i / 3) * (Math.PI / 2); line.push(new THREE.Vector2(top - soft + Math.cos(a) * soft, h / 2 - soft + Math.sin(a) * soft)); }
  line.push(new THREE.Vector2(0, h / 2));
  return stretch(new THREE.LatheGeometry(line, n), bottom * 6, h + bottom);
};
/** Доска со скруглёнными углами, лежит: верх на высоте h. */
export const board = (w: number, d: number, h: number, r = 0.12) => {
  const a = w / 2 - 0.014, b = d / 2 - 0.014, s = new THREE.Shape();
  s.moveTo(-a + r, -b); s.lineTo(a - r, -b); s.absarc(a - r, -b + r, r, -Math.PI / 2, 0); s.lineTo(a, b - r); s.absarc(a - r, b - r, r, 0, Math.PI / 2); s.lineTo(-a + r, b); s.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI); s.lineTo(-a, -b + r); s.absarc(-a + r, -b + r, r, Math.PI, Math.PI * 1.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 0.028, bevelSize: 0.014, bevelThickness: 0.014, bevelSegments: 3, curveSegments: 10 }); g.translate(0, 0, 0.014); g.rotateX(-Math.PI / 2); return g;
};
/** Лист комнатного растения: растёт вверх и плавно склоняется вперёд, посередине сгиб. */
export const leaf = () => {
  const V = 14, U = 6, spots: number[] = [], uvs: number[] = [], faces: number[] = []; let y = 0, z = 0;
  for (let i = 0; i <= V; i++) {
    const v = i / V, turn = 0.12 + v * v * 1.75, blade = Math.max(0, (v - 0.28) / 0.72), wide = v < 0.28 ? 0.012 : 0.012 + 0.155 * Math.sin(Math.PI * Math.pow(blade, 0.72)) ** 0.85;
    for (let j = 0; j <= U; j++) { const u = (j / U) * 2 - 1, lift = Math.abs(u) * wide * 0.42 + Math.sin(v * 22) * 0.006 * Math.abs(u); spots.push(u * wide, y + Math.sin(turn) * lift, z - Math.cos(turn) * lift); uvs.push(j / U, v); }
    y += Math.cos(turn) / V; z += Math.sin(turn) / V;
  }
  for (let i = 0; i < V; i++) for (let j = 0; j < U; j++) { const a = i * (U + 1) + j, b = a + U + 1; faces.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(faces); g.computeVertexNormals(); return g;
};
/** Ярус ели: лапы звездой, края свисают. */
export const branch = (r: number, h: number) => {
  const shape = new THREE.ConeGeometry(r, h, 72, 6), p = shape.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), down = 0.5 - p.getY(i) / h, turn = Math.atan2(z, x), tooth = Math.abs(((turn / Math.PI) * 5.5 + 11) % 1 - 0.5) * 2, k = 1 + down * (0.2 * tooth - 0.06);
    p.setXYZ(i, x * k, p.getY(i) - Math.pow(down, 3) * tooth * h * 0.14, z * k);
  }
  shape.computeVertexNormals(); return stretch(shape, r * 5, h);
};
/** Гора с гранями. Снежная шапка повторяет форму той же горы, потому что считается по тем же правилам. */
export const peak = (h: number, seed: number, cap = false) => {
  const part = cap ? 0.42 : 1, shape = new THREE.ConeGeometry(h * part, h * part, 26, cap ? 5 : 12, true), p = shape.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const deep = (h * part) / 2 - p.getY(i), turn = Math.atan2(p.getZ(i), p.getX(i)), far = deep / h, rough = Math.sin(turn * 3 + seed) * 0.13 + Math.sin(turn * 7 + seed * 2 + far * 9) * 0.09 + Math.sin(turn * 13 - far * 17 + seed) * 0.05;
    const edge = cap && deep > h * part * 0.95 ? Math.sin(turn * 5 + seed) * 0.07 + Math.sin(turn * 11 + seed) * 0.05 : 0, d = deep + edge * h, r = d * (1 + rough * Math.min(1, far * 4)) + (cap ? 0.14 : 0);
    p.setXYZ(i, Math.cos(turn) * r, (h * part) / 2 - d + (cap ? 0.16 : 0), Math.sin(turn) * r);
  }
  shape.computeVertexNormals(); return shape;
};
/** Мягкое пятно: тень в углу, снежинка, отблеск. */
export function spot(kind: 'round' | 'edge'): Obj {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, fade = kind === 'round' ? g.createRadialGradient(32, 32, 0, 32, 32, 32) : g.createLinearGradient(0, 64, 0, 0);
  for (let i = 0; i <= 8; i++) fade.addColorStop(i / 8, `rgba(255,255,255,${(1 - i / 8) ** 2})`);
  g.fillStyle = fade; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
