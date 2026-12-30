// Объёмный офис, по которому можно ходить. У стола агента можно дать задание, ответить на вопрос и прочитать ответ.
import * as THREE from 'three';
import { HAIR_COLORS, SHIRTS, type Me } from '../shared/me.ts';
import type { AgentId } from '../shared/types.ts';
import { button, el } from './dom.ts';
import type { Look } from './office.ts';

/** У Three.js здесь нет описаний типов, см. three.d.ts. */
type Obj = any;
type State = 'ask' | 'work' | 'free';
export interface Guest {
  look: Look; state: State;
  /** Что делает сейчас: текст задания и последнее сообщение программы. */
  task: string; latest: string;
  /** Почему задание дать нельзя: не установлен, нужно войти. Пусто, если можно. */
  trouble: string;
  ask?: { title: string; text: string; decide(allow: boolean): void };
  /** Последний ответ за этот запуск. n растёт с каждым новым. */
  result?: { n: number; good: boolean; task: string; text: string; show(): Node[]; canTalk: boolean };
}
export interface Visit {
  me: Me;
  /** Кто в офисе и чем занят. Спрашиваем постоянно, пока человек гуляет. */
  team(): Guest[];
  folder(): string;
  /** Отдаёт задание только для чтения. Возвращает причину отказа или пустую строку. */
  give(id: AgentId, text: string, keep: boolean): string;
  stop(id: AgentId): void;
  /** Человек вышел кнопкой или клавишей Esc. */
  left(): void;
}
const SEATS = [[], [0], [-3.2, 3.2], [-5.6, 0, 5.6]];
const KEYS: Record<string, 'f' | 'b' | 'l' | 'r'> = { ArrowUp: 'f', KeyW: 'f', ArrowDown: 'b', KeyS: 'b', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r' };
/** Кабинет отделён от офиса стеклянной стеной: её z, середина двери, стол человека. */
const GLASS = 7, DOOR = 2, DESK = { x: -1.3, z: 10 }, START = { x: DOOR, z: 9.8 };
/** Дверь на улицу в правой стене: её z. Двор вокруг здания. */
const EXIT = 3.5, YARD = { left: -14, right: 21, back: -20, front: 18 };
type Zone = 'study' | 'team' | 'out';
type Spot = [number, number];
const zone = (p: { x: number; z: number }): Zone => Math.abs(p.x) < 9 && p.z > -7 && p.z <= GLASS ? 'team' : Math.abs(p.x) < 5 && p.z > GLASS && p.z < 13.5 ? 'study' : 'out';
/** Как пройти из одной части в сторону другой: точка перед дверью и точка за ней. */
const hop = (a: Zone, b: Zone): [Spot, Spot] => a === 'study' ? [[DOOR, 8], [DOOR, 6]] : a === 'out' ? [[10.4, EXIT], [8, EXIT]] : b === 'study' ? [[DOOR, 6], [DOOR, 8]] : [[8, EXIT], [10.4, EXIT]];
/** Чем агент занимается в свободное время: где стоит, куда смотрит, сколько секунд. */
interface Rest { id: 'coffee' | 'cat' | 'window' | 'tree' | 'dance' | 'snow'; spot: Spot; face: Spot; time: number; what: string; line: string }
const RESTS: Rest[] = [
  { id: 'coffee', spot: [6.8, -0.6], face: [8.3, -0.8], time: 10, what: 'Пьёт кофе', line: 'Кофе-брейк!' },
  { id: 'cat', spot: [2.6, 3.1], face: [3.3, 2.4], time: 9, what: 'Гладит кота', line: 'Кто тут хороший котик?' },
  { id: 'window', spot: [0, -6.1], face: [0, -20], time: 11, what: 'Смотрит в окно', line: 'Красота за окном!' },
  { id: 'tree', spot: [-3.7, 0.5], face: [-5.7, -0.5], time: 11, what: 'Наряжает ёлку', line: 'Ещё один шарик!' },
  { id: 'dance', spot: [-0.6, 1.6], face: [-0.6, 9], time: 9, what: 'Танцует', line: 'Обожаю эту песню!' },
  { id: 'snow', spot: [5, -11.2], face: [0, -10], time: 16, what: 'Играет в снежки', line: 'Лови снежок!' },
  { id: 'snow', spot: [-4.6, -11.6], face: [0, -10], time: 16, what: 'Играет в снежки', line: 'Лови снежок!' },
];
const DARK = '#14204a', WHITE = '#ffffff', RED = '#d93a2b', FUR = '#f0a04b';

/** Показывает комнату внутри host. Возвращает уборку или null, если объёмной графики на этом Mac нет. */
export function enter(host: HTMLElement, visit: Visit): (() => void) | null {
  const canvas = el('canvas', { tabIndex: 0 });
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Объёмный офис. Ходить: стрелки или WASD. Прыгнуть: пробел. Действие: E. Взять или поставить кофе: Q. Выпить: F. Бросить снежок на улице: R. Выйти: Esc.');
  let renderer: Obj;
  // Цвета как в плоском офисе, без пересчёта.
  THREE.ColorManagement.enabled = false;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); } catch { return null; }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  const talk = button('', () => act(), 'talk'), said = el('p', { className: 'said' });
  said.setAttribute('role', 'status');
  const help = el('p', { className: 'help', textContent: 'Ходить: стрелки, WASD или щелчок по полу. Действие: E. Камера: потяни мышью.' });
  talk.hidden = said.hidden = true;
  const panel = el('div', { className: 'panel', hidden: true });
  const hold = button('', () => cup()), sip = button('F: глоток', () => drink()), toss = button('', () => fling()), mugs = el('div', { className: 'mugs' }, hold, sip, toss);
  host.replaceChildren(canvas, help, said, talk, mugs, panel, button('Выйти (Esc)', () => visit.left(), 'leave'));

  const still = matchMedia('(prefers-reduced-motion:reduce)'), root = document.documentElement;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1.7, 0.1, 150);
  const sky = new THREE.HemisphereLight(WHITE, '#d8b46a', 1), sun = new THREE.DirectionalLight('#fff4dc', 1);
  sun.position.set(6, 13, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17 });
  scene.add(sky, sun, sun.target);

  // Кирпичики, из которых собрано всё остальное
  const mats = new Map<string, Obj>();
  const mat = (color: string) => { let m = mats.get(color); if (!m) mats.set(color, m = new THREE.MeshLambertMaterial({ color })); return m; };
  const glow = (color: string) => new THREE.MeshBasicMaterial({ color, transparent: true });
  const add = (to: Obj, shape: Obj, material: Obj, x: number, y: number, z: number, shadow = true): Obj => {
    const o = new THREE.Mesh(shape, typeof material === 'string' ? mat(material) : material);
    o.position.set(x, y, z); o.castShadow = shadow; o.receiveShadow = true; to.add(o);
    return o;
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d), ball = (r: number) => new THREE.SphereGeometry(r, 28, 20);
  const tube = (top: number, bottom: number, h: number, n = 28) => new THREE.CylinderGeometry(top, bottom, h, n), cone = (r: number, h: number) => new THREE.ConeGeometry(r, h, 28);
  const ring = (r: number, thick: number, arc = Math.PI * 2) => new THREE.TorusGeometry(r, thick, 10, 96, arc);
  const place = (to: Obj, x: number, z: number) => { const g = new THREE.Group(); g.position.set(x, 0, z); to.add(g); return g; };
  const label = (text: string, back: string) => {
    const c = el('canvas', { width: 512, height: 128 }), g = c.getContext('2d')!;
    g.fillStyle = back; g.fillRect(0, 0, 512, 128);
    g.fillStyle = WHITE; g.font = '700 76px "Rubik Variable",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 68, 480);
    return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c) });
  };

  // Комната. Боковые и передняя стены видны только изнутри, поэтому не загораживают камеру.
  const paint = { wall: new THREE.MeshLambertMaterial(), floor: new THREE.MeshLambertMaterial(), line: new THREE.MeshLambertMaterial(), hills: new THREE.MeshLambertMaterial(), ground: new THREE.MeshLambertMaterial() };
  const house = new THREE.Group(), festive = new THREE.Group(), frost = new THREE.Group(), around = new THREE.Group(), shell = new THREE.Group(); scene.add(house, frost, around); house.add(festive, shell);
  add(house, box(18, 0.2, 14), paint.floor, 0, -0.1, 0, false);
  for (let z = -6; z < 7; z += 1.5) add(house, box(18, 0.012, 0.04), paint.line, 0, 0.006, z, false);
  for (const [w, h, x, y] of [[18, 1.2, 0, 0.6], [18, 1.1, 0, 4.55], [1.6, 2.8, -8.2, 2.6], [1.6, 2.8, 8.2, 2.6], [1.9, 2.8, -3.35, 2.6], [1.9, 2.8, 3.35, 2.6]] as const) add(house, box(w, h, 0.3), paint.wall, x, y, -7);
  for (const [x, w] of [[-5.85, 3.1], [0, 4.8], [5.85, 3.1]] as const) {
    add(house, box(w + 0.3, 0.14, 0.56), WHITE, x, 1.2, -6.95); add(house, box(w + 0.3, 0.14, 0.48), WHITE, x, 4, -6.95);
    for (const k of [-1, 1]) add(house, box(0.14, 2.9, 0.46), WHITE, x + (k * w) / 2, 2.6, -6.95);
    if (w < 4) add(house, box(0.1, 2.8, 0.2), WHITE, x, 2.6, -6.95);
  }
  for (const [w, x, z, turn] of [[14, -9, 0, Math.PI / 2], [9.6, 9, -2.2, -Math.PI / 2], [2.6, 9, 5.7, -Math.PI / 2], [4, -7, 7, Math.PI], [4, 7, 7, Math.PI], [6.5, -5, 10.25, Math.PI / 2], [6.5, 5, 10.25, -Math.PI / 2], [10, 0, 13.5, Math.PI]] as const) add(house, new THREE.PlaneGeometry(w, 5.1), paint.wall, x, 2.55, z, false).rotation.y = turn;
  // Кабинет: пол, стеклянная стена с проёмом, стол, компьютер
  add(house, box(10, 0.2, 6.5), paint.floor, 0, -0.1, 10.25, false);
  for (let z = 7.5; z < 13.5; z += 1.5) add(house, box(10, 0.012, 0.04), paint.line, 0, 0.006, z, false);
  const split = new THREE.Group(), study = new THREE.Group(); house.add(split, study);
  const pane = new THREE.MeshBasicMaterial({ color: '#d8ecff', transparent: true, opacity: 0.16, depthWrite: false });
  for (const [x, w] of [[-1.95, 6.1], [3.95, 2.1]] as const) { add(split, box(w, 0.9, 0.16), paint.wall, x, 0.45, GLASS); add(split, box(w, 0.08, 0.24), WHITE, x, 0.94, GLASS); add(split, box(w, 2.4, 0.04), pane, x, 2.18, GLASS, false); }
  for (const x of [-4.93, -1.95, DOOR - 0.95, DOOR + 0.95, 4.93]) add(split, box(0.14, 3.4, 0.2), WHITE, x, 1.7, GLASS);
  add(split, box(10, 0.16, 0.24), WHITE, 0, 3.44, GLASS);
  add(split, new THREE.PlaneGeometry(1.7, 0.42), label('Агенты', '#2b59c3'), DOOR, 3.12, GLASS + 0.03, false); add(split, new THREE.PlaneGeometry(1.7, 0.42), label('Кабинет', RED), DOOR, 3.12, GLASS - 0.03, false).rotation.y = Math.PI;
  add(study, tube(2.1, 2.1, 0.03, 96), '#2b59c3', DESK.x, 0.02, DESK.z + 0.5, false);
  add(study, box(3, 0.12, 1.25), '#a86a3d', DESK.x, 1, DESK.z); for (const k of [-1.3, 1.3]) add(study, box(0.14, 0.94, 1.05), '#7a4a2b', DESK.x + k, 0.47, DESK.z); add(study, box(2.6, 0.6, 0.06), '#7a4a2b', DESK.x, 0.62, DESK.z - 0.45);
  add(study, box(0.5, 0.04, 0.3), DARK, DESK.x, 1.08, DESK.z - 0.3); add(study, box(0.1, 0.24, 0.06), DARK, DESK.x, 1.2, DESK.z - 0.34); add(study, box(1.6, 0.98, 0.06), DARK, DESK.x, 1.76, DESK.z - 0.32);
  add(study, box(0.95, 0.03, 0.28), WHITE, DESK.x, 1.075, DESK.z + 0.25); add(study, ball(0.08), WHITE, DESK.x + 0.66, 1.08, DESK.z + 0.25).scale.set(0.8, 0.5, 1.2);
  // Стопка бумаг, лампа, кресло, полка, цветок
  for (let i = 0; i < 4; i++) add(study, box(0.42, 0.03, 0.55), i % 2 ? '#dfe5fa' : WHITE, DESK.x - 1.1, 1.08 + i * 0.03, DESK.z + 0.05).rotation.y = i * 0.12;
  add(study, tube(0.15, 0.17, 0.05), DARK, DESK.x - 1.15, 1.09, DESK.z - 0.42); add(study, tube(0.025, 0.025, 0.65), DARK, DESK.x - 1.15, 1.4, DESK.z - 0.42); add(study, cone(0.24, 0.3), '#ffd84a', DESK.x - 1.15, 1.8, DESK.z - 0.42);
  const seat = place(study, DESK.x, DESK.z + 1.45); add(seat, tube(0.38, 0.38, 0.1), RED, 0, 0.4, 0); add(seat, tube(0.05, 0.05, 0.34), DARK, 0, 0.2, 0); add(seat, tube(0.34, 0.38, 0.06), DARK, 0, 0.03, 0); add(seat, box(0.72, 0.75, 0.1), RED, 0, 0.95, 0.4);
  add(study, box(0.5, 2.2, 2), '#7a4a2b', -4.7, 1.1, 11.8);
  for (let i = 0; i < 24; i++) add(study, box(0.3, 0.4 + (i % 3) * 0.06, 0.12), [RED, '#2b59c3', '#ffd84a', '#23854f', '#7a4fd6'][i % 5]!, -4.42, 0.45 + Math.floor(i / 8) * 0.65, 11.02 + (i % 8) * 0.22);
  add(study, tube(0.38, 0.28, 0.6), WHITE, 4.3, 0.3, 12.6);
  for (let i = 0; i < 6; i++) { const leaf = add(study, ball(0.5), '#23854f', 4.3 + Math.cos(i) * 0.25, 1.15 + (i % 3) * 0.2, 12.6 + Math.sin(i) * 0.2); leaf.scale.set(0.28, 1.3, 0.14); leaf.rotation.set(Math.sin(i) * 0.5, i, Math.cos(i) * 0.5); }
  add(house, tube(3.1, 3.1, 0.03, 96), RED, 0, 0.02, 1.6, false); add(house, ring(2.75, 0.04), WHITE, 0, 0.04, 1.6, false).rotation.x = Math.PI / 2;
  // Над дверью на улицу и вид здания снаружи: крыша и стены, которые изнутри не показываем
  const sheet = (to: Obj, w: number, h: number, x: number, y: number, z: number, turn: number, m: Obj | string = paint.wall) => { const o = add(to, new THREE.PlaneGeometry(w, h), m, x, y, z, false); o.rotation.y = turn; return o; };
  const E = Math.PI / 2;
  sheet(house, 1.8, 1.7, 9, 4.25, EXIT, -E); sheet(house, 1.7, 0.42, 8.93, 3.75, EXIT, -E, label('Улица', '#23854f'));
  for (const z of [EXIT - 0.95, EXIT + 0.95]) add(house, box(0.3, 3.4, 0.14), WHITE, 9, 1.7, z); add(house, box(0.3, 0.14, 2.04), WHITE, 9, 3.44, EXIT);
  for (const [w, h, x, y, z, turn] of [[14, 5.1, -9, 2.55, 0, -E], [9.6, 5.1, 9.02, 2.55, -2.2, E], [2.6, 5.1, 9.02, 2.55, 5.7, E], [1.8, 1.7, 9.02, 4.25, EXIT, E], [4, 5.1, -7, 2.55, 7, 0], [4, 5.1, 7, 2.55, 7, 0], [6.5, 5.1, -5, 2.55, 10.25, -E], [6.5, 5.1, 5, 2.55, 10.25, E], [10, 5.1, 0, 2.55, 13.5, 0]] as const) sheet(shell, w, h, x, y, z, turn);
  sheet(shell, 1.7, 0.42, 9.06, 3.75, EXIT, E, label('Офис', RED));
  const roof = new THREE.MeshLambertMaterial(); add(shell, box(18.8, 0.35, 14.8), roof, 0, 5.27, 0, false); add(shell, box(10.8, 0.35, 6.9), roof, 0, 5.26, 10.4, false);
  // Двор. Северная часть видна из окон всегда, остальное показываем, когда оно не мешает камере
  add(scene, box(260, 0.2, 260), paint.ground, 0, -0.22, 0, false);
  const hill = (to: Obj, x: number, z: number, h: number) => { add(to, cone(h, h), paint.hills, x, h / 2 - 0.3, z, false); add(to, cone(h * 0.36, h * 0.36), WHITE, x, h * 0.82 - 0.26, z, false); };
  for (const [x, h] of [[-14, 7], [-6, 5.5], [4, 7], [13, 6]] as const) hill(scene, x, -30, h);
  for (const [x, z, h] of [[36, -22, 8], [38, -6, 7], [37, 10, 9], [26, 34, 8], [8, 36, 7], [-10, 35, 9], [-32, 20, 8], [-34, 0, 7], [-32, -18, 9]] as const) hill(around, x, z, h);
  const rail = (to: Obj, x1: number, z1: number, x2: number, z2: number) => {
    const long = Math.hypot(x2 - x1, z2 - z1), flat = z1 === z2;
    for (const y of [0.45, 0.85]) add(to, box(flat ? long : 0.08, 0.1, flat ? 0.08 : long), '#a86a3d', (x1 + x2) / 2, y, (z1 + z2) / 2);
    for (let d = 0; d <= long; d += 2.5) add(to, box(0.16, 1.15, 0.16), '#7a4a2b', x1 + ((x2 - x1) * d) / long, 0.55, z1 + ((z2 - z1) * d) / long);
  };
  rail(scene, YARD.left, YARD.back, YARD.right, YARD.back); rail(around, YARD.left, YARD.front, YARD.right, YARD.front); rail(around, YARD.left, YARD.back, YARD.left, YARD.front); rail(around, YARD.right, YARD.back, YARD.right, YARD.front);
  const FIRS = [[-10, -16.5], [9.5, -17], [17, -15], [18.5, 0], [16.5, 11], [-11.8, 4]] as const, white = new THREE.Group(); frost.add(white);
  for (const [x, z] of FIRS) {
    const fir = place(z < -10 ? scene : around, x, z); add(fir, tube(0.2, 0.24, 0.6), '#7a4a2b', 0, 0.3, 0);
    for (const [r, h, y, c] of [[1.4, 1.7, 1.3, '#1c7443'], [1.05, 1.5, 2.2, '#23854f'], [0.7, 1.3, 3, '#2c9a5d']] as const) add(fir, cone(r, h), c, 0, y, 0);
    if (z < -10) add(white, cone(0.36, 0.62), WHITE, x, 3.4, z);
  }
  // Мишени: от попадания падают и сами встают
  const marks = ([[-6.5, -13.5], [5.5, -14.5], [14, -10]] as const).map(([x, z]) => {
    const g = place(scene, x, z); g.rotation.y = Math.atan2(6 - x, -8 - z); add(g, tube(0.07, 0.07, 1.4), '#7a4a2b', 0, 0.7, 0);
    for (const [r, c, d] of [[0.62, RED, 0], [0.42, WHITE, 0.03], [0.2, RED, 0.06]] as const) add(g, tube(r, r, 0.08), c, 0, 1.6, d).rotation.x = E;
    return { g, x, z, down: 0 };
  });
  const dots = (count: number, size: number, spot: () => [number, number, number]) => {
    const shape = new THREE.BufferGeometry(); shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, spot).flat()), 3));
    return new THREE.Points(shape, new THREE.PointsMaterial({ color: WHITE, size }));
  };
  const stars = dots(420, 0.3, () => { const a = Math.random() * Math.PI * 2; return [Math.sin(a) * 60, 9 + Math.random() * 40, Math.cos(a) * 60]; });
  const flakes = [dots(600, 0.11, () => [Math.random() * 30 - 15, Math.random() * 9, -7.6 - Math.random() * 13]), dots(700, 0.11, () => { const right = Math.random() < 0.6; return [right ? 9.5 + Math.random() * 14 : -9.5 - Math.random() * 7, Math.random() * 9, Math.random() * 40 - 21]; })];
  scene.add(stars); frost.add(flakes[0]); around.add(flakes[1]);
  const snowman = place(frost, 0, -10), topper = place(snowman, 0, 0);
  for (const [r, y] of [[0.95, 0.85], [0.7, 2.05], [0.5, 2.95]] as const) add(snowman, ball(r), WHITE, 0, y, 0);
  add(topper, tube(0.62, 0.62, 0.08), DARK, 0, 3.33, 0); add(topper, tube(0.38, 0.38, 0.6), DARK, 0, 3.65, 0); add(topper, tube(0.39, 0.39, 0.12), RED, 0, 3.45, 0);
  add(snowman, cone(0.09, 0.5), '#e8743b', 0, 2.95, 0.65).rotation.x = Math.PI / 2; add(snowman, ring(0.47, 0.13), RED, 0, 2.6, 0).rotation.x = Math.PI / 2;
  for (const k of [-1, 1]) { add(snowman, ball(0.06), DARK, k * 0.17, 3.08, 0.46); add(snowman, tube(0.05, 0.05, 1.2), '#7a4a2b', k * 1.1, 2.4, 0).rotation.z = -k; }
  for (const y of [2.2, 1.9]) add(snowman, ball(0.07), DARK, 0, y, 0.68);

  /** Круги, сквозь которые не пройти: x, z, радиус. */
  const solid: [number, number, number][] = [[DESK.x - 0.8, DESK.z, 0.75], [DESK.x + 0.8, DESK.z, 0.75], [DESK.x, DESK.z + 1.45, 0.4], [-4.7, 11.3, 0.4], [-4.7, 12.3, 0.4], [4.3, 12.6, 0.4], ...FIRS.map(([x, z]) => [x, z, 0.6] as [number, number, number]), ...marks.map((m) => [m.x, m.z, 0.15] as [number, number, number])];
  // Ёлка, гирлянда, кофе, цветок
  const tree = place(festive, -5.7, -0.5), lights: Obj[] = [];
  add(tree, tube(0.2, 0.24, 0.6), '#7a4a2b', 0, 0.3, 0);
  for (const [r, h, y, c] of [[1.5, 1.7, 1.3, '#1c7443'], [1.15, 1.5, 2.2, '#23854f'], [0.8, 1.3, 3, '#2c9a5d']] as const) add(tree, cone(r, h), c, 0, y, 0);
  for (let i = 0; i < 46; i++) {
    const y = 0.75 + (i / 46) * 2.7, r = y < 1.5 ? (1.5 * (2.15 - y)) / 1.7 : y < 2.4 ? (1.15 * (2.95 - y)) / 1.5 : (0.8 * (3.65 - y)) / 1.3, m = glow(['#fff0a0', '#ff5a48', '#fff0a0', '#b48cff'][i % 4]!);
    add(tree, ball(i % 4 === 1 ? 0.12 : 0.075), m, Math.cos(i * 2.4) * r, y, Math.sin(i * 2.4) * r, false); lights.push(m);
  }
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 + Math.PI / 2, r = i % 2 ? 0.15 : 0.36; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  add(tree, new THREE.ExtrudeGeometry(star, { depth: 0.08, bevelEnabled: false }), glow('#ffd84a'), 0, 3.85, -0.04);
  for (const [x, z, c, tape, s] of [[1.2, 0.9, RED, '#ffd84a', 0.65], [1.75, 0.2, '#2b59c3', WHITE, 0.5], [0.3, 1.55, '#7a4fd6', '#ffd84a', 0.45]] as const) { add(tree, box(s, s, s), c, x, s / 2, z); add(tree, box(s + 0.02, s + 0.02, 0.1), tape, x, s / 2, z); add(tree, box(0.1, s + 0.02, s + 0.02), tape, x, s / 2, z); }
  for (let i = 0; i <= 44; i++) { const m = glow(['#ffd84a', '#ff5a48', '#5fe0a0', '#ff9a55'][i % 4]!); add(festive, ball(0.09), m, -8.6 + i * 0.39, 4.75 - 0.32 * Math.abs(Math.sin((i * Math.PI) / 11)), -6.75, false); lights.push(m); }
  add(house, box(1.1, 2.3, 0.9), WHITE, 8.3, 1.15, -0.8); add(house, box(0.06, 0.6, 0.6), DARK, 7.73, 1.25, -0.8); add(house, ball(0.07), RED, 7.74, 1.85, -0.95); add(house, ball(0.07), '#2b59c3', 7.74, 1.85, -0.65); add(house, new THREE.PlaneGeometry(0.8, 0.2), label('Кофе', '#7a4a2b'), 7.74, 2.12, -0.8, false).rotation.y = -Math.PI / 2; solid.push([8.3, -0.8, 0.9]);
  add(house, tube(0.38, 0.28, 0.6), RED, -8.1, 0.3, -5.9);
  for (let i = 0; i < 6; i++) { const leaf = add(house, ball(0.5), '#23854f', -8.1 + Math.cos(i) * 0.25, 1.15 + (i % 3) * 0.2, -5.9 + Math.sin(i) * 0.2); leaf.scale.set(0.28, 1.3, 0.14); leaf.rotation.set(Math.sin(i) * 0.5, i, Math.cos(i) * 0.5); }
  // Кот
  const cat = place(house, 3.3, 2.4); cat.rotation.y = -0.6;
  add(cat, ball(0.32), FUR, 0, 0.3, 0).scale.set(0.85, 0.9, 1.35); add(cat, ball(0.24), FUR, 0, 0.62, 0.36);
  for (const x of [-0.13, 0.13]) { add(cat, cone(0.08, 0.18), FUR, x, 0.86, 0.36); add(cat, ball(0.035), DARK, x * 0.65, 0.66, 0.58); }
  const tail = add(cat, tube(0.05, 0.05, 0.6), FUR, 0, 0.55, -0.45); tail.rotation.x = -0.5;

  // Люди и агенты
  interface Body { g: Obj; legs: Obj[]; knees: Obj[]; arms: Obj[] }
  function body(shirt: string, skin: string): Body {
    const g = place(house, 0, 0), legs: Obj[] = [], knees: Obj[] = [], arms: Obj[] = [];
    for (const x of [-0.17, 0.17]) {
      const leg = place(g, x, 0); leg.position.y = 0.55; add(leg, tube(0.13, 0.12, 0.32), '#27305c', 0, -0.13, 0); legs.push(leg);
      const knee = place(leg, 0, 0); knee.position.y = -0.27; add(knee, tube(0.12, 0.11, 0.26), '#27305c', 0, -0.1, 0); add(knee, box(0.22, 0.12, 0.36), DARK, 0, -0.22, 0.06); knees.push(knee);
      const arm = place(g, x * 2.45, 0); arm.position.y = 1.2; add(arm, tube(0.09, 0.09, 0.5), shirt, 0, -0.22, 0); add(arm, ball(0.11), skin, 0, -0.5, 0); arms.push(arm);
      add(g, ball(0.05), DARK, x * 0.88, 1.72, 0.4);
    }
    add(g, tube(0.27, 0.37, 0.8), shirt, 0, 0.92, 0); add(g, ball(0.42), skin, 0, 1.68, 0);
    add(g, ring(0.1, 0.018, Math.PI), DARK, 0, 1.58, 0.4).rotation.z = Math.PI;
    return { g, legs, knees, arms };
  }
  /** 1: сидит на стуле, 0: стоит. */
  const sit = (b: Body, how: number) => { for (const l of b.legs) l.rotation.x = (-Math.PI / 2) * how; for (const k of b.knees) k.rotation.x = (Math.PI / 2) * how; b.g.position.y = -0.1 * how; };
  /** Экран: рисуем на холсте, а перерисовываем, только когда есть что менять. */
  function screen(to: Obj, w: number, h: number) {
    const tall = Math.round((640 * h) / w), c = el('canvas', { width: 1280, height: tall * 2 }), map = new THREE.CanvasTexture(c);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map })); to.add(face);
    map.anisotropy = 8;
    return { face, draw: (paint: (g: CanvasRenderingContext2D, w: number, h: number) => void) => { const g = c.getContext('2d')!; g.setTransform(2, 0, 0, 2, 0, 0); paint(g, 640, tall); map.needsUpdate = true; } };
  }
  const pc = screen(study, 1.5, 0.88); pc.face.position.set(DESK.x, 1.76, DESK.z - 0.285);
  const FONT = '"Rubik Variable",sans-serif';
  function lines(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, step: number, max: number) {
    let line = '', row = 0;
    for (const word of text.replace(/\s+/g, ' ').trim().slice(0, 400).replace(/\S{22}(?=\S)/g, '$& ').split(' ')) {
      if (line && g.measureText(`${line} ${word}`).width > width) { if (row === max - 1) { g.fillText(`${line}…`, x, y + row * step, width); return; } g.fillText(line, x, y + row++ * step, width); line = word; } else line = line ? `${line} ${word}` : word;
    }
    if (line) g.fillText(line, x, y + row * step, width);
  }
  const WORD: Record<State, [string, string]> = { free: ['Свободен', '#23854f'], work: ['Работаю', '#2b59c3'], ask: ['Есть вопрос', RED] };
  const cap = (g: Obj, color: string) => { add(g, new THREE.SphereGeometry(0.45, 28, 16, 0, 7, 0, 1.5), color, 0, 1.71, -0.04).rotation.x = -0.35; };
  const hats: Obj[] = [];
  const team = visit.team(), agents = team.map((guest, i) => {
    const { look } = guest;
    const x = SEATS[team.length]![i]!, at = x - 0.55, b = body(look.color, look.skin), g = b.g;
    cap(g, look.hair); g.position.set(at, 0, -4.7);
    if (look.id === 'claude') for (const k of [-0.15, 0.15]) add(g, ring(0.115, 0.02), DARK, k, 1.72, 0.42);
    if (look.id === 'codex') for (const k of [-0.44, 0.44]) add(g, tube(0.14, 0.14, 0.12), RED, k, 1.68, 0).rotation.z = Math.PI / 2;
    if (look.id === 'gemini') add(g, tube(0.3, 0.32, 0.16), '#ffd84a', 0, 1.27, 0);
    const hat = place(g, 0, 0); add(hat, tube(0.44, 0.46, 0.14), WHITE, 0, 1.95, 0); add(hat, cone(0.41, 0.75), RED, 0.05, 2.35, 0).rotation.z = -0.14; add(hat, ball(0.12), WHITE, 0.11, 2.74, 0); hats.push(hat);
    add(house, box(2.7, 0.12, 1.15), WHITE, x, 1, -3.6); add(house, box(2.4, 0.94, 0.9), look.color, x, 0.47, -3.6); add(house, new THREE.PlaneGeometry(2, 0.5), label(look.name, look.color), x, 0.5, -3.14, false);
    // Экраны повёрнуты к агенту: чтобы их увидеть, надо зайти ему за спину
    const lid = add(house, box(0.95, 0.5, 0.04), '#dfe5fa', at, 1.3, -3.42); lid.rotation.x = 0.18; add(lid, tube(0.07, 0.07, 0.02), look.color, 0, 0, 0.02).rotation.x = Math.PI / 2; add(house, box(0.95, 0.04, 0.5), '#dfe5fa', at, 1.08, -3.7);
    const own = screen(lid, 0.87, 0.42); own.face.position.z = -0.025; own.face.rotation.y = Math.PI;
    const stand = place(house, x + 0.68, -3.45); stand.rotation.y = Math.PI + 0.3; add(stand, tube(0.09, 0.09, 0.02), look.color === DARK ? '#2b59c3' : look.color, 0, 1.58, -0.035).rotation.x = Math.PI / 2; add(stand, box(0.4, 0.04, 0.28), DARK, 0, 1.08, 0); add(stand, box(0.08, 0.2, 0.06), DARK, 0, 1.18, -0.03); add(stand, box(1.16, 0.74, 0.06), DARK, 0, 1.58, 0);
    const board = screen(stand, 1.08, 0.66); board.face.position.set(0, 1.58, 0.035);
    // Стул
    add(house, tube(0.34, 0.34, 0.09), '#3d467f', at, 0.36, -4.7); add(house, tube(0.05, 0.05, 0.3), DARK, at, 0.17, -4.7); add(house, tube(0.32, 0.36, 0.06), DARK, at, 0.03, -4.7); add(house, box(0.62, 0.6, 0.08), '#3d467f', at, 0.85, -5.14); add(house, box(0.08, 0.4, 0.06), DARK, at, 0.5, -5.1);
    const alarm = place(g, 0, 0); add(alarm, box(0.16, 0.45, 0.16), glow('#ff4a38'), 0, 3.35, 0, false); add(alarm, ball(0.11), glow('#ff4a38'), 0, 2.98, 0, false);
    solid.push([x, -3.9, 1.55]);
    const cupful = new THREE.Group(); b.arms[1].add(cupful); cupful.position.set(0, -0.62, 0.1); add(cupful, tube(0.11, 0.09, 0.22), WHITE, 0, 0.11, 0); add(cupful, tube(0.095, 0.095, 0.01), '#6b3b1c', 0, 0.218, 0, false); cupful.visible = false;
    const sheet = add(b.arms[1], box(0.34, 0.44, 0.02), WHITE, 0, -0.62, 0.12); sheet.visible = false;
    return { id: look.id as AgentId, name: look.name, color: look.color, x, seat: at, b, alarm, own, board, sheet, guest, drawn: '', log: [] as string[], seen: guest.result?.n ?? 0,
      /** Отдых: занятие, сколько ещё сидеть до него, когда следующий бросок. */
      cupful, rest: null as Rest | null, idle: 4 + Math.random() * 9 + i * 2, pitch: 0, hurry: false,
      /** sit: за столом; go: несёт ответ; wait: стоит рядом и ждёт, пока возьмут; back: возвращается; stroll: отдыхает. */
      mode: 'sit' as 'sit' | 'go' | 'wait' | 'back' | 'stroll', path: [] as [number, number][], since: 0, met: [0, 0] as Spot };
  });
  type Agent = (typeof agents)[number];
  const me = body(SHIRTS[visit.me.shirt][1], '#e9b48c'), mine = HAIR_COLORS[visit.me.hairColor][1];
  scene.add(me.g); me.g.position.set(START.x, 0, START.z); me.g.rotation.y = Math.PI;
  if (visit.me.hair !== 'none') cap(me.g, mine);
  if (visit.me.hair === 'bun') add(me.g, ball(0.2), mine, 0, 2.2, -0.12);
  if (visit.me.hair === 'long') add(me.g, tube(0.4, 0.44, 0.75), mine, 0, 1.4, -0.12).scale.z = 0.6;
  if (visit.me.hair === 'curly') for (let i = 0; i < 9; i++) add(me.g, ball(0.17), mine, Math.sin(i * 0.7) * 0.36, 1.9 + (i % 3) * 0.12, -0.12 - Math.abs(Math.cos(i * 0.7)) * 0.24);

  // Утро, день, вечер, ночь и праздники: как в обычном офисе
  let dressed = '';
  function dress() {
    const now = `${root.dataset.phase}${root.dataset.festive}`;
    if (now === dressed) return;
    dressed = now;
    const css = getComputedStyle(root), of = (name: string) => css.getPropertyValue(name).trim(), dark = root.dataset.theme === 'dark', holiday = root.dataset.festive === 'true';
    // light-dark() в переменной браузер не раскрывает, поэтому цвет читаем с настоящего элемента.
    const read = (name: string) => { host.style.color = `var(${name})`; const c = getComputedStyle(host).color; host.style.color = ''; return c; };
    paint.wall.color.set(read('--wall')); paint.floor.color.set(read('--floor')); paint.line.color.set(read('--floor2')); paint.hills.color.set(of('--hills')); paint.ground.color.set(holiday ? (dark ? '#cdd6f7' : '#f4f7ff') : '#5f9a58');
    scene.background = new THREE.Color(read('--sky'));
    sky.groundColor.set(dark ? '#a9b0ee' : '#d8b46a'); sky.intensity = Math.PI * (dark ? 0.95 : 0.8); sun.intensity = Math.PI * (dark ? 0.22 : 0.5);
    stars.visible = root.dataset.phase === 'night'; festive.visible = frost.visible = flakes[1].visible = holiday; roof.color.set(holiday ? (dark ? '#cdd6f7' : WHITE) : '#a8492f');
    for (const h of hats) h.visible = holiday;
  }

  // Управление
  const pressed = new Set<string>(), ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let yaw = 0, pitch = 0.3, goal: { x: number; z: number } | null = null, drag: { x: number; y: number; moved: number } | null = null;
  let up = 0, wave = 0, hello: Agent | null = null, purr = 0, step = 0, near: Agent | 'cat' | 'pc' | 'machine' | null = null, quiet = 0;
  /** Смотрим вблизи: в экран агента из-за его спины или в свой компьютер. close: насколько камера уже подлетела. */
  let view: Agent | 'pc' | null = null, seen: Agent | 'pc' = 'pc', close = 0;
  const toDesk = (a: Agent) => Math.hypot(a.x - me.g.position.x, -3.6 - me.g.position.z) / 2.7, toBody = (a: Agent) => Math.hypot(a.b.g.position.x - me.g.position.x, a.b.g.position.z - me.g.position.z) / 2.2;
  const behind = (a: Agent) => me.g.position.z < -4.6 && zone(me.g.position) === 'team' && (a.mode === 'sit' || a.mode === 'back' || (a.mode === 'stroll' && toDesk(a) < toBody(a)));
  const speak = (text: string) => { said.textContent = text; said.hidden = false; quiet = 6; };
  function act() {
    canvas.focus();
    if (near && typeof near !== 'string' && !behind(near)) { view = null; openPanel(near); }
    else if (view) { if (view === 'pc') visit.left(); else view = null; }
    else if (near === 'cat') { purr = 1.2; speak('Мур-р-р!'); }
    else if (near === 'machine') { if (held) { full = 4; speak('Свежий кофе готов!'); } else speak('Сначала возьми свою кружку.'); }
    else if (near) { view = seen = near; pressed.clear(); goal = null; if (near !== 'pc' && near.mode === 'sit') speak(`${near.name}: Ой, ты подглядываешь?`); }
  }

  // Разговор у стола
  let open: { a: Agent; refresh(): void } | null = null;
  function openPanel(a: Agent) {
    pressed.clear(); goal = null; hello = a; wave = 1.2; said.hidden = true;
    const top = el('div', { className: 'top' }), problem = el('p', { className: 'bad' }), keep = el('input', { type: 'checkbox' }), keepRow = el('label', { className: 'keep' }, keep, 'Продолжить этот разговор');
    const text = el('textarea', { rows: 3, maxLength: 100000, placeholder: 'Напиши задание' });
    text.setAttribute('aria-label', `Задание для ${a.name}`); problem.setAttribute('role', 'alert');
    const send = () => {
      if (!text.value.trim()) { problem.textContent = 'Сначала напиши задание.'; text.focus(); return; }
      const busy = a.guest.state !== 'free', refused = visit.give(a.id, text.value.trim(), !keepRow.hidden && keep.checked);
      if (refused) { problem.textContent = refused; return; }
      closePanel(); hello = a; wave = 1.6; speak(`${a.name}: ${busy ? 'Закончу текущее и возьмусь.' : 'Понял, беру!'}`);
    };
    text.onkeydown = (e) => { if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing) return; e.preventDefault(); if (!e.repeat) send(); };
    text.oninput = () => { problem.textContent = ''; };
    let key = '';
    const refresh = () => {
      const g = a.guest; a.seen = g.result?.n ?? a.seen;
      const next = [g.state, g.task, g.latest, g.trouble, g.result?.n].join('\n');
      if (next === key) return;
      key = next;
      const parts: Node[] = [el('p', { className: 'now', textContent: g.trouble || (g.state === 'free' ? 'Свободен' : g.latest) })];
      if (g.ask) {
        const { title, text: what, decide } = g.ask;
        const answer = (yes: boolean) => { decide(yes); text.focus(); };
        parts.push(el('div', { className: 'perm' }, el('p', { textContent: title }), el('pre', { textContent: what, tabIndex: 0 }), el('div', {}, button('Разрешить', () => answer(true)), button('Нет', () => answer(false)))));
      }
      if (g.state !== 'free') parts.push(el('p', { className: 'q', textContent: g.task }), button('Стоп', () => visit.stop(a.id)));
      else if (g.result) parts.push(el('p', { className: 'q', textContent: g.result.task }), ...g.result.show());
      top.replaceChildren(...parts);
      keepRow.hidden = g.state !== 'free' || !g.result?.canTalk; keep.checked = true;
    };
    panel.replaceChildren(el('div', { className: 'title' }, el('h2', { textContent: a.name }), button('Закрыть', () => closePanel())), top, text, keepRow, problem,
      el('div', { className: 'foot' }, el('small', { textContent: `Папка «${visit.folder() || 'не выбрана'}», только чтение. Правки в файлах разрешаются в обычном виде.` }), button('Отправить', send, 'main')));
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', `Разговор с ${a.name}`);
    open = { a, refresh }; refresh(); panel.hidden = false; panel.scrollTop = 0; text.focus({ preventScroll: true });
  }
  function closePanel() {
    if (!open) return;
    const { a } = open; open = null; panel.hidden = true; panel.replaceChildren();
    if (a.mode === 'wait' || a.mode === 'go') goBack(a);
    canvas.focus();
  }

  // Агент несёт ответ и возвращается: в обход своего стола
  const CORNER: Spot = [11, -8.6];
  const aside = (a: Agent): [number, number][] => [[a.x + 1.95, -4.7], [a.x + 1.95, -2.1]];
  const goBack = (a: Agent) => { const now = zone(a.b.g.position); a.path = [...(now === 'out' && a.b.g.position.z < -6 ? [CORNER] : []), ...(now === 'team' ? [] : hop(now, 'team')), ...(now !== 'team' || a.b.g.position.z > -2.4 ? aside(a).reverse() : [aside(a)[0]!]), [a.seat, -4.7]]; a.mode = 'back'; a.since = 0; a.sheet.visible = a.cupful.visible = false; a.rest = null; a.hurry = a.guest.state !== 'free'; a.idle = 8 + Math.random() * 14; };
  /** Свободный агент находит себе занятие. */
  function leisure(a: Agent) {
    const p = a.b.g.position, seated = a.mode === 'sit', wish = root.dataset.rest;
    const free = RESTS.filter((r) => (!wish || r.id === wish) && (frost.visible || (r.id !== 'tree' && r.id !== 'snow')) && (seated || r.id !== 'window') && r !== a.rest && !agents.some((o) => o !== a && o.rest?.id === r.id && (r.id === 'window' || o.rest === r)));
    const pick = free[Math.floor(Math.random() * free.length)];
    if (!pick) { if (seated) a.idle = 5; else goBack(a); return; }
    const side = Math.min(6.9, a.x + 1.95), spot: Spot = pick.id === 'window' ? [side, -6.1] : pick.spot;
    a.rest = pick.id === 'window' ? { ...pick, spot, face: [side, -20] } : pick;
    a.path = [...(seated ? (pick.id === 'window' ? [aside(a)[0]!] : aside(a)) : []), ...(pick.id === 'snow' ? [...hop(zone(p), 'out'), CORNER] : []), spot];
    a.mode = 'stroll'; a.since = 0; a.pitch = 1; a.cupful.visible = false; a.hurry = false;
  }
  /** Отдыхает, пока не позовут. */
  function relax(a: Agent, dt: number, now: number) {
    const rest = a.rest!, p = a.b.g.position, talking = open?.a === a;
    if (a.guest.state !== 'free' || (a.guest.result?.n ?? 0) > a.seen) { if (a.guest.state !== 'free') speak(`${a.name}: Бегу работать!`); goBack(a); return; }
    if (a.path.length) { if (a.since > 30) goBack(a); else if (talking) a.since -= dt; if (a.path.length === 1 && Math.hypot(a.path[0]![0] - p.x, a.path[0]![1] - p.z) < 0.15) { a.path = []; a.since = 0; if (!quiet && toBody(a) < 2) speak(`${a.name}: ${rest.line}`); } return; }
    if (talking) { a.since -= dt; return; }
    if (rest.id === 'coffee') a.cupful.visible = a.since > 1.5;
    if (rest.id === 'cat' && !purr) purr = 1.2;
    if (rest.id === 'dance') { p.y = Math.abs(Math.sin(now / 170)) * 0.22; a.b.g.rotation.y += dt * 2.5; }
    if (rest.id === 'snow') {
      if (!frost.visible) { goBack(a); return; }
      if ((a.pitch -= dt) <= 0) {
        a.pitch = 1.8 + Math.random() * 1.6;
        const m = me.g.position, at = zone(m) === 'out' && Math.hypot(m.x - p.x, m.z - p.z) < 11 && Math.random() < 0.6, to: [number, number, number] = at ? [m.x, 1.2, m.z] : [0, 2.1, -10];
        const dx = to[0] - p.x, dz = to[2] - p.z, d = Math.hypot(dx, dz) || 1; a.b.g.rotation.y = Math.atan2(dx, dz);
        lob(p.x + (dx / d) * 0.6, 1.8, p.z + (dz / d) * 0.6, to, a, 9);
      }
    }
    if (a.since > rest.time) { if (zone(p) === 'team' && p.z > -2.4 && Math.random() < 0.5) leisure(a); else goBack(a); }
  }
  function errand(a: Agent, dt: number, now: number) {
    const g = a.guest, p = a.b.g.position, n = g.result?.n ?? 0;
    if (a.mode === 'sit' && n > a.seen && open?.a !== a) { a.seen = n; if (g.result!.good) { a.mode = 'go'; a.path = aside(a); a.since = 0; a.sheet.visible = true; speak(`${a.name}: Готово, несу ответ!`); } else speak(`${a.name}: Не получилось. Подойди, расскажу.`); }
    if (a.mode === 'sit' && g.state === 'free' && !still.matches && root.dataset.rest !== 'off' && open?.a !== a && view !== a && (a.idle -= root.dataset.rest ? dt * 4 : dt) <= 0) leisure(a);
    if (a.mode === 'sit') { a.b.g.rotation.x = 0; sit(a.b, 1); if (!still.matches) p.y += Math.sin(now / 500 + a.x) * 0.012; a.b.g.rotation.y = 0; return; }
    a.since += dt; p.y = 0; a.b.g.rotation.x = 0;
    if (a.mode === 'stroll') relax(a, dt, now);
    const doing = a.mode === 'stroll' && !a.path.length, chat = a.mode === 'stroll' && open?.a === a;
    if (a.mode === 'go' && !a.path.length && (Math.hypot(me.g.position.x - p.x, me.g.position.z - p.z) < 1.5 || a.since > 20)) { a.mode = 'wait'; a.since = 0; a.met = [me.g.position.x, me.g.position.z]; }
    if (a.mode === 'wait' && open?.a !== a && Math.hypot(me.g.position.x - a.met[0], me.g.position.z - a.met[1]) > 2.5) { a.mode = 'go'; a.since = 0; } // человек ушёл: идём следом
    if (a.mode === 'go' && !a.path.length && zone(p) !== zone(me.g.position)) { a.path = [...hop(zone(p), zone(me.g.position))]; if (zone(me.g.position) === 'out' && me.g.position.z < -6) a.path.push(CORNER); }
    if (a.mode === 'wait' && open?.a !== a && (a.since > 40 || g.state !== 'free')) goBack(a);
    const to: Spot | undefined = chat ? undefined : a.path[0] ?? (a.mode === 'go' ? [me.g.position.x, me.g.position.z] : undefined);
    const look = to ?? (doing && !chat ? a.rest!.face : undefined) ?? [me.g.position.x, me.g.position.z], dx = look[0] - p.x, dz = look[1] - p.z, far = Math.hypot(dx, dz);
    let swing = 0;
    if (to) {
      if (still.matches && a.path.length) { p.x = to[0]; p.z = to[1]; a.path.shift(); }
      else if (far > 0.08) {
        const move = Math.min(far, (a.mode === 'stroll' ? 2.4 : a.hurry ? 5.4 : 3.4) * dt); p.x += (dx / far) * move; p.z += (dz / far) * move; swing = Math.sin(now / 90) * 0.6;
        if (!a.path.length || p.z > -2) bump(p);
      } else a.path.shift();
      if (a.mode === 'back' && (!a.path.length || a.since > 20)) { p.x = a.seat; p.z = -4.7; a.mode = 'sit'; a.path = []; return; } // заблудился: возвращаем на место
    }
    if (doing && !chat && (a.rest!.id === 'dance' || (a.rest!.id === 'snow' && a.pitch > 1))) { /* поворачивается сам */ } else if (far > 0.1) { const turn = Math.atan2(dx, dz) - a.b.g.rotation.y; a.b.g.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 10); }
    a.b.legs.forEach((l, i) => { l.rotation.x = i ? swing : -swing; }); for (const k of a.b.knees) k.rotation.x = 0;
  }
  /** Экраны: на мониторе настоящее состояние агента, на ноутбуке строки бегут, пока он работает. */
  function screens(a: Agent, now: number) {
    const g = a.guest, beat = g.state === 'work' && !still.matches ? Math.floor(now / 220) : 0, key = [g.state, g.task, g.latest, g.trouble, g.result?.n, beat].join('\n');
    if (key === a.drawn) return;
    a.drawn = key;
    const [word, tint] = g.trouble ? ['Не готов', '#8a5a00'] : WORD[g.state];
    if (g.state === 'free') a.log = []; else if (g.latest && a.log.at(-1) !== g.latest) a.log = [...a.log, g.latest].slice(-4);
    a.board.draw((c, w, h) => {
      c.fillStyle = WHITE; c.fillRect(0, 0, w, h); c.fillStyle = tint; c.fillRect(0, 0, w, 70);
      c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = WHITE; c.font = `700 40px ${FONT}`; c.fillText(word, 22, 37, w - 44);
      c.fillStyle = DARK; c.font = `600 27px ${FONT}`; lines(c, g.trouble || (g.state !== 'free' ? g.task : g.result?.task ?? 'Заданий пока не было'), 22, 100, w - 44, 32, 2);
      c.font = `400 24px ${FONT}`;
      if (g.state === 'free') { if (g.result) lines(c, g.result.text, 22, 176, w - 44, 31, 6); }
      else a.log.forEach((line, i) => { c.globalAlpha = i === a.log.length - 1 ? 1 : 0.55; lines(c, line, 22, 180 + i * 36, w - 44, 36, 1); c.globalAlpha = 1; });
      if (g.state === 'work') { c.fillStyle = '#dfe5fa'; c.fillRect(22, h - 34, w - 44, 14); c.fillStyle = tint; const run = (beat * 34) % (w - 44 + 150) - 150, from = Math.max(0, run); c.fillRect(22 + from, h - 34, Math.min(w - 44, run + 150) - from, 14); }
    });
    a.own.draw((c, w, h) => {
      c.fillStyle = '#10142f'; c.fillRect(0, 0, w, h);
      if (g.state === 'free') { c.fillStyle = a.color === DARK ? '#2b59c3' : a.color; c.fillRect(0, 0, w, h); c.fillStyle = WHITE; c.font = `700 84px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(a.name, w / 2, h / 2, w - 60); return; }
      for (let i = 0; i < 9; i++) { const n = i + beat, indent = [0, 40, 80, 80, 40][n % 5]!; let x = 28 + indent; for (let k = 0; k < 3; k++) { const wide = 50 + ((n * 37 + k * 61) % 120); c.fillStyle = ['#7fe0a4', '#a9c1ff', '#ffd84a', '#ff9c90'][(n + k) % 4]!; c.fillRect(x, 18 + i * 32, wide, 15); x += wide + 16; } }
    });
  }
  /** Твой компьютер: кто чем занят. */
  let listed = '';
  function overview() {
    const key = agents.map(({ guest: g, rest }) => [rest?.id, g.state, g.task, g.latest, g.trouble, g.result?.n].join('\n')).join('\n\n');
    if (key === listed) return;
    listed = key || ' ';
    pc.draw((c, w, h) => {
      c.fillStyle = '#eef1ff'; c.fillRect(0, 0, w, h); c.fillStyle = '#2b59c3'; c.fillRect(0, 0, w, 54); c.textBaseline = 'middle'; c.textAlign = 'left';
      c.fillStyle = WHITE; c.font = `700 28px ${FONT}`; c.fillText('Кто чем занят', 20, 29);
      c.fillStyle = DARK; c.font = `500 26px ${FONT}`; if (!agents.length) c.fillText('В офисе пока никого', 20, 100);
      agents.forEach(({ guest: g, name, color, rest }, i) => {
        const y = 66 + i * 102, [word, tint] = g.trouble ? ['Не готов', '#8a5a00'] : WORD[g.state];
        c.fillStyle = WHITE; c.fillRect(14, y, w - 28, 92); c.fillStyle = color; c.fillRect(14, y, 10, 92);
        c.fillStyle = DARK; c.font = `700 28px ${FONT}`; c.fillText(name, 40, y + 27); c.fillStyle = tint; c.fillRect(w - 214, y + 8, 188, 36); c.fillStyle = WHITE; c.font = `600 23px ${FONT}`; c.textAlign = 'center'; c.fillText(word, w - 120, y + 27); c.textAlign = 'left';
        c.fillStyle = DARK; c.font = `400 23px ${FONT}`; lines(c, g.trouble || (g.state === 'free' ? (rest ? `Отдыхает: ${rest.what.toLowerCase()}` : g.result ? `Последнее: ${g.result.task}` : 'Ждёт задания') : `${g.latest}: ${g.task}`), 40, y + 67, w - 80, 26, 1);
      });
    });
  }

  // Кофе: кружка либо в руке, либо стоит на каком-нибудь столе
  const mug = new THREE.Group(), steam: Obj[] = []; let held = false, full = 4, gulp = 0;
  add(mug, tube(0.12, 0.1, 0.24), WHITE, 0, 0.12, 0); add(mug, ring(0.075, 0.02), WHITE, 0.14, 0.12, 0);
  const drop = add(mug, tube(0.105, 0.105, 0.01), '#6b3b1c', 0, 0.238, 0, false);
  for (let i = 0; i < 3; i++) { const m = new THREE.MeshBasicMaterial({ color: WHITE, transparent: true, opacity: 0.4, depthWrite: false }); steam.push(add(mug, ball(0.045), m, 0, 0.3, 0, false)); }
  const put = (x: number, z: number) => { held = false; house.add(mug); mug.position.set(x, 1.06, z); mug.rotation.set(0, 0, 0); };
  put(DESK.x + 1.15, DESK.z + 0.1);
  /** Место для кружки на ближайшем столе. */
  function shelf(): { x: number; z: number; a?: Agent } | null {
    const p = me.g.position;
    if (Math.hypot(DESK.x - p.x, DESK.z - p.z) < 2.7) return { x: DESK.x + 1.15, z: DESK.z + 0.1 };
    const a = agents.find((o) => Math.hypot(o.x - p.x, -3.6 - p.z) < 2.7);
    return a ? { x: a.x + (p.z > -3.6 ? 0.1 : 1.15), z: p.z > -3.6 ? -3.18 : -3.95, a } : null;
  }
  const reach = () => !held && Math.hypot(mug.position.x - me.g.position.x, mug.position.z - me.g.position.z) < 2.7;
  function cup() {
    if (view || open) return;
    if (held) {
      const spot = shelf();
      if (!spot) speak('Кружку можно поставить на любой стол.'); else { put(spot.x, spot.z); if (spot.a) speak(`${spot.a.name}: Ого, кофе!`); }
    } else if (reach()) { held = true; me.arms[1].add(mug); mug.position.set(0, -0.62, 0.1); }
    canvas.focus();
  }
  function drink() {
    if (!held || gulp || view || open) return;
    if (full) { full--; gulp = 1; speak(full ? 'Вкусно!' : 'Кофе закончился. Автомат стоит у агентов, справа.'); } else speak('Кружка пустая. Автомат стоит у агентов, справа.');
    canvas.focus();
  }

  // Снежки. Летом вместо них мячик
  interface Shot { o: Obj; vx: number; vy: number; vz: number; by: 'me' | 'foe' | Agent }
  const shots: Shot[] = [], prints: { o: Obj; age: number }[] = [], score = { me: 0, foe: 0 }, GRAVITY = 9.8;
  let swing = 0, revenge = 0, jump = 0, greeted = false;
  const spawn = (x: number, y: number, z: number, vx: number, vy: number, vz: number, by: Shot['by']) => { shots.push({ o: add(scene, ball(frost.visible ? 0.13 : 0.18), frost.visible ? WHITE : '#ffb02e', x, y, z), vx, vy, vz, by }); };
  /** Бросок по дуге точно в точку. */
  const lob = (x: number, y: number, z: number, to: [number, number, number], by: Shot['by'], speed: number) => { const dx = to[0] - x, dz = to[2] - z, t = Math.max(0.15, Math.hypot(dx, dz) / speed); spawn(x, y, z, dx / t, (to[1] - y) / t + (GRAVITY * t) / 2, dz / t, by); };
  function fling() {
    canvas.focus();
    const p = me.g.position;
    if (zone(p) !== 'out' || swing || open) return;
    swing = 0.35;
    const turn = me.g.rotation.y, fx = Math.sin(turn), fz = Math.cos(turn);
    // Немного помогаем прицелиться: берём цель, что стоит почти прямо по курсу
    const aims: [number, number, number][] = [...(frost.visible ? [[0, 2.1, -10] as [number, number, number]] : []), ...agents.filter((a) => zone(a.b.g.position) === 'out').map((a) => [a.b.g.position.x, 1.2, a.b.g.position.z] as [number, number, number]), ...marks.filter((m) => !m.down).map((m) => [m.x, 1.6, m.z] as [number, number, number])];
    const best = aims.map((to) => { const dx = to[0] - p.x, dz = to[2] - p.z, d = Math.hypot(dx, dz) || 1; return { to, d, straight: (dx * fx + dz * fz) / d }; }).filter((a) => a.straight > 0.87 && a.d < 15).sort((a, b) => b.straight - b.d * 0.02 - a.straight + a.d * 0.02)[0];
    if (best) lob(p.x + fx * 0.4, p.y + 1.7, p.z + fz * 0.4, best.to, 'me', 12); else spawn(p.x + fx * 0.4, p.y + 1.7, p.z + fz * 0.4, fx * 11, 3.2, fz * 11, 'me');
  }
  const print = (x: number, y: number, z: number, flat: 'x' | 'y' | 'z') => {
    if (!frost.visible) return;
    const o = add(flat === 'y' ? scene : house, ball(0.2), WHITE, x, y, z, false); o.scale[flat] = 0.2; prints.push({ o, age: 0 });
    if (prints.length > 30) clear(prints.shift()!.o);
  };
  const clear = (o: Obj) => { o.removeFromParent(); o.geometry.dispose(); };
  const total = () => `Ты ${score.me} : ${score.foe} Снеговик`;
  function snowballs(dt: number) {
    const p = me.g.position;
    swing = Math.max(0, swing - dt); jump = Math.max(0, jump - dt);
    for (const m of marks) { m.down = Math.max(0, m.down - dt); const lie = m.down > 0.4 ? Math.min(1, (4 - m.down) * 5) : m.down / 0.4; m.g.rotation.x = -1.45 * lie; }
    topper.position.y = Math.sin((jump / 0.6) * Math.PI) * 0.5;
    const out = zone(p) === 'out';
    if (out && !greeted) { greeted = true; speak(frost.visible ? 'Кидай снежки: R. Снеговик за углом слева, он даст сдачи!' : 'Кидай мячик: R. Мишени впереди.'); }
    const turn = out && frost.visible ? Math.atan2(p.x, p.z + 10) - snowman.rotation.y : -snowman.rotation.y; snowman.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 4);
    if (revenge && !(revenge = Math.max(0, revenge - dt)) && out) { const d = Math.hypot(p.x, p.z + 10) || 1; lob((p.x / d) * 0.9, 2.3, -10 + ((p.z + 10) / d) * 0.9, [p.x, 1.2, p.z], 'foe', 8); }
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i]!, o = s.o.position; let done = false;
      for (let k = 0; k < 3 && !done; k++) { // мелкими шагами, чтобы не пролетал насквозь
        const t = dt / 3, wasIn = zone(o) !== 'out'; o.x += s.vx * t; o.z += s.vz * t; s.vy -= GRAVITY * t; o.y += s.vy * t;
        const pal = s.by === 'me' ? agents.find((a) => zone(a.b.g.position) === 'out' && Math.hypot(o.x - a.b.g.position.x, o.z - a.b.g.position.z) < 0.6 && o.y < 2.3) : undefined, mark = s.by !== 'me' ? undefined : marks.find((m) => !m.down && Math.hypot(o.x - m.x, o.y - 1.6, o.z - m.z) < 0.72);
        if (s.by !== 'me' && Math.hypot(o.x - p.x, o.z - p.z) < 0.55 && o.y < p.y + 2.2 && o.y > p.y) { done = true; if (s.by === 'foe') { score.foe++; speak(`Снеговик попал! ${total()}`); } else speak(`${s.by.name}: Попал! Кидай в ответ!`); }
        else if (pal) { done = true; pal.pitch = Math.min(pal.pitch, 0.7); speak(`${pal.name}: Ай! Ну держись!`); }
        else if (mark) { done = true; mark.down = 4; score.me++; speak(frost.visible ? `В мишень! ${total()}` : `В мишень! Попаданий: ${score.me}`); }
        else if (s.by !== 'foe' && frost.visible && (Math.hypot(o.x, o.y - 0.85, o.z + 10) < 1.1 || Math.hypot(o.x, o.y - 2.05, o.z + 10) < 0.85 || Math.hypot(o.x, o.y - 2.95, o.z + 10) < 0.65)) { done = true; jump = 0.6; if (s.by === 'me') { score.me++; revenge = 0.9; speak(`Снеговик: Ой! ${total()}`); } }
        else if (!wasIn && o.y < 5 && zone(o) !== 'out') {
          done = true;
          const north = s.vz > 0 && o.z < -6.5; print(o.x, o.y, o.z + (north ? -0.25 : 0), north ? 'z' : 'x');
          const who = north && o.y > 1.2 && o.y < 4 ? [...agents].sort((a, b) => Math.abs(a.seat - o.x) - Math.abs(b.seat - o.x)).find((a) => Math.abs(a.seat - o.x) < 2.4) : undefined;
          if (who) { hello = who; wave = 1.4; speak(who.guest.state === 'work' ? `${who.name}: Эй, я работаю!` : `${who.name}: Эй, кто там кидается?`); }
        } else if (o.y < 0.02) { done = true; print(o.x, 0.02, o.z, 'y'); }
      }
      if (done) { clear(s.o); shots.splice(i, 1); }
    }
    for (let i = prints.length - 1; i >= 0; i--) if ((prints[i]!.age += dt) > 12) clear(prints.splice(i, 1)[0]!.o);
  }

  canvas.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (KEYS[e.code] && view) view = null;
    if (KEYS[e.code]) { pressed.add(KEYS[e.code]!); goal = null; } else if (e.code === 'Space') { if (!me.g.position.y && !view) up = 5; } else if (e.code === 'KeyE') { if (!e.repeat) act(); } else if (e.code === 'KeyQ') { if (!e.repeat) cup(); } else if (e.code === 'KeyF') { if (!e.repeat) drink(); } else if (e.code === 'KeyR') fling(); else return;
    e.preventDefault();
  };
  canvas.onkeyup = (e) => { if (KEYS[e.code]) pressed.delete(KEYS[e.code]!); };
  canvas.onblur = () => pressed.clear();
  canvas.onpointerdown = (e) => { canvas.focus(); canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, moved: 0 }; };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
    if (drag.moved > 5) { yaw -= dx * 0.007; pitch = Math.max(0.08, Math.min(0.8, pitch + dy * 0.005)); }
  };
  canvas.onpointerup = (e) => {
    if (drag && drag.moved <= 5 && view) view = null;
    else if (drag && drag.moved <= 5) {
      const r = canvas.getBoundingClientRect(), hit = new THREE.Vector3();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
      if (ray.ray.intersectPlane(ground, hit)) goal = { x: hit.x, z: hit.z };
    }
    drag = null;
  };
  canvas.onpointercancel = () => { drag = null; };
  const esc = (e: KeyboardEvent) => { if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return; if (open) closePanel(); else if (view) view = null; else visit.left(); };
  addEventListener('keydown', esc);
  const fit = () => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  const watch = new ResizeObserver(fit); watch.observe(host); fit();

  const eye = new THREE.Vector3(START.x, 1.6, START.z), from = new THREE.Vector3(), aim = new THREE.Vector3();
  /** Не пускает сквозь мебель и стены. */
  function bump(p: Obj) {
    for (const [x, z, r] of festive.visible ? [...solid, [-5.7, -0.5, 1.4] as const] : solid) { const a = p.x - x, b = p.z - z, l = Math.hypot(a, b) || 1; if (l < r + 0.35) { p.x = x + (a / l) * (r + 0.35); p.z = z + (b / l) * (r + 0.35); } }
    if (frost.visible) { const b = p.z + 10, l = Math.hypot(p.x, b) || 1; if (l < 1.3) { p.x *= 1.3 / l; p.z = -10 + (b / l) * 1.3; } }
    if (Math.abs(p.z - EXIT) < 0.9 && Math.abs(p.x - 9) < 0.7) { p.z = Math.max(EXIT - 0.6, Math.min(EXIT + 0.6, p.z)); return; } // в дверях на улицу
    if (zone(p) === 'out') {
      for (const [w, back, front] of [[9.4, -7.5, 7.4], [5.4, 7, 13.9]] as const) if (Math.abs(p.x) < w && p.z > back && p.z < front) {
        const side = w - Math.abs(p.x), north = p.z - back, south = front - p.z, least = Math.min(side, north, south);
        if (least === side) p.x = Math.sign(p.x) * w; else p.z = least === north ? back : front;
      }
      p.x = Math.max(YARD.left + 0.5, Math.min(YARD.right - 0.5, p.x)); p.z = Math.max(YARD.back + 0.5, Math.min(YARD.front - 0.5, p.z)); return;
    }
    if (Math.abs(p.z - GLASS) < 0.4) { if (Math.abs(p.x - DOOR) < 0.9) p.x = Math.max(DOOR - 0.6, Math.min(DOOR + 0.6, p.x)); else p.z = p.z > GLASS ? GLASS + 0.4 : GLASS - 0.4; }
    const wide = p.z > GLASS ? 4.5 : 8.4; p.x = Math.max(-wide, Math.min(wide, p.x)); p.z = Math.max(-6.3, Math.min(13, p.z));
  }
  function move(dt: number) {
    const p = me.g.position, side = Number(pressed.has('r')) - Number(pressed.has('l')), ahead = Number(pressed.has('b')) - Number(pressed.has('f'));
    let vx = side * Math.cos(yaw) + ahead * Math.sin(yaw), vz = ahead * Math.cos(yaw) - side * Math.sin(yaw);
    const mineZone = zone(p), there = goal ? zone(goal) : mineZone;
    if (goal && mineZone !== there) { const [near, past] = hop(mineZone, there), lined = near[0] === past[0] ? Math.abs(p.x - near[0]) < 0.3 : Math.abs(p.z - near[1]) < 0.3, to = lined ? past : near; vx = to[0] - p.x; vz = to[1] - p.z; } // в соседнюю часть через дверь
    else if (goal) { vx = goal.x - p.x; vz = goal.z - p.z; if (Math.hypot(vx, vz) < 0.12) { goal = null; vx = vz = 0; } }
    const far = Math.hypot(vx, vz), going = far > 0.01;
    if (going) {
      const ox = p.x, oz = p.z;
      p.x += (vx / far) * 4.2 * dt; p.z += (vz / far) * 4.2 * dt;
      bump(p);
      if (goal && dt && Math.hypot(p.x - ox, p.z - oz) < dt * 0.8) goal = null; // упёрлись
      const turn = Math.atan2(vx, vz) - me.g.rotation.y;
      me.g.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 12); step += dt * 11;
    }
    up -= 13 * dt; p.y = Math.max(0, p.y + up * dt); if (!p.y) up = 0;
    const pace = going ? Math.sin(step) * 0.7 : 0;
    me.legs.forEach((l, i) => { l.rotation.x = i ? pace : -pace; }); me.arms.forEach((a, i) => { a.rotation.x = swing && !i ? -2.9 + (0.35 - swing) * 6 : held && i ? -1.1 - Math.sin(gulp * Math.PI) * 1.1 : p.y ? -2.6 : i ? -pace : pace; });
    if (held) mug.rotation.x = 1.1 + Math.sin(gulp * Math.PI) * 0.5;
    gulp = Math.max(0, gulp - dt);
  }
  let last = performance.now(), frame = 0;
  function tick(now: number) {
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)), p = me.g.position; last = now;
    dress(); move(dt); snowballs(dt);
    canvas.dataset.x = p.x.toFixed(2); canvas.dataset.z = p.z.toFixed(2); canvas.dataset.team = agents.map((a) => `${a.id}:${a.mode}:${a.rest?.id ?? ''}:${a.path.length}`).join(); // для проверок
    for (const g of visit.team()) { const a = agents.find((x) => x.id === g.look.id); if (a) a.guest = g; }
    for (const a of agents) { errand(a, dt, now); screens(a, now); }
    overview();
    open?.refresh();
    const distance = (a: Agent) => (a.mode === 'sit' || a.mode === 'back' ? toDesk(a) : a.mode === 'stroll' ? Math.min(toDesk(a), toBody(a)) : toBody(a));
    const machine = Math.hypot(8.3 - p.x, -0.8 - p.z) < 1.9, brought = agents.some((a) => a.mode === 'wait' && distance(a) < 1);
    near = machine && !brought ? 'machine' : agents.filter((a) => distance(a) < 1).sort((a, b) => Number(b.mode === 'wait') - Number(a.mode === 'wait') || distance(a) - distance(b)).at(0) ?? (Math.hypot(DESK.x - p.x, DESK.z - p.z) < 2.7 ? 'pc' : Math.hypot(cat.position.x - p.x, cat.position.z - p.z) < 1.5 ? 'cat' : null);
    const who = near && typeof near !== 'string' ? near : null;
    const offer = open ? '' : who && !behind(who) ? `E: ${who.guest.state === 'ask' ? 'ответить на вопрос' : who.mode === 'go' || who.mode === 'wait' ? 'взять ответ' : who.guest.state === 'work' ? 'что делает' : 'дать задание'} · ${who.name}`
      : view ? (view === 'pc' ? 'E: открыть задания и ответы' : 'E: отойти') : who ? `E: подглядеть · ${who.name}` : near === 'cat' ? 'E: погладить кота' : near === 'pc' ? 'E: сесть за компьютер' : near === 'machine' ? 'E: налить кофе' : '';
    const grab = open || view ? '' : held ? (shelf() ? 'Q: поставить кофе' : '') : reach() ? 'Q: взять кофе' : '';
    hold.hidden = !grab; if (grab && hold.textContent !== grab) hold.textContent = grab; sip.hidden = !held || !!open || !!view;
    toss.hidden = !!open || zone(p) !== 'out'; const throwing = frost.visible ? 'R: бросить снежок' : 'R: бросить мячик'; if (toss.textContent !== throwing) toss.textContent = throwing;
    talk.hidden = !offer; if (talk.textContent !== offer) talk.textContent = offer;
    if (quiet && !(quiet = Math.max(0, quiet - dt))) said.hidden = true;
    wave = Math.max(0, wave - dt); purr = Math.max(0, purr - dt);
    const calm = still.matches;
    for (const a of agents) {
      const typing = a.guest.state === 'work' && !calm, carry = a.sheet.visible;
      const busy = a.mode === 'stroll' && !a.path.length && open?.a !== a ? a.rest!.id : '', sipping = Math.max(0, Math.sin(now / 900));
      a.b.arms.forEach((arm, k) => arm.rotation.set(busy === 'dance' ? -2.4 + Math.sin(now / 170 + k * Math.PI) * 0.6 : busy === 'tree' ? -2.1 + Math.sin(now / 350 + k * 2) * 0.35 : busy === 'cat' ? (k ? -1 + Math.sin(now / 160) * 0.25 : 0) : busy === 'window' ? 0.35 : busy === 'snow' && k ? (a.pitch < 0.4 ? -2.9 : a.pitch > 1.6 ? -1 : 0) : a.cupful.visible && k ? -1.1 - sipping * 0.9 : a.mode === 'sit' ? -1 + (typing ? Math.sin(now / 60 + k * 3) * 0.12 : 0) : carry && k ? -1.2 : 0, 0, 0));
      a.cupful.rotation.x = 1.1 + sipping * 0.5; if (busy === 'cat') a.b.g.rotation.x = 0.28;
      if (wave && hello === a && !carry && !a.cupful.visible) a.b.arms[1].rotation.set(-2.7, 0, calm ? 0 : Math.sin(now / 90) * 0.4);
      a.alarm.visible = a.guest.state === 'ask';
    }
    drop.visible = full > 0; drop.position.y = 0.07 + full * 0.042;
    steam.forEach((o, i) => { const t = calm ? i / 3 : (now / 1600 + i / 3) % 1; o.visible = full > 0; o.position.set(Math.sin(t * 6 + i) * 0.03, 0.28 + t * 0.4, 0); o.material.opacity = 0.4 * (1 - t); });
    cat.position.y = purr ? Math.abs(Math.sin(purr * 8)) * 0.18 : 0;
    if (!calm) {
      const lit = Math.floor(now / 700) % 2;
      if (frost.visible) for (const f of flakes) { const fall = f.geometry.attributes.position; for (let i = 0; i < fall.count; i++) fall.setY(i, fall.getY(i) < 0 ? 9 : fall.getY(i) - dt * 1.1); fall.needsUpdate = true; }
      lights.forEach((m, i) => { m.opacity = i % 2 === lit ? 1 : 0.45; }); tail.rotation.z = Math.sin(now / 400) * 0.5;
    }
    eye.lerp(new THREE.Vector3(p.x, 1.6, p.z), Math.min(1, dt * 7));
    camera.position.set(eye.x + Math.sin(yaw) * Math.cos(pitch) * 6.2, 1.6 + Math.sin(pitch) * 6.2, Math.max(zone(p) === 'out' ? -99 : -6.5, eye.z + Math.cos(yaw) * Math.cos(pitch) * 6.2)); aim.copy(eye);
    close = calm ? Number(!!view) : Math.max(0, Math.min(1, close + (view ? dt : -dt) * 2.5));
    if (close) {
      const k = close * close * (3 - 2 * close);
      if (seen === 'pc') { from.set(DESK.x + 0.25, 2.05, DESK.z + 1.45); camera.position.lerp(from, k); aim.lerp(from.set(DESK.x + 0.12, 1.66, DESK.z - 0.3), k); }
      else { from.set(seen.x + 0.35, 1.85, -4.72); camera.position.lerp(from, k); aim.lerp(from.set(seen.x + 0.6, 1.52, -3.45), k); }
    }
    camera.lookAt(aim); me.g.visible = close < 0.4;
    // Если камера и человек в разных комнатах, стена и мебель между ними не нужны
    const at = zone(p), eyeAt = camera.position, beyond = eyeAt.z > GLASS;
    split.visible = at === 'out' || (at === 'study') === beyond; study.visible = at !== 'team' || !beyond;
    // На улице здание прячем, если оно оказалось между камерой и человеком
    let blocked = false;
    if (at === 'out') for (let i = 0; i <= 10 && !blocked; i++) blocked = zone({ x: p.x + ((eyeAt.x - p.x) * i) / 10, z: p.z + ((eyeAt.z - p.z) * i) / 10 }) !== 'out';
    house.visible = !blocked; shell.visible = at === 'out'; around.visible = at === 'out' || zone(eyeAt) !== 'out';
    const cx = at === 'out' ? p.x : 0, cz = at === 'out' ? p.z : 0; sun.position.set(cx + 6, 13, cz + 9); sun.target.position.set(cx, 0, cz);
    renderer.render(scene, camera);
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
  canvas.focus({ preventScroll: true });

  return () => {
    cancelAnimationFrame(frame); watch.disconnect(); removeEventListener('keydown', esc);
    scene.traverse((o: Obj) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    renderer.dispose(); renderer.forceContextLoss(); host.replaceChildren();
  };
}
