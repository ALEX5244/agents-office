// Люди и агенты в объёмном офисе. Фигуры вылеплены в Blender (art/people.py), здесь они получают суставы, цвета и причёски.
import * as THREE from 'three';
import packed from './people.bin';
import { unpack } from './shapes.ts';

type Obj = any;
/** Глаза: зрачок, радужка, тёмный ободок и белок кольцами. */
export function eyes(iris: string, [X, Y, Z, R, TALL, WIDE]: [x: number, y: number, z: number, r: number, tall: number, wide: number] = [0.158, 0.405, 0.258, 0.122, 1.2, 1]): Obj {
  const spots: number[] = [], normals: number[] = [], colors: number[] = [], faces: number[] = [], N = 40, edge = new THREE.Color(iris), at = (k: number) => edge.clone().multiplyScalar(k);
  const rings: [number, Obj][] = [[0, new THREE.Color('#120a0c')], [0.35, new THREE.Color('#120a0c')], [0.37, at(0.45)], [0.52, at(0.9)], [0.68, at(1.5)], [0.7, at(0.22)], [0.76, at(0.22)], [0.78, new THREE.Color('#fffdf8')], ...[0.95, 1.15, 1.4, 1.7, 2.05].map((a) => [a, new THREE.Color('#fffdf8')] as [number, Obj])];
  for (const s of [-1, 1]) {
    const gaze = new THREE.Vector3(-s * 0.03, -0.02, 1).normalize(), a = new THREE.Vector3(0, 1, 0).cross(gaze).normalize(), b = gaze.clone().cross(a), start = spots.length / 3;
    rings.forEach(([deg, c], r) => { const t = Math.min(2.1, deg * WIDE); for (let j = 0; j < N; j++) {
      const f = (j / N) * Math.PI * 2, v = gaze.clone().multiplyScalar(Math.cos(t)).addScaledVector(a, Math.cos(f) * Math.sin(t)).addScaledVector(b, Math.sin(f) * Math.sin(t));
      spots.push(s * X + v.x * R, Y + v.y * R * TALL, Z + v.z * R); normals.push(v.x, v.y, v.z); colors.push(c.r, c.g, c.b);
      if (r) { const k = start + r * N, n = (j + 1) % N; faces.push(k - N + j, k + j, k + n, k - N + j, k + n, k - N + n); }
    } });
  }
  const g = new THREE.BufferGeometry(); for (const [name, list] of [['position', spots], ['normal', normals], ['color', colors]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(list, 3));
  g.setIndex(faces); return g;
}

export type Hair = 'short' | 'spiky' | 'bob' | 'long' | 'bun' | 'curly' | 'none';
export interface Dress { shirt: string; skin: string; hair: Hair; hairColor: string; iris: string; shoes: string; glasses?: boolean; phones?: string; scarf?: string; hat?: boolean }
export interface Body {
  g: Obj; head: Obj; legs: Obj[]; knees: Obj[]; arms: Obj[]; elbows: Obj[]; hands: Obj[];
  /** Что лежит в ладони. Само держится ровно, как ни согни руку. */
  palms: Obj[]; lids: Obj;
  /** Надевает и снимает колпак. */
  festive(on: boolean): void;
}
/** Рука: наклон вперёд, в сторону, сгиб локтя, локоть внутрь, поворот кисти, кисть к себе. */
export type Arm = [ahead: number, out: number, bend: number, inward?: number, twist?: number, wrist?: number];

const REST = 38 * Math.PI / 180, UP = 0.245, FORE = 0.225;
type Tailor = { mat(name: string): Obj; fresh(kind: string, color?: string, more?: object): Obj };
export function person({ mat, fresh }: Tailor, d: Dress): Body {
  const all = unpack(packed), g = new THREE.Group(), joint = (to: Obj, x: number, y: number, z: number) => { const o = new THREE.Group(); o.position.set(x, y, z); to.add(o); return o; };
  const wear = (to: Obj, name: string, m: Obj, shadow = true) => { const o = new THREE.Mesh(all.get(name), m); o.castShadow = shadow; o.receiveShadow = true; to.add(o); return o; };
  const head = joint(g, 0, 1.22, 0), core = joint(g, 0, 0, 0), arms: Obj[] = [], elbows: Obj[] = [], hands: Obj[] = [], palms: Obj[] = [], legs: Obj[] = [], knees: Obj[] = [];
  const skin = fresh('skin', d.skin), knit = `knit:${d.shirt}`, rib = `rib:${d.shirt}`;
  for (const s of [-1, 1]) {
    const arm = joint(g, s * 0.235, 1.165, 0), elbow = joint(arm, 0, -UP, 0), hand = joint(elbow, 0, -FORE, 0), leg = joint(g, s * 0.125, 0.62, 0), knee = joint(leg, s * 0.017, -0.26, 0.02), n = s < 0 ? 'L' : 'R';
    arm.rotation.z = s * REST; arms.push(arm); elbows.push(elbow); hands.push(hand); legs.push(leg); knees.push(knee); palms.push(joint(hand, -s * 0.125, -0.12, 0.03));
    wear(hand, `hand${n}`, skin); wear(elbow, `cuff${n}`, mat(rib)).position.y = -FORE;
    wear(knee, `turnup${n}`, mat('cloth:#5a6bab'), false); wear(knee, `shoe${n}`, mat(`shoe:${d.shoes}`)); wear(knee, `sole${n}`, mat('#fbf5ea')); wear(knee, `laces${n}`, mat('#fffaf0'), false);
  }
  // Свитер и джинсы тянутся за суставами
  g.updateMatrixWorld(true);
  for (const [name, m, bones] of [['sweater', mat(knit), [core, arms[0], elbows[0], arms[1], elbows[1]]], ['pants', mat('cloth:#3b4a86'), [core, legs[0], knees[0], legs[1], knees[1]]]] as const) {
    const o = new THREE.SkinnedMesh(all.get(name), m); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; g.add(o); o.bind(new THREE.Skeleton([...bones]), new THREE.Matrix4());
  }
  wear(g, 'hem', mat(rib), false);
  if (d.scarf) { wear(g, 'scarf', mat(`knit:${d.scarf}`)); wear(g, 'tassels', mat(`knit:${d.scarf}`), false); } else wear(g, 'collar', mat(rib), false);
  // Голова
  wear(head, 'head', fresh('skin', d.skin, { vertexColors: true })); wear(head, 'mouth', mat('#7a2c24'), false); wear(head, 'lash', mat('#2a1510'), false);
  wear(head, 'brow', mat(new THREE.Color(d.hair === 'none' ? '#5b3420' : d.hairColor).multiplyScalar(0.6).getStyle()), false);
  const eye = new THREE.Mesh(eyes(d.iris), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12 })); head.add(eye); wear(head, 'spark', new THREE.MeshBasicMaterial(), false);
  const lids = wear(head, 'blink', skin, false); lids.visible = false;
  const locks = d.hair === 'none' ? null : fresh('fur', d.hairColor, { vertexColors: true, roughness: 0.55 }), loose = locks && wear(head, d.hair, locks);
  const flat = d.hat && d.hair === 'spiky' ? wear(head, 'short', locks) : null; if (flat) flat.visible = false; // ёжик под колпаком примят
  if (d.glasses) wear(head, 'glasses', mat('glaze:#1c2342'), false);
  if (d.phones) { wear(head, 'phones', mat(`glaze:${d.phones}`)); wear(head, 'pads', mat('#23283f'), false); }
  const hat = joint(head, 0, 0, 0); hat.visible = false;
  if (d.hat) { wear(hat, 'band', mat('snow:#fffaf0')); wear(hat, 'hat', mat('cloth:#e0402f')); wear(hat, 'pom', mat('snow:#fffaf0')); }
  const b = { g, head, legs, knees, arms, elbows, hands, palms, lids, festive: (on: boolean) => { hat.visible = on; if (flat) { flat.visible = on; loose.visible = !on; } } };
  for (const i of [0, 1]) reach(b, i, HANG, 1);
  return b;
}

