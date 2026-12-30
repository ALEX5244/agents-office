// Кот, мебель и мелочи объёмного офиса. Сложные формы вылеплены в Blender (art/things.py), простые собраны здесь.
import * as THREE from 'three';
import packed from './things.bin';
import { ball, board, box, cone, leaf, plane, ring, slab, tube } from './looks.ts';
import { eyes } from './people.ts';
import { unpack } from './shapes.ts';

type Obj = any;
interface Kit {
  mat(name: string): Obj; fresh(kind: string, color?: string, more?: object): Obj; glow(color: string, power?: number): Obj;
  add(to: Obj, shape: Obj, material: Obj | string, x: number, y: number, z: number, shadow?: boolean): Obj;
}
/** Книга: место, толщина, высота, глубина, цвет, поворот; lie: лежит. */
interface Book { at: [number, number, number]; thick: number; high: number; deep: number; color: string; turn?: number; lean?: number; lie?: boolean }
const DARK = '#14204a', STEEL = 'metal:#8d97b5', COVERS = ['#d93a2b', '#2b59c3', '#ffb92e', '#23854f', '#7a4fd6', '#e8743b', '#14204a', '#c2417c'];

export function things({ mat, fresh, glow, add }: Kit) {
  const all = unpack(packed), group = (to: Obj, x: number, y: number, z: number, turn = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = turn; to.add(g); return g; };
  const put = (to: Obj, name: string, m: Obj | string, x = 0, y = 0, z = 0, shadow = true) => add(to, all.get(name), m, x, y, z, shadow);
  /** Много одинаковых предметов рисуем за один раз. */
  const many = (to: Obj, shape: Obj, m: Obj | string, spots: { at: number[]; turn?: number[]; size?: number[]; color?: string }[], shadow = true) => {
    const o = new THREE.InstancedMesh(shape, typeof m === 'string' ? mat(m) : m, spots.length), k = new THREE.Object3D(), c = new THREE.Color();
    spots.forEach((s, i) => { k.position.fromArray(s.at); k.rotation.set(s.turn?.[0] ?? 0, s.turn?.[1] ?? 0, s.turn?.[2] ?? 0, 'YXZ'); k.scale.fromArray(s.size ?? [1, 1, 1]); k.updateMatrix(); o.setMatrixAt(i, k.matrix); if (s.color) o.setColorAt(i, c.set(s.color)); });
    o.castShadow = shadow; o.receiveShadow = true; to.add(o); return o;
  };
  const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  function chair(to: Obj, x: number, z: number, turn: number, color: string, boss = false) {
    const g = group(to, x, 0, z, turn); put(g, boss ? 'bosssoft' : 'chairsoft', `${boss ? 'plaster' : 'cloth'}:${color}`); put(g, 'chairhard', boss ? 'metal:#d9b166' : STEEL); put(g, 'chairpads', '#23283f'); return g;
  }
  /** Кружка с ручкой вправо. Дно в начале координат. */
  function mug(to: Obj, x: number, y: number, z: number, band: string, turn = 0, size = 1) {
    const g = group(to, x, y, z, turn); g.scale.setScalar(size); put(g, 'mug', 'glaze:#fff8ee'); put(g, 'mugband', `glaze:${band}`, 0, 0, 0, false); return g;
  }
  const coffee = (to: Obj, y: number) => add(to, tube(0.107, 0.107, 0.01), 'glaze:#5a2e14', 0, y, 0, false);
  function books(to: Obj, list: Book[]) {
    const spots = list.map((b) => ({ at: b.lie ? [b.at[0] + b.high / 2, b.at[1] + b.thick / 2, b.at[2]] : b.at, turn: [0, b.turn ?? 0, b.lie ? Math.PI / 2 : b.lean ?? 0], size: [b.thick, b.high, b.deep], color: b.color }));
    many(to, all.get('bookcover'), fresh('plaster'), spots); many(to, all.get('bookpages'), '#f7efdc', spots.map(({ color, ...s }) => s), false);
  }
  /** Клавиши: rows рядов по cols, на площади w на d. */
  function keys(to: Obj, x: number, y: number, z: number, w: number, d: number, cols: number, rows: number, color: string) {
    const a = w / cols, b = d / rows; many(to, slab(a * 0.84, 0.016, b * 0.82), color, Array.from({ length: cols * rows }, (_, i) => ({ at: [x + ((i % cols) + 0.5) * a - w / 2, y, z + (Math.floor(i / cols) + 0.5) * b - d / 2] })), false);
  }
  function plant(to: Obj, x: number, y: number, z: number, size: number, pot: string, count: number, seed: number, shape: Obj = leaf()) {
    const g = group(to, x, y, z), next = random(seed); g.scale.setScalar(size); put(g, 'pot', `glaze:${pot}`); add(g, tube(0.33, 0.33, 0.03), 'pile:#5a3a24', 0, 0.535, 0, false);
    many(g, shape, fresh('leaf', '#ffffff', { side: THREE.DoubleSide }), Array.from({ length: count }, (_, i) => { const s = 0.95 + next() * 0.75; return { at: [Math.sin(i * 2.4) * 0.09, 0.53, Math.cos(i * 2.4) * 0.09], turn: [0.02 + (i / count) * 0.55, i * 2.4 + next() * 0.4, 0], size: [s * 1.25, s, s], color: ['#2a9459', '#37a867', '#1f7d49', '#46b56f'][i % 4]! }; }));
    return g;
  }
  /** Тонкий монитор на ножке. Экран смотрит вперёд, его середина на высоте y. */
  function monitor(to: Obj, w: number, h: number, y: number, floor: number, logo?: string) {
    add(to, box(w, h, 0.036), 'metal:#1b2342', 0, y, 0.012); add(to, box(w * 0.62, h * 0.56, 0.06), 'metal:#2b3560', 0, y - 0.02, -0.03);
    if (logo) add(to, tube(0.09, 0.09, 0.02), logo, 0, y, -0.062, false).rotation.x = Math.PI / 2;
    add(to, tube(0.035, 0.045, y - h * 0.2 - floor), STEEL, 0, (y - h * 0.2 + floor) / 2, -0.075); add(to, board(0.46, 0.28, 0.03, 0.13), STEEL, 0, floor, -0.03);
  }
  /** Ящики с ручками, лицом туда же, куда смотрит группа. */
  function drawers(to: Obj, x: number, w: number, d: number, high: number, body: string, front: string, knob: string) {
    add(to, box(w, high, d), body, x, 0.1 + high / 2, 0); const one = high / 3;
    for (let i = 0; i < 3; i++) { add(to, box(w - 0.07, one - 0.04, 0.04), front, x, 0.1 + one * (i + 0.5), d / 2 + 0.01); add(to, tube(0.016, 0.016, w * 0.36), knob, x, 0.1 + one * (i + 0.62), d / 2 + 0.055, false).rotation.z = Math.PI / 2; }
  }

  /** Стол агента: спереди щит с именем, со стороны агента ящики и место для ног. */
  function desk(to: Obj, x: number, z: number, color: string) {
    const g = group(to, x, 0, z);
    add(g, board(2.7, 1.15, 0.09), 'wood:#f0d5ab', 0, 0.97, 0); add(g, box(2.4, 0.86, 0.06), color, 0, 0.53, 0.42);
    for (const k of [-1.2, 1.2]) { add(g, box(0.09, 0.97, 0.1), 'wood:#d9b27c', k, 0.485, 0.4); add(g, box(0.09, 0.97, 0.1), 'wood:#d9b27c', k, 0.485, -0.42); add(g, box(0.07, 0.09, 0.8), 'wood:#d9b27c', k, 0.9, 0); }
    drawers(group(g, 0, 0, 0, Math.PI), -0.86, 0.52, 0.8, 0.8, 'wood:#d9b27c', color, STEEL);
    return g;
  }
  /** Ноутбук раскрыт к агенту. Возвращает крышку: на неё крепится экран. */
  function laptop(to: Obj, x: number, y: number, z: number, logo: string) {
    const g = group(to, x, y, z), lid = add(g, box(0.95, 0.4, 0.036), 'metal:#dfe5fa', 0, 0.19, 0.3); lid.rotation.x = 0.24; add(lid, tube(0.07, 0.07, 0.02), logo, 0, 0, 0.018, false).rotation.x = Math.PI / 2;
    add(g, board(0.95, 0.54, 0.03, 0.05), 'metal:#dfe5fa', 0, 0, 0); keys(g, 0, 0.034, 0.09, 0.84, 0.25, 12, 4, '#2b3252'); add(g, plane(0.26, 0.14), 'metal:#c3cbe6', 0, 0.0315, -0.15, false).rotation.x = -Math.PI / 2;
    add(g, tube(0.016, 0.016, 0.8), '#2b3252', 0, 0.03, 0.262, false).rotation.z = Math.PI / 2;
    return lid;
  }
  const pencils = (to: Obj, x: number, y: number, z: number, cup: string) => {
    const g = group(to, x, y, z); add(g, tube(0.062, 0.055, 0.15), cup, 0, 0.075, 0);
    for (let i = 0; i < 5; i++) { const p = group(g, Math.sin(i * 1.3) * 0.022, 0.1, Math.cos(i * 1.3) * 0.022); p.rotation.set(Math.cos(i * 1.3) * 0.2, 0, -Math.sin(i * 1.3) * 0.2); add(p, tube(0.0095, 0.0095, 0.2, 8), ['#ffb92e', '#d93a2b', '#2b59c3', '#23854f', '#7a4fd6'][i]!, 0, 0.09, 0); add(p, cone(0.0095, 0.03), '#f0d5ab', 0, 0.205, 0, false); }
  };
  /** Свои вещи каждого агента. Начало координат в середине столешницы. */
  function trinkets(to: Obj, id: string, x: number, y: number, z: number, color: string) {
    const g = group(to, x, y, z), own = mug(g, -0.98, 0, -0.02, color, -2.4, 0.85); coffee(own, 0.19);
    if (id === 'claude') {
      books(g, [['#23854f', 0.44], ['#ffb92e', 0.4], ['#2b59c3', 0.37]].map(([c, long], i) => ({ at: [0.42 - Number(long) / 2, i * 0.062, 0.36], thick: 0.06, high: Number(long), deep: 0.28, color: String(c), lie: true, turn: 0 })));
      const l = group(g, -1.14, 0, 0.3, 2.3); put(l, 'worklamp', 'metal:#e8743b'); put(l, 'bell', fresh('paint', '#e8743b', { side: THREE.DoubleSide })); add(l, ball(0.045), glow('#ffd9a0', 2.2), 0, 0.41, 0.1, false);
    } else if (id === 'codex') {
      const p = group(g, -1.13, 0, 0.32); p.scale.setScalar(0.34); put(p, 'pot', 'glaze:#e8743b'); add(p, tube(0.33, 0.33, 0.03), 'pile:#8a6a46', 0, 0.535, 0, false); put(group(p, 0, 0.5, 0), 'cactus', 'fur:#3aa564').scale.setScalar(2.4); add(p, ball(0.09), '#ff7fa5', 0, 1.47, 0).scale.y = 0.7;
      const cube = group(g, 0.3, 0.095, 0.38, 0.5), s = 0.058, spots: { at: number[]; turn: number[]; color: string }[] = [], tints = ['#d93a2b', '#2b59c3', '#ffd84a', '#ffffff', '#23854f', '#e8743b'], next = random(77); add(cube, box(0.18, 0.18, 0.18), DARK, 0, 0, 0);
      for (let f = 0; f < 6; f++) for (let i = 0; i < 9; i++) { const a = ((i % 3) - 1) * s, b = (Math.floor(i / 3) - 1) * s, v = f < 4 ? new THREE.Vector3(a, b, 0.0915).applyAxisAngle(new THREE.Vector3(0, 1, 0), (f * Math.PI) / 2) : new THREE.Vector3(a, f === 4 ? 0.0915 : -0.0915, b); spots.push({ at: v.toArray(), turn: f < 4 ? [0, (f * Math.PI) / 2, 0] : [f === 4 ? -Math.PI / 2 : Math.PI / 2, 0, 0], color: tints[Math.floor(next() * 6)]! }); }
      many(cube, new THREE.PlaneGeometry(0.05, 0.05), fresh('paint'), spots, false);
    } else {
      const f = plant(g, -1.12, 0, 0.32, 0.3, '#ffffff', 7, 5); for (const [a, c] of [[0, '#ff8fb0'], [2.1, '#ffd84a'], [4.2, '#ff8fb0']] as const) { const st = group(f, 0, 0.53, 0, a); st.rotation.z = 0.16; add(st, tube(0.02, 0.02, 1.3, 8), 'leaf:#2a9459', 0, 0.65, 0); for (let i = 0; i < 6; i++) { const petal = add(st, ball(0.12), c, Math.cos(i * 1.047) * 0.13, 1.34, Math.sin(i * 1.047) * 0.13); petal.scale.set(1, 0.55, 1); } add(st, ball(0.09), '#e8743b', 0, 1.38, 0); }
      const s = group(g, 0.32, 0, 0.36); add(s, tube(0.105, 0.12, 0.07), 'wood:#8a5633', 0, 0.035, 0); add(s, ball(0.1), 'snow:#ffffff', 0, 0.115, 0).scale.y = 0.5; for (const [r, h, k] of [[0.055, 0.09, 0.185], [0.04, 0.075, 0.23]] as const) add(s, cone(r, h), 'leaf:#23854f', 0, k, 0); add(s, ball(0.125), new THREE.MeshStandardMaterial({ color: '#e6f3ff', transparent: true, opacity: 0.22, roughness: 0.04, depthWrite: false }), 0, 0.185, 0, false);
    }
    pencils(g, id === 'claude' ? 1.2 : 1.22, 0, 0.36, color === DARK ? '#2b59c3' : color);
  }

  /** Стол человека. Возвращает абажур: вечером он светится сильнее. */
  function bossDesk(to: Obj, x: number, z: number) {
    const g = group(to, x, 0, z), oak = 'wood:#b97a48', deep = 'wood:#8a5633', brass = 'metal:#d9b166';
    add(g, board(3, 1.25, 0.12, 0.14), oak, 0, 0.94, 0); add(g, box(1.7, 0.6, 0.05), deep, 0, 0.62, -0.45);
    for (const k of [-1.12, 1.12]) drawers(g, k, 0.6, 1.02, 0.84, deep, oak, brass); for (const k of [-1.12, 1.12]) add(g, box(0.56, 0.1, 0.94), '#3d2415', k, 0.05, 0);
    monitor(group(g, 0, 0, -0.312), 1.6, 0.98, 1.76, 1.06); add(g, board(1.5, 0.52, 0.012, 0.04), 'cloth:#27355f', 0.06, 1.058, 0.27);
    add(g, board(0.95, 0.3, 0.026, 0.04), WHITE_PLASTIC, -0.08, 1.066, 0.25); keys(g, -0.08, 1.1, 0.25, 0.9, 0.25, 15, 5, '#fbfcff'); add(g, ball(0.075), WHITE_PLASTIC, 0.58, 1.085, 0.27).scale.set(0.78, 0.5, 1.2);
    for (let i = 0; i < 5; i++) add(g, slab(0.42, 0.012, 0.55), i % 2 ? '#dfe5fa' : '#ffffff', -1.1, 1.068 + i * 0.013, 0.1).rotation.y = i * 0.07;
    put(g, 'vase', 'glaze:#2f6f8f', -1.15, 1.06, -0.38); const cloth = fresh('cloth', '#ffd98a', { side: THREE.DoubleSide, emissive: '#ffae4a', emissiveIntensity: 0.3 }); put(g, 'shade', cloth, -1.15, 1.53, -0.38); add(g, ball(0.075), glow('#ffd9a0', 2.4), -1.15, 1.63, -0.38, false);
    pencils(g, 1.3, 1.06, -0.4, 'glaze:#d93a2b'); plant(g, 1.02, 1.06, -0.42, 0.26, '#ffffff', 9, 12);
    return cloth;
  }
  /** Книжный шкаф вдоль стены, лицом вправо. */
  function bookcase(to: Obj, x: number, z: number) {
    const g = group(to, x, 0, z, Math.PI / 2), wood = 'wood:#8a5633', list: Book[] = [], next = random(41), W = 2, LEVELS = [0.1, 0.63, 1.16, 1.69];
    add(g, box(W, 2.2, 0.04), 'wood:#6e4327', 0, 1.1, -0.23); for (const k of [-1, 1]) add(g, box(0.06, 2.24, 0.5), wood, k * (W / 2 - 0.03), 1.12, 0); for (const y of [...LEVELS, 2.24]) add(g, box(y > 2 ? W + 0.06 : W - 0.1, 0.05, y > 2 ? 0.54 : 0.46), wood, 0, y - 0.025, 0); add(g, box(W - 0.1, 0.08, 0.04), wood, 0, 0.04, 0.2);
    LEVELS.forEach((y, row) => {
      let at = -W / 2 + 0.08; const end = W / 2 - [0.1, 0.62, 0.1, 0.75][row]!;
      while (at < end) { const thick = 0.05 + next() * 0.055, high = 0.3 + next() * 0.13; if (at + thick > end) break; list.push({ at: [at + thick / 2, y, 0.02 + next() * 0.03], thick, high, deep: 0.27 + next() * 0.06, color: COVERS[Math.floor(next() * COVERS.length)]!, lean: 0 }); at += thick + 0.004; }
      list.push({ at: [at + 0.075, y, 0.03], thick: 0.06, high: 0.34, deep: 0.28, color: COVERS[row * 2 % 8]!, lean: row % 2 ? 0.2 : 0 });
    });
    for (let i = 0; i < 3; i++) list.push({ at: [0.42 + i * 0.015, 0.63 + i * 0.06, 0.03], thick: 0.058, high: 0.36 - i * 0.02, deep: 0.27, color: COVERS[i + 2]!, lie: true });
    books(g, list);
    const globe = group(g, 0.62, 1.69, 0.03); add(globe, tube(0.09, 0.11, 0.03), wood, 0, 0.015, 0); add(globe, tube(0.012, 0.012, 0.1), 'metal:#d9b166', 0, 0.07, 0); const earth = add(globe, ball(0.14), 'glaze:#3b7fd0', 0, 0.26, 0); earth.rotation.z = 0.4; for (const [a, b, s] of [[0.3, 0.4, 0.09], [1.6, -0.2, 0.08], [2.9, 0.3, 0.1], [4.4, 0, 0.09]] as const) { const land = add(earth, ball(s), 'glaze:#4fae5c', Math.sin(a) * Math.cos(b) * 0.075, Math.sin(b) * 0.09, Math.cos(a) * Math.cos(b) * 0.075, false); land.scale.y = 0.8; } add(globe, ring(0.165, 0.008, Math.PI), 'metal:#d9b166', 0, 0.26, 0).rotation.z = -Math.PI / 2 + 0.4;
    plant(g, -0.6, 2.24, 0, 0.36, '#e8743b', 10, 31); return g;
  }
  /** Кофейный уголок: тумба и автомат с нишей. Лицом туда, куда смотрит группа. */
  function machine(to: Obj, x: number, z: number, turn: number, sign: Obj) {
    const g = group(to, x, 0, z, turn), red = 'glaze:#c8352a';
    add(g, box(0.96, 0.9, 0.96), '#f3ead9', 0, 0.5, 0); add(g, box(0.9, 0.1, 0.86), '#3d2415', 0, 0.05, 0); add(g, board(1.04, 1.06, 0.06, 0.06), 'wood:#b97a48', 0, 0.94, 0);
    for (const k of [-0.235, 0.235]) { add(g, box(0.44, 0.74, 0.03), '#fff8ec', k, 0.52, 0.485); add(g, tube(0.013, 0.013, 0.2), 'metal:#d9b166', k * 0.3, 0.62, 0.525, false); }
    add(g, box(0.82, 0.08, 0.84), 'metal:#2b3252', 0, 1.04, 0); add(g, box(0.82, 1.05, 0.4), red, 0, 1.55, -0.2); add(g, box(0.82, 0.42, 0.8), red, 0, 1.87, 0); for (const k of [-0.38, 0.38]) add(g, box(0.06, 0.62, 0.74), red, k, 1.38, 0.02);
    add(g, slab(0.68, 0.56, 0.02), 'metal:#aab3cc', 0, 1.36, 0.01); add(g, slab(0.62, 0.02, 0.34), 'metal:#aab3cc', 0, 1.09, 0.22, false); many(g, slab(0.6, 0.012, 0.012), '#23283f', Array.from({ length: 9 }, (_, i) => ({ at: [0, 1.104, 0.08 + i * 0.036] })), false);
    add(g, box(0.24, 0.1, 0.16), 'metal:#2b3252', 0, 1.62, 0.2); for (const k of [-0.05, 0.05]) add(g, tube(0.018, 0.013, 0.09), STEEL, k, 1.54, 0.2); add(g, slab(0.5, 0.012, 0.03), glow('#ffd9a0', 1.8), 0, 1.655, 0.33, false); mug(g, 0, 1.108, 0.2, '#2b59c3', -0.7, 0.9);
    add(g, new THREE.PlaneGeometry(0.6, 0.15), sign, 0, 1.97, 0.405, false); [['#5fe0a0', -0.2], ['#ffb92e', 0], ['#6fa8ff', 0.2]].forEach(([c, k]) => { add(g, tube(0.042, 0.042, 0.03), STEEL, Number(k), 1.79, 0.405, false).rotation.x = Math.PI / 2; add(g, tube(0.028, 0.028, 0.02), glow(String(c), 1.2), Number(k), 1.79, 0.42, false).rotation.x = Math.PI / 2; });
    add(g, tube(0.25, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: '#dfeaf5', transparent: true, opacity: 0.3, roughness: 0.05, depthWrite: false }), 0, 2.19, -0.05, false); add(g, tube(0.225, 0.185, 0.13), 'pile:#4a2817', 0, 2.155, -0.05); add(g, tube(0.26, 0.26, 0.035), 'metal:#2b3252', 0, 2.3, -0.05);
    return g;
  }

  /** Кот: сидит, следит взглядом, мурлычет, а если его не трогать, сворачивается клубком. */
  function cat(to: Obj, x: number, z: number, turn: number) {
    const g = group(to, x, 0, z, turn), core = group(g, 0, 0, 0), coat = fresh('fur', '#ffffff', { vertexColors: true }), up = put(core, 'cat', coat), curl = put(core, 'catsleep', coat), head = group(g, 0, 0.53, 0.1), tail: Obj[] = [];
    curl.visible = false; put(head, 'cathead', coat); put(head, 'catnose', 'glaze:#d9776a', 0, 0, 0, false); put(head, 'catmouth', '#5a2a1c', 0, 0, 0, false);
    head.add(new THREE.Mesh(eyes('#6fb23a', [0.088, 0.17, 0.1932, 0.056, 1.1, 1.36]), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1 }))); const shine: Obj[] = []; for (const s of [-1, 1]) shine.push(add(head, ball(0.011), new THREE.MeshBasicMaterial(), s * 0.088 + 0.016, 0.193, 0.2415, false));
    const lids = put(head, 'catlids', mat('#e09140'), 0, 0, 0, false), nap = put(head, 'catnap', '#4a2412', 0, 0, 0, false);
    for (const s of [-1, 1]) for (const [a, b] of [[0.18, 0.02], [0.02, 0], [-0.14, -0.02]] as const) { const w = add(head, new THREE.CylinderGeometry(0.0012, 0.0026, 0.2, 5), '#fffaf0', s * 0.155, 0.095 + a * 0.12, 0.222 + b, false); w.rotation.set(0.25, 0, s * (Math.PI / 2 - a), 'YXZ'); w.rotation.y = s * 0.35; }
    const JOINTS = [[0, 0.085, -0.29], [0.1172, 0.0637, -0.4705], [0.3238, 0.0591, -0.4819], [0.4347, 0.071, -0.3217]]; JOINTS.forEach((p, i) => { const q = JOINTS[i - 1] ?? [0, 0, 0]; tail.push(group(tail[i - 1] ?? core, p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!)); });
    const rope = new THREE.SkinnedMesh(all.get('cattail'), coat); rope.castShadow = rope.receiveShadow = true; rope.frustumCulled = false; g.position.set(0, 0, 0); g.rotation.y = 0; g.removeFromParent(); g.updateMatrixWorld(true); core.add(rope); rope.bind(new THREE.Skeleton([core, ...tail]), new THREE.Matrix4()); to.add(g); g.position.set(x, 0, z); g.rotation.y = turn;
    const h = new THREE.Shape(); h.moveTo(0, -0.05); h.bezierCurveTo(-0.09, 0.02, -0.05, 0.085, 0, 0.045); h.bezierCurveTo(0.05, 0.085, 0.09, 0.02, 0, -0.05); const heartShape = new THREE.ExtrudeGeometry(h, { depth: 0.015, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2 }), hearts = [0, 1, 2].map(() => { const o = add(g, heartShape, new THREE.MeshBasicMaterial({ color: '#ff5f86', transparent: true }), 0, 0, 0, false); o.visible = false; return o; });
    let bored = 0, happy = 0, lying = 0;
    return {
      g, asleep: () => lying > 0.5,
      pet() { bored = 0; happy = 1.6; },
      tick(dt: number, now: number, calm: boolean, who: { x: number; z: number }, bed: boolean) {
        bored += dt; happy = Math.max(0, happy - dt); const want = bed || bored > 25 ? 1 : 0; lying = calm ? want : lying + Math.max(-dt * 2, Math.min(dt * 1.4, want - lying));
        const k = lying * lying * (3 - 2 * lying), down = k > 0.5, soft = Math.min(1, dt * 6), breath = calm ? 0 : Math.sin(now / (down ? 900 : 520)) * (down ? 0.022 : 0.01);
        up.visible = rope.visible = !down; curl.visible = down; core.scale.set(1, (down ? 0.5 + k * 0.5 : 1 - k * 0.8) + breath, 1);
        head.position.set(-0.045 * k, 0.53 - 0.455 * k + breath * 0.6, 0.1 + 0.02 * k);
        const dx = who.x - g.position.x, dz = who.z - g.position.z, see = Math.hypot(dx, dz) < 4.5 && !down, a = Math.atan2(dx, dz) - g.rotation.y, side = Math.atan2(Math.sin(a), Math.cos(a)), look = see && Math.abs(side) < 2 ? Math.max(-0.95, Math.min(0.95, side)) : calm ? 0 : Math.sin(now / 2600) * 0.4;
        const rub = happy && !calm ? Math.sin(now / 130) * 0.14 : 0;
        head.rotation.y += ((down ? -0.35 : look) - head.rotation.y) * soft; head.rotation.x += ((down ? 0.06 : happy ? -0.3 : see ? -0.2 : 0) - head.rotation.x) * soft; head.rotation.z += ((down ? 0.3 : rub) - head.rotation.z) * soft;
        const shut = down || happy > 0 || (!calm && now % 4300 < 130); lids.visible = nap.visible = shut; for (const s of shine) s.visible = !shut;
        tail.forEach((t, i) => { t.rotation.y = calm ? 0 : Math.sin(now / (happy ? 260 : 620) - i * 0.8) * (happy ? 0.2 : 0.1) * (0.4 + i * 0.35); t.rotation.x = i === 3 && !calm ? -0.25 - Math.sin(now / 620 - 2) * 0.25 : 0; });
        hearts.forEach((o, i) => { const t = 1.6 - happy - i * 0.22; o.visible = happy > 0 && t > 0 && t < 1.15; o.position.set(Math.sin(i * 2.3) * 0.16, 1.02 + t * 0.5, 0.15); o.rotation.y = head.rotation.y; o.material.opacity = Math.max(0, 1 - t); });
      },
    };
  }
  return { chair, mug, coffee, books, plant, monitor, desk, laptop, trinkets, bossDesk, bookcase, machine, cat };
}
const WHITE_PLASTIC = '#e8ecf8';