export const HANG: Arm = [0, 0.27, -0.22];
/** Плавно ведёт руку к нужному положению. soft: какую часть пути пройти сейчас, 1 означает сразу. */
export function reach(b: Body, i: number, [ahead, out, bend, inward = 0, twist = 0, wrist = 0]: Arm, soft: number) {
  const s = i ? 1 : -1, arm = b.arms[i].rotation, elbow = b.elbows[i].rotation, hand = b.hands[i].rotation, go = (from: number, to: number) => from + (to - from) * soft;
  arm.x = go(arm.x, ahead); arm.z = go(arm.z, s * out); elbow.x = go(elbow.x, bend); elbow.z = go(elbow.z, -s * inward); hand.y = go(hand.y, s * twist); hand.x = go(hand.x, wrist);
  b.palms[i].rotation.x = -arm.x - elbow.x;
}
/** Шаг: phase растёт, пока идём, size 0 значит стоим. Колено сгибается, когда нога идёт вперёд. */
export function stride(b: Body, phase: number, size: number) {
  b.legs.forEach((l, i) => { const f = phase + i * Math.PI; l.rotation.x = Math.sin(f) * 0.62 * size; b.knees[i].rotation.x = Math.max(0, -Math.cos(f)) * 0.95 * size + 0.04 * size; });
}
/** Садится на стул. */
export function sit(b: Body) { for (const l of b.legs) l.rotation.x = -Math.PI / 2; for (const k of b.knees) k.rotation.x = Math.PI / 2; b.g.position.y = 0.05; }
