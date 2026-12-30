// Объёмный офис, по которому можно ходить. У стола агента можно дать задание, ответить на вопрос и прочитать ответ.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TexturePass } from 'three/examples/jsm/postprocessing/TexturePass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HAIR_COLORS, SHIRTS, type Me } from '../shared/me.ts';
import type { AgentId } from '../shared/types.ts';
import { button, el } from './dom.ts';
import { ball, box, branch, cone, peak, plane, ring, slab, spot, tube, wardrobe } from './looks.ts';
import type { Look } from './office.ts';
import { things } from './things.ts';
import { HANG, person, reach as pose, sit, stride, type Arm, type Body, type Dress } from './people.ts';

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
/** Где стоят стулья агентов. */
const CHAIR = -4.58;
const DARK = '#14204a', SNOW = 'snow:#ffffff', WHITE = '#ffffff', RED = '#d93a2b';

/** Свет по времени суток. sky, sun, lamp: цвета; fill, power, inside, front, shine: сила неба, солнца, ламп, подсветки и отражений. */
const LIGHT = {
  morning: { sky: '#ffe9dc', top: '#8fb6e0', haze: '#fff0dd', sun: '#ffcf9a', lamp: '#ffe2bd', fill: 0.66, power: 2.2, inside: 1.3, front: 0.66, shine: 0.3 },
  day: { sky: '#e6f0ff', top: '#4f8fdd', haze: '#f3f8ff', sun: '#fff0d2', lamp: '#fff0d8', fill: 0.7, power: 2.3, inside: 1.3, front: 0.68, shine: 0.32 },
  evening: { sky: '#ffc9a8', top: '#8a4a92', haze: '#ffcf8a', sun: '#ff9550', lamp: '#ffc98c', fill: 0.5, power: 2.1, inside: 1.5, front: 0.5, shine: 0.24 },
  night: { sky: '#8c9cf0', top: '#0b1036', haze: '#3a4890', sun: '#9db4ff', lamp: '#ffcb8f', fill: 0.34, power: 0.75, inside: 1.45, front: 0.32, shine: 0.14 },
};

/** Показывает комнату внутри host. Возвращает уборку или null, если объёмной графики на этом Mac нет. */
export function enter(host: HTMLElement, visit: Visit): (() => void) | null {
  const canvas = el('canvas', { tabIndex: 0 });
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Объёмный офис. Ходить: стрелки или WASD. Прыгнуть: пробел. Действие: E. Взять или поставить кофе: Q. Выпить: F. Бросить снежок на улице: R. Выйти: Esc.');
  let renderer: Obj;
  try { renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' }); } catch { return null; }
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.NeutralToneMapping; // яркое не выгорает, а цвета офиса остаются своими

  const talk = button('', () => act(), 'talk'), said = el('p', { className: 'said' });
  said.setAttribute('role', 'status');
  const help = el('p', { className: 'help', textContent: 'Ходить: стрелки, WASD или щелчок по полу. Действие: E. Камера: потяни мышью.' });
  talk.hidden = said.hidden = true;
  const panel = el('div', { className: 'panel', hidden: true });
  const hold = button('', () => cup()), sip = button('F: глоток', () => drink()), toss = button('', () => fling()), mugs = el('div', { className: 'mugs' }, hold, sip, toss);
  host.replaceChildren(canvas, help, said, talk, mugs, panel, button('Выйти (Esc)', () => visit.left(), 'leave'));

  const still = matchMedia('(prefers-reduced-motion:reduce)'), root = document.documentElement;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1.7, 0.1, 150);
  // Свет: небо, солнце (или луна) из-за окон, лампы под потолком и слабая подсветка спереди, чтобы лица не были тёмными
  const sky = new THREE.HemisphereLight(), sun = new THREE.DirectionalLight(), lamp = new THREE.SpotLight(WHITE, 1, 0, 0.68, 0.25, 0), front = new THREE.DirectionalLight();
  sun.castShadow = lamp.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 2.2;
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, far: 70 });
  lamp.position.set(0.6, 17, 4); lamp.target.position.set(0.6, 0, 3.2); lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.camera.near = 12.2; lamp.shadow.camera.far = 18; lamp.shadow.bias = -0.0008; lamp.shadow.normalBias = 0.02; lamp.shadow.radius = 5;
  sun.shadow.autoUpdate = lamp.shadow.autoUpdate = false; sun.shadow.needsUpdate = lamp.shadow.needsUpdate = true;
  front.position.set(5, 9, 14);
  const bulb = new THREE.PointLight('#ffb765', 0, 5, 1.6), garland = new THREE.PointLight('#ffae5c', 0, 8, 1.5); bulb.position.set(DESK.x - 1.15, 1.62, DESK.z - 0.36); garland.position.set(-4.4, 2.3, 1.2);
  scene.add(sky, sun, sun.target, lamp, lamp.target, front, bulb, garland);
  const pm = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment(), around360 = pm.fromScene(room, 0.04); scene.environment = around360.texture; room.dispose(); pm.dispose();
  const fog = scene.fog = new THREE.Fog(WHITE, 26, 95);
  // Свечение вокруг ламп, гирлянды и экранов
  // Сглаживание нужно только самой сцене. Если держать его и в эффектах, кадр выходит в полтора раза дороже
  const shotAt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }), composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })), bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.4, 0.5, 1.3);
  composer.addPass(new TexturePass(shotAt.texture)); composer.addPass(bloom); composer.addPass(new OutputPass());

  // Кирпичики, из которых собрано всё остальное
  const { mat, fresh, free, pair } = wardrobe();
  /** Светится сам. Ярче белого, поэтому вокруг появляется ореол. */
  const glow = (color: string, power = 2.6) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), transparent: true });
  const add = (to: Obj, shape: Obj, material: Obj, x: number, y: number, z: number, shadow = true): Obj => {
    const o = new THREE.Mesh(shape, typeof material === 'string' ? mat(material) : material);
    o.position.set(x, y, z); o.castShadow = shadow; o.receiveShadow = true; to.add(o);
    return o;
  };
  const make = things({ mat, fresh, glow, add });
  const place = (to: Obj, x: number, z: number) => { const g = new THREE.Group(); g.position.set(x, 0, z); to.add(g); return g; };
  const label = (text: string, back: string) => {
    const c = el('canvas', { width: 512, height: 128 }), g = c.getContext('2d')!;
    g.fillStyle = back; g.fillRect(0, 0, 512, 128);
    g.fillStyle = WHITE; g.font = '700 76px "Rubik Variable",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 68, 480);
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map, roughness: 0.5 });
  };

  // Комната. Боковые и передняя стены видны только изнутри, поэтому не загораживают камеру.
  const paint = { wall: fresh('plaster'), floor: fresh('planks'), hills: fresh('rock', WHITE, { flatShading: true }), ground: fresh('snow') };
  const house = new THREE.Group(), festive = new THREE.Group(), frost = new THREE.Group(), around = new THREE.Group(), shell = new THREE.Group(); scene.add(house, frost, around); house.add(festive, shell);
  add(house, slab(18, 0.2, 14), paint.floor, 0, -0.1, 0, false);
  for (const [w, h, x, y] of [[18, 1.2, 0, 0.6], [18, 1.1, 0, 4.55], [1.6, 2.8, -8.2, 2.6], [1.6, 2.8, 8.2, 2.6], [1.9, 2.8, -3.35, 2.6], [1.9, 2.8, 3.35, 2.6]] as const) add(house, slab(w, h, 0.3), paint.wall, x, y, -7);
  for (const [x, w] of [[-5.85, 3.1], [0, 4.8], [5.85, 3.1]] as const) {
    add(house, box(w + 0.3, 0.14, 0.56), WHITE, x, 1.2, -6.95); add(house, box(w + 0.3, 0.14, 0.48), WHITE, x, 4, -6.95);
    for (const k of [-1, 1]) add(house, box(0.14, 2.9, 0.46), WHITE, x + (k * w) / 2, 2.6, -6.95);
    if (w < 4) add(house, box(0.1, 2.8, 0.2), WHITE, x, 2.6, -6.95);
  }
  for (const [w, x, z, turn] of [[14, -9, 0, Math.PI / 2], [9.6, 9, -2.2, -Math.PI / 2], [2.6, 9, 5.7, -Math.PI / 2], [4, -7, 7, Math.PI], [4, 7, 7, Math.PI], [6.5, -5, 10.25, Math.PI / 2], [6.5, 5, 10.25, -Math.PI / 2], [10, 0, 13.5, Math.PI]] as const) add(house, plane(w, 5.1), paint.wall, x, 2.55, z, false).rotation.y = turn;
  // Плинтус и мягкая тень там, где стена встречается с полом
  const gloom = new THREE.MeshBasicMaterial({ color: '#1a1030', map: spot('edge'), transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const [w, x, z, turn] of [[18, 0, -6.85, 0], [14, -9, 0, Math.PI / 2], [9.6, 9, -2.2, -Math.PI / 2], [2.6, 9, 5.7, -Math.PI / 2], [4, -7, 7, Math.PI], [4, 7, 7, Math.PI], [6.5, -5, 10.25, Math.PI / 2], [6.5, 5, 10.25, -Math.PI / 2], [10, 0, 13.5, Math.PI]] as const) {
    const g = place(house, x, z); g.rotation.y = turn;
    if (z < 0) add(g, slab(w, 0.2, 0.05), WHITE, 0, 0.1, 0.025, false);
    add(g, new THREE.PlaneGeometry(w, 1.1), gloom, 0, 0.75, 0.012, false); const low = add(g, new THREE.PlaneGeometry(w, 1.5), gloom, 0, 0.008, 0.75, false); low.rotation.set(-Math.PI / 2, 0, Math.PI);
  }
  // Крыша и глухие стены для солнца: сами не видны, но тень дают, поэтому свет в комнату идёт только через окна
  const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  for (const [w, h, d, x, y, z] of [[18.6, 0.1, 14.5, 0, 5.15, 0], [10.4, 0.1, 6.7, 0, 5.15, 10.3], [0.1, 5.1, 14, -9.05, 2.55, 0], [0.1, 5.1, 9.6, 9.05, 2.55, -2.2], [0.1, 5.1, 2.6, 9.05, 2.55, 5.7], [4, 5.1, 0.1, -7, 2.55, 7.05], [4, 5.1, 0.1, 7, 2.55, 7.05], [0.1, 5.1, 6.5, -5.05, 2.55, 10.25], [0.1, 5.1, 6.5, 5.05, 2.55, 10.25], [10, 5.1, 0.1, 0, 2.55, 13.55]] as const) add(house, new THREE.BoxGeometry(w, h, d), hidden, x, y, z).receiveShadow = false;
  // Кабинет: пол, стеклянная стена с проёмом, стол, компьютер
  add(house, slab(10, 0.2, 6.5), paint.floor, 0, -0.1, 10.25, false);
  const split = new THREE.Group(), study = new THREE.Group(); house.add(split, study);
  const pane = new THREE.MeshStandardMaterial({ color: '#d8ecff', transparent: true, opacity: 0.07, roughness: 0.05, metalness: 0.2, depthWrite: false });
  for (const [x, w] of [[-1.95, 6.1], [3.95, 2.1]] as const) { add(split, slab(w, 0.9, 0.16), paint.wall, x, 0.45, GLASS); add(split, box(w, 0.08, 0.24), WHITE, x, 0.94, GLASS); add(split, box(w, 2.4, 0.04), pane, x, 2.18, GLASS, false); }
  for (const x of [-4.93, -1.95, DOOR - 0.95, DOOR + 0.95, 4.93]) add(split, box(0.14, 3.4, 0.2), WHITE, x, 1.7, GLASS);
  add(split, box(10, 0.16, 0.24), WHITE, 0, 3.44, GLASS);
  add(split, new THREE.PlaneGeometry(1.7, 0.42), label('Агенты', '#2b59c3'), DOOR, 3.12, GLASS + 0.03, false); add(split, new THREE.PlaneGeometry(1.7, 0.42), label('Кабинет', RED), DOOR, 3.12, GLASS - 0.03, false).rotation.y = Math.PI;
  add(study, tube(2.1, 2.1, 0.03, 96), 'pile:#2b59c3', DESK.x, 0.02, DESK.z + 0.5, false);
  const shade = make.bossDesk(study, DESK.x, DESK.z); make.chair(study, DESK.x, DESK.z + 1.45, Math.PI, '#c8352a', true);
  make.bookcase(study, -4.7, 11.8); make.plant(study, 4.3, 0, 12.6, 1, '#fff8ee', 16, 3);
  add(house, tube(3.1, 3.1, 0.03, 96), 'pile:#d93a2b', 0, 0.02, 1.6, false); add(house, ring(2.75, 0.045), 'pile:#fff6e6', 0, 0.03, 1.6, false).rotation.x = Math.PI / 2;
  // Над дверью на улицу и вид здания снаружи: крыша и стены, которые изнутри не показываем
  const sheet = (to: Obj, w: number, h: number, x: number, y: number, z: number, turn: number, m: Obj | string = paint.wall) => { const o = add(to, m === paint.wall ? plane(w, h) : new THREE.PlaneGeometry(w, h), m, x, y, z, false); o.rotation.y = turn; return o; };
  const E = Math.PI / 2;
  sheet(house, 1.8, 1.7, 9, 4.25, EXIT, -E); sheet(house, 1.7, 0.42, 8.93, 3.75, EXIT, -E, label('Улица', '#23854f'));
  for (const z of [EXIT - 0.95, EXIT + 0.95]) add(house, box(0.3, 3.4, 0.14), WHITE, 9, 1.7, z); add(house, box(0.3, 0.14, 2.04), WHITE, 9, 3.44, EXIT);
  for (const [w, h, x, y, z, turn] of [[14, 5.1, -9, 2.55, 0, -E], [9.6, 5.1, 9.02, 2.55, -2.2, E], [2.6, 5.1, 9.02, 2.55, 5.7, E], [1.8, 1.7, 9.02, 4.25, EXIT, E], [4, 5.1, -7, 2.55, 7, 0], [4, 5.1, 7, 2.55, 7, 0], [6.5, 5.1, -5, 2.55, 10.25, -E], [6.5, 5.1, 5, 2.55, 10.25, E], [10, 5.1, 0, 2.55, 13.5, 0]] as const) sheet(shell, w, h, x, y, z, turn);
  sheet(shell, 1.7, 0.42, 9.06, 3.75, EXIT, E, label('Офис', RED));
  const roof = fresh('snow'); add(shell, box(18.8, 0.35, 14.8), roof, 0, 5.27, 0, false); add(shell, box(10.8, 0.35, 6.9), roof, 0, 5.26, 10.4, false);
  // Двор. Северная часть видна из окон всегда, остальное показываем, когда оно не мешает камере
  add(scene, slab(260, 0.2, 260), paint.ground, 0, -0.22, 0, false);
  const crest = fresh('rock', '#ffffff', { flatShading: true });
  const hill = (to: Obj, x: number, z: number, h: number) => { const at = add(to, peak(h, x), paint.hills, x, h / 2 - 0.3, z, false), top = add(to, peak(h, x, true), crest, x, h * 0.79 - 0.3, z, false); at.receiveShadow = top.receiveShadow = false; };
  for (const [x, h] of [[-14, 7], [-6, 5.5], [4, 7], [13, 6]] as const) hill(scene, x, -30, h);
  for (const [x, z, h] of [[36, -22, 8], [38, -6, 7], [37, 10, 9], [26, 34, 8], [8, 36, 7], [-10, 35, 9], [-32, 20, 8], [-34, 0, 7], [-32, -18, 9]] as const) hill(around, x, z, h);
  const rail = (to: Obj, x1: number, z1: number, x2: number, z2: number) => {
    const long = Math.hypot(x2 - x1, z2 - z1), flat = z1 === z2;
    for (const y of [0.45, 0.85]) add(to, box(flat ? long : 0.08, 0.1, flat ? 0.08 : long), 'wood:#b97a48', (x1 + x2) / 2, y, (z1 + z2) / 2);
    for (let d = 0; d <= long; d += 2.5) add(to, box(0.16, 1.15, 0.16), 'wood:#8a5633', x1 + ((x2 - x1) * d) / long, 0.55, z1 + ((z2 - z1) * d) / long);
  };
  rail(scene, YARD.left, YARD.back, YARD.right, YARD.back); rail(around, YARD.left, YARD.front, YARD.right, YARD.front); rail(around, YARD.left, YARD.back, YARD.left, YARD.front); rail(around, YARD.right, YARD.back, YARD.right, YARD.front);
  const FIRS = [[-10, -16.5], [9.5, -17], [17, -15], [18.5, 0], [16.5, 11], [-11.8, 4]] as const, white = new THREE.Group(); frost.add(white);
  for (const [x, z] of FIRS) {
    const fir = place(z < -10 ? scene : around, x, z); add(fir, tube(0.2, 0.24, 0.6), 'wood:#8a5633', 0, 0.3, 0);
    for (const [r, h, y, c] of [[1.4, 1.7, 1.3, 'needles:#1f7d49'], [1.05, 1.5, 2.2, 'needles:#279258'], [0.7, 1.3, 3, 'needles:#31a566']] as const) add(fir, branch(r, h), c, 0, y, 0);
    if (z < -10) for (const [r, h, y] of [[0.42, 0.72, 3.36], [0.62, 0.86, 2.6], [0.86, 1, 1.74]] as const) add(white, branch(r, h), SNOW, x, y, z);
  }
  // Мишени: от попадания падают и сами встают
  const marks = ([[-6.5, -13.5], [5.5, -14.5], [14, -10]] as const).map(([x, z]) => {
    const g = place(scene, x, z); g.rotation.y = Math.atan2(6 - x, -8 - z); add(g, tube(0.07, 0.07, 1.4), 'wood:#8a5633', 0, 0.7, 0);
    for (const [r, c, d] of [[0.62, RED, 0], [0.42, WHITE, 0.03], [0.2, RED, 0.06]] as const) add(g, tube(r, r, 0.08), c, 0, 1.6, d).rotation.x = E;
    return { g, x, z, down: 0 };
  });
  const dot = spot('round');
  const dots = (count: number, size: number, spot: () => [number, number, number]) => {
    const shape = new THREE.BufferGeometry(); shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, spot).flat()), 3));
    return new THREE.Points(shape, new THREE.PointsMaterial({ color: WHITE, size, map: dot, transparent: true, depthWrite: false }));
  };
  const stars = dots(420, 0.7, () => { const a = Math.random() * Math.PI * 2; return [Math.sin(a) * 60, 9 + Math.random() * 40, Math.cos(a) * 60]; });
  const flakes = [dots(600, 0.2, () => [Math.random() * 30 - 15, Math.random() * 9, -7.6 - Math.random() * 13]), dots(700, 0.2, () => { const right = Math.random() < 0.6; return [right ? 9.5 + Math.random() * 14 : -9.5 - Math.random() * 7, Math.random() * 9, Math.random() * 40 - 21]; })];
  scene.add(stars); frost.add(flakes[0]); around.add(flakes[1]);
  // Искры на снегу: мерцают тремя группами по очереди
  const sparks = [0, 1, 2].map(() => { const p = dots(420, 0.06, () => { let x = 0, z = 0; do { x = Math.random() * 40 - 18; z = Math.random() * 44 - 23; } while (Math.abs(x) < 9.6 && z > -7.6 && z < 14); return [x, 0.012, z]; }); p.material.color.multiplyScalar(2.6); frost.add(p); return p.material; });
  // Купол неба: у горизонта светлее
  const heaven = new THREE.SphereGeometry(118, 32, 24), high = heaven.attributes.position; heaven.setAttribute('color', new THREE.BufferAttribute(new Float32Array(high.count * 3), 3));
  const dome360 = new THREE.Mesh(heaven, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })); dome360.renderOrder = -1; scene.add(dome360);
  const snowman = place(frost, 0, -10), topper = place(snowman, 0, 0);
  for (const [r, y] of [[0.95, 0.85], [0.7, 2.05], [0.5, 2.95]] as const) add(snowman, ball(r), SNOW, 0, y, 0);
  add(topper, tube(0.62, 0.62, 0.08), 'cloth:#1b2754', 0, 3.33, 0); add(topper, tube(0.38, 0.38, 0.6), 'cloth:#1b2754', 0, 3.65, 0); add(topper, tube(0.39, 0.39, 0.12), 'cloth:#d93a2b', 0, 3.45, 0);
  add(snowman, cone(0.09, 0.5), '#e8743b', 0, 2.95, 0.65).rotation.x = Math.PI / 2; add(snowman, ring(0.47, 0.13), 'knit:#d93a2b', 0, 2.6, 0).rotation.x = Math.PI / 2;
  for (const k of [-1, 1]) { add(snowman, ball(0.06), DARK, k * 0.17, 3.08, 0.46); add(snowman, tube(0.05, 0.05, 1.2), 'wood:#8a5633', k * 1.1, 2.4, 0).rotation.z = -k; }
  for (const y of [2.2, 1.9]) add(snowman, ball(0.07), DARK, 0, y, 0.68);

  /** Круги, сквозь которые не пройти: x, z, радиус. */
  const solid: [number, number, number][] = [[DESK.x - 0.8, DESK.z, 0.75], [DESK.x + 0.8, DESK.z, 0.75], [DESK.x, DESK.z + 1.45, 0.4], [-4.7, 11.3, 0.4], [-4.7, 12.3, 0.4], [4.3, 12.6, 0.4], ...FIRS.map(([x, z]) => [x, z, 0.6] as [number, number, number]), ...marks.map((m) => [m.x, m.z, 0.15] as [number, number, number])];
  // Ёлка, гирлянда, кофе, цветок
  const tree = place(festive, -5.7, -0.5), lights: Obj[] = [];
  add(tree, tube(0.2, 0.24, 0.6), 'wood:#8a5633', 0, 0.3, 0);
  for (const [r, h, y, c] of [[1.5, 1.7, 1.3, 'needles:#1f7d49'], [1.15, 1.5, 2.2, 'needles:#279258'], [0.8, 1.3, 3, 'needles:#31a566']] as const) add(tree, branch(r, h), c, 0, y, 0);
  for (let i = 0; i < 46; i++) {
    const y = 0.75 + (i / 46) * 2.7, r = y < 1.5 ? (1.5 * (2.15 - y)) / 1.7 : y < 2.4 ? (1.15 * (2.95 - y)) / 1.5 : (0.8 * (3.65 - y)) / 1.3, m = glow(['#fff0a0', '#ff5a48', '#fff0a0', '#b48cff'][i % 4]!);
    add(tree, ball(i % 4 === 1 ? 0.12 : 0.075), m, Math.cos(i * 2.4) * r, y, Math.sin(i * 2.4) * r, false); lights.push(m);
  }
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 + Math.PI / 2, r = i % 2 ? 0.15 : 0.36; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  add(tree, new THREE.ExtrudeGeometry(star, { depth: 0.08, bevelEnabled: false }), glow('#ffd84a'), 0, 3.85, -0.04);
  for (const [x, z, c, tape, s] of [[1.2, 0.9, RED, '#ffd84a', 0.65], [1.75, 0.2, '#2b59c3', WHITE, 0.5], [0.3, 1.55, '#7a4fd6', '#ffd84a', 0.45]] as const) { add(tree, box(s, s, s), c, x, s / 2, z); add(tree, box(s + 0.02, s + 0.02, 0.1), tape, x, s / 2, z); add(tree, box(0.1, s + 0.02, s + 0.02), tape, x, s / 2, z); }
  for (let i = 0; i <= 44; i++) { const m = glow(['#ffd84a', '#ff5a48', '#5fe0a0', '#ff9a55'][i % 4]!); add(festive, ball(0.09), m, -8.6 + i * 0.39, 4.75 - 0.32 * Math.abs(Math.sin((i * Math.PI) / 11)), -6.75, false); lights.push(m); }
  make.machine(house, 8.3, -0.8, -Math.PI / 2, label('Кофе', '#7a4a2b')); solid.push([8.3, -0.8, 0.9]);
  make.plant(house, -8.1, 0, -5.9, 1, '#d93a2b', 16, 8);
  const cat = make.cat(house, 3.3, 2.4, -0.6);

  // Люди и агенты
  const LOOK: Record<AgentId, Omit<Dress, 'shirt' | 'skin' | 'hairColor'>> = {
    claude: { hair: 'short', iris: '#b8681f', shoes: '#d9493a', glasses: true, hat: true },
    codex: { hair: 'spiky', iris: '#6b4020', shoes: '#2b59c3', phones: RED, hat: true },
    gemini: { hair: 'bob', iris: '#4a7fd0', shoes: '#7a4fd6', scarf: '#ffd84a', hat: true },
  };
  const body = (d: Dress): Body => { const b = person({ mat, fresh }, d); house.add(b.g); return b; };
  /** Экран: рисуем на холсте, а перерисовываем, только когда есть что менять. */
  function screen(to: Obj, w: number, h: number) {
    const tall = Math.round((640 * h) / w), c = el('canvas', { width: 1280, height: tall * 2 }), map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map })); to.add(face);
    map.anisotropy = 8;
    return { face, draw: (paint: (g: CanvasRenderingContext2D, w: number, h: number) => void) => { const g = c.getContext('2d')!; g.setTransform(2, 0, 0, 2, 0, 0); paint(g, 640, tall); map.needsUpdate = true; } };
  }
  const pc = screen(study, 1.5, 0.88); pc.face.position.set(DESK.x, 1.76, DESK.z - 0.276);
  const FONT = '"Rubik Variable",sans-serif';
  function lines(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, step: number, max: number) {
    let line = '', row = 0;
    for (const word of text.replace(/\s+/g, ' ').trim().slice(0, 400).replace(/\S{22}(?=\S)/g, '$& ').split(' ')) {
      if (line && g.measureText(`${line} ${word}`).width > width) { if (row === max - 1) { g.fillText(`${line}…`, x, y + row * step, width); return; } g.fillText(line, x, y + row++ * step, width); line = word; } else line = line ? `${line} ${word}` : word;
    }
    if (line) g.fillText(line, x, y + row * step, width);
  }
  const WORD: Record<State, [string, string]> = { free: ['Свободен', '#23854f'], work: ['Работаю', '#2b59c3'], ask: ['Есть вопрос', RED] };
  const team = visit.team(), agents = team.map((guest, i) => {
    const { look } = guest;
    const x = SEATS[team.length]![i]!, at = x - 0.55, b = body({ ...LOOK[look.id as AgentId], shirt: look.color, skin: look.skin, hairColor: look.hair }), g = b.g;
    g.position.set(at, 0, CHAIR);
    make.desk(house, x, -3.6, look.color); make.trinkets(house, look.id, x, 1.06, -3.6, look.color); add(house, new THREE.PlaneGeometry(2, 0.5), label(look.name, look.color), x, 0.5, -3.14, false);
    // Экраны повёрнуты к агенту: чтобы их увидеть, надо зайти ему за спину
    const lid = make.laptop(house, at, 1.06, -3.7, look.color);
    const own = screen(lid, 0.87, 0.33); own.face.position.z = -0.025; own.face.rotation.y = Math.PI;
    const stand = place(house, x + 0.68, -3.45); stand.rotation.y = Math.PI + 0.3; make.monitor(stand, 1.16, 0.74, 1.58, 1.06, look.color === DARK ? '#2b59c3' : look.color);
    const board = screen(stand, 1.08, 0.66); board.face.position.set(0, 1.58, 0.035);
    make.chair(house, at, CHAIR, 0, look.color === DARK ? '#3f64c8' : look.color);
    const alarm = place(g, 0, 0); add(alarm, box(0.16, 0.45, 0.16), glow('#ff4a38'), 0, 3.35, 0, false); add(alarm, ball(0.11), glow('#ff4a38'), 0, 2.98, 0, false);
    solid.push([x, -3.9, 1.55]);
    const cupful = new THREE.Group(); b.palms[1].add(cupful); cupful.position.set(0, -0.11, 0); make.coffee(make.mug(cupful, 0, 0, 0, look.color, 0, 0.92), 0.2); cupful.visible = false;
    const sheet = add(b.palms[1], box(0.34, 0.44, 0.02), WHITE, 0, 0.08, 0.02); sheet.visible = false;
    return { id: look.id as AgentId, name: look.name, color: look.color, x, seat: at, b, alarm, own, board, sheet, guest, drawn: '', log: [] as string[], seen: guest.result?.n ?? 0,
      /** Отдых: занятие, сколько ещё сидеть до него, когда следующий бросок. */
      cupful, going: 0, rest: null as Rest | null, idle: 4 + Math.random() * 9 + i * 2, pitch: 0, hurry: false,
      /** sit: за столом; go: несёт ответ; wait: стоит рядом и ждёт, пока возьмут; back: возвращается; stroll: отдыхает. */
      mode: 'sit' as 'sit' | 'go' | 'wait' | 'back' | 'stroll', path: [] as [number, number][], since: 0, met: [0, 0] as Spot };
  });
  type Agent = (typeof agents)[number];
  const me = body({ shirt: SHIRTS[visit.me.shirt][1], skin: '#e9b48c', hair: visit.me.hair, hairColor: HAIR_COLORS[visit.me.hairColor][1], iris: '#4f8a4a', shoes: '#f0b429' });
  scene.add(me.g); me.g.position.set(START.x, 0, START.z); me.g.rotation.y = Math.PI;

  // Утро, день, вечер, ночь и праздники: как в обычном офисе
  let dressed = '', indoors = 0.5;
  function dress() {
    const now = `${root.dataset.phase}${root.dataset.festive}`;
    if (now === dressed) return;
    dressed = now;
    const css = getComputedStyle(root), of = (name: string) => css.getPropertyValue(name).trim(), dark = root.dataset.theme === 'dark', holiday = root.dataset.festive === 'true';
    // light-dark() в переменной браузер не раскрывает, поэтому цвет читаем с настоящего элемента.
    const read = (name: string) => { host.style.color = `var(${name})`; const c = getComputedStyle(host).color; host.style.color = ''; return c; };
    const phase = (root.dataset.phase ?? 'day') as keyof typeof LIGHT, l = LIGHT[phase] ?? LIGHT.day, above = new THREE.Color(read('--sky')), low = above.clone().lerp(new THREE.Color(l.haze), 0.65), tint = new THREE.Color();
    paint.wall.color.set(read('--wall')); paint.floor.color.set(read('--floor')); paint.hills.color.set(of('--hills')); paint.ground.color.set(holiday ? '#f1f5ff' : '#7fb873');
    paint.floor.color.lerp(tint.set('#e8933c'), 0.28); // теплее, как лакированное дерево
    if (dark) { paint.wall.color.lerp(tint.set('#5b67c4'), 0.22); paint.floor.color.lerp(tint.set('#c98d5c'), 0.35); }
    [paint.ground.map, paint.ground.normalMap] = pair(holiday ? 'snow' : 'grass');
    above.lerp(tint.set(l.top), 0.45);
    const tone = heaven.attributes.color; for (let i = 0; i < high.count; i++) { tint.copy(low).lerp(above, Math.min(1, Math.max(0, high.getY(i) / 118) * 2.2) ** 0.7); tone.setXYZ(i, tint.r, tint.g, tint.b); } tone.needsUpdate = true;
    fog.color.copy(low);
    sky.color.set(l.sky); sky.groundColor.set(holiday ? '#c9d2ee' : '#a58d62'); sky.intensity = l.fill; sun.color.set(l.sun); sun.intensity = l.power; lamp.color.set(l.lamp); lamp.intensity = l.inside; front.color.set(l.lamp); indoors = l.front;
    scene.environmentIntensity = l.shine; bulb.intensity = dark ? 3 : 0.6; shade.emissiveIntensity = dark ? 0.85 : 0.25; garland.intensity = holiday ? (dark ? 9 : 3.5) : 0;
    stars.visible = root.dataset.phase === 'night'; festive.visible = frost.visible = flakes[1].visible = holiday; roof.color.set(holiday ? WHITE : '#c2593c');
    for (const a of agents) a.b.festive(holiday);
  }

  // Управление
  const pressed = new Set<string>(), ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let yaw = 0, pitch = 0.3, goal: { x: number; z: number } | null = null, drag: { x: number; y: number; moved: number } | null = null;
  let up = 0, wave = 0, hello: Agent | null = null, step = 0, near: Agent | 'cat' | 'pc' | 'machine' | null = null, quiet = 0;
  /** Смотрим вблизи: в экран агента из-за его спины или в свой компьютер. close: насколько камера уже подлетела. */
  let view: Agent | 'pc' | null = null, seen: Agent | 'pc' = 'pc', close = 0;
  const toDesk = (a: Agent) => Math.hypot(a.x - me.g.position.x, -3.6 - me.g.position.z) / 2.7, toBody = (a: Agent) => Math.hypot(a.b.g.position.x - me.g.position.x, a.b.g.position.z - me.g.position.z) / 2.2;
  const behind = (a: Agent) => me.g.position.z < -4.6 && zone(me.g.position) === 'team' && (a.mode === 'sit' || a.mode === 'back' || (a.mode === 'stroll' && toDesk(a) < toBody(a)));
  const speak = (text: string) => { said.textContent = text; said.hidden = false; quiet = 6; };
  function act() {
    canvas.focus();
    if (near && typeof near !== 'string' && !behind(near)) { view = null; openPanel(near); }
    else if (view) { if (view === 'pc') visit.left(); else view = null; }
    else if (near === 'cat') { speak(cat.asleep() ? 'Мур-р-р! Кот проснулся.' : 'Мур-р-р!'); cat.pet(); }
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
  const goBack = (a: Agent) => { const now = zone(a.b.g.position); a.path = [...(now === 'out' && a.b.g.position.z < -6 ? [CORNER] : []), ...(now === 'team' ? [] : hop(now, 'team')), ...(now !== 'team' || a.b.g.position.z > -2.4 ? aside(a).reverse() : [aside(a)[0]!]), [a.seat, CHAIR]]; a.mode = 'back'; a.since = 0; a.sheet.visible = a.cupful.visible = false; a.rest = null; a.hurry = a.guest.state !== 'free'; a.idle = 8 + Math.random() * 14; };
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
    if (rest.id === 'cat' && a.since % 3 < dt) cat.pet();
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
    if (a.mode === 'sit') { a.b.g.rotation.x = 0; sit(a.b); if (!still.matches) p.y += Math.sin(now / 500 + a.x) * 0.012; a.b.g.rotation.y = 0; return; }
    a.since += dt; p.y = 0; a.b.g.rotation.x = 0;
    if (a.mode === 'stroll') relax(a, dt, now);
    const doing = a.mode === 'stroll' && !a.path.length, chat = a.mode === 'stroll' && open?.a === a;
    if (a.mode === 'go' && !a.path.length && (Math.hypot(me.g.position.x - p.x, me.g.position.z - p.z) < 1.5 || a.since > 20)) { a.mode = 'wait'; a.since = 0; a.met = [me.g.position.x, me.g.position.z]; }
    if (a.mode === 'wait' && open?.a !== a && Math.hypot(me.g.position.x - a.met[0], me.g.position.z - a.met[1]) > 2.5) { a.mode = 'go'; a.since = 0; } // человек ушёл: идём следом
    if (a.mode === 'go' && !a.path.length && zone(p) !== zone(me.g.position)) { a.path = [...hop(zone(p), zone(me.g.position))]; if (zone(me.g.position) === 'out' && me.g.position.z < -6) a.path.push(CORNER); }
    if (a.mode === 'wait' && open?.a !== a && (a.since > 40 || g.state !== 'free')) goBack(a);
    const to: Spot | undefined = chat ? undefined : a.path[0] ?? (a.mode === 'go' ? [me.g.position.x, me.g.position.z] : undefined);
    const look = to ?? (doing && !chat ? a.rest!.face : undefined) ?? [me.g.position.x, me.g.position.z], dx = look[0] - p.x, dz = look[1] - p.z, far = Math.hypot(dx, dz);
    let going = 0;
    if (to) {
      if (still.matches && a.path.length) { p.x = to[0]; p.z = to[1]; a.path.shift(); }
      else if (far > 0.08) {
        const move = Math.min(far, (a.mode === 'stroll' ? 2.4 : a.hurry ? 5.4 : 3.4) * dt); p.x += (dx / far) * move; p.z += (dz / far) * move; going = 1;
        if (!a.path.length || p.z > -2) bump(p);
      } else a.path.shift();
      if (a.mode === 'back' && (!a.path.length || a.since > 20)) { p.x = a.seat; p.z = CHAIR; a.mode = 'sit'; a.path = []; return; } // заблудился: возвращаем на место
    }
    if (doing && !chat && (a.rest!.id === 'dance' || (a.rest!.id === 'snow' && a.pitch > 1))) { /* поворачивается сам */ } else if (far > 0.1) { const turn = Math.atan2(dx, dz) - a.b.g.rotation.y; a.b.g.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 10); }
    stride(a.b, now / 90, going); a.going = going;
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
  make.mug(mug, 0, 0, 0, RED);
  const drop = add(mug, tube(0.107, 0.107, 0.01), 'glaze:#5a2e14', 0, 0.21, 0, false);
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
    } else if (reach()) { held = true; me.palms[1].add(mug); mug.position.set(0, -0.12, 0); mug.rotation.set(0, 0, 0); }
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
  const spawn = (x: number, y: number, z: number, vx: number, vy: number, vz: number, by: Shot['by']) => { shots.push({ o: add(scene, ball(frost.visible ? 0.13 : 0.18), frost.visible ? SNOW : '#ffb02e', x, y, z), vx, vy, vz, by }); };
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
    const o = add(flat === 'y' ? scene : house, ball(0.2), SNOW, x, y, z, false); o.scale[flat] = 0.2; prints.push({ o, age: 0 });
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
  /** Чёткость картинки. На огромном окне и на занятом Mac она ниже, зато движение плавное. */
  let ratio = 1, ease = 1, slow = 0, counted = 0;
  const fit = () => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; ratio = Math.max(1, Math.min(devicePixelRatio, 2, Math.sqrt(5e6 / (w * h))) * ease); renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); composer.setPixelRatio(ratio); composer.setSize(w, h); bloom.setSize((w * ratio) / 2, (h * ratio) / 2); shotAt.setSize(Math.round(w * ratio), Math.round(h * ratio)); camera.aspect = w / h; camera.updateProjectionMatrix(); };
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
    stride(me, step, going ? 1 : 0);
    const drinking = Math.sin(gulp * Math.PI);
    for (const i of [0, 1]) {
      const to: Arm = swing && !i ? [-2.7 + (0.35 - swing) * 6, 0.1, -0.5] : held && i ? [-0.35 - drinking, 0.02, -1.2 + drinking * 0.15, 0.25] : p.y ? [-2.5, 0.6, -0.25] : going ? [Math.sin(step + (i ? 0 : Math.PI)) * 0.6, 0.24, -0.55] : HANG;
      pose(me, i, to, Math.min(1, dt * (swing ? 30 : 16)));
    }
    if (held) me.palms[1].rotation.x += -drinking * 0.6;
    gulp = Math.max(0, gulp - dt);
  }
  let last = performance.now(), frame = 0;
  function tick(now: number) {
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)), p = me.g.position; last = now;
    slow += dt; if (++counted === 90) { if (slow > 90 * 0.021 && ratio > 1) { ease *= 0.82; fit(); } slow = counted = 0; }
    dress(); move(dt); snowballs(dt);
    canvas.dataset.x = p.x.toFixed(2); canvas.dataset.z = p.z.toFixed(2); canvas.dataset.team = agents.map((a) => `${a.id}:${a.mode}:${a.rest?.id ?? ''}:${a.path.length}`).join(); // для проверок
    for (const g of visit.team()) { const a = agents.find((x) => x.id === g.look.id); if (a) a.guest = g; }
    for (const a of agents) { a.going = 0; errand(a, dt, now); screens(a, now); }
    me.lids.visible = !still.matches && (now + 900) % 4100 < 130;
    overview();
    open?.refresh();
    const distance = (a: Agent) => (a.mode === 'sit' || a.mode === 'back' ? toDesk(a) : a.mode === 'stroll' ? Math.min(toDesk(a), toBody(a)) : toBody(a));
    const machine = Math.hypot(8.3 - p.x, -0.8 - p.z) < 1.9, brought = agents.some((a) => a.mode === 'wait' && distance(a) < 1);
    near = machine && !brought ? 'machine' : agents.filter((a) => distance(a) < 1).sort((a, b) => Number(b.mode === 'wait') - Number(a.mode === 'wait') || distance(a) - distance(b)).at(0) ?? (Math.hypot(DESK.x - p.x, DESK.z - p.z) < 2.7 ? 'pc' : Math.hypot(cat.g.position.x - p.x, cat.g.position.z - p.z) < 1.5 ? 'cat' : null);
    const who = near && typeof near !== 'string' ? near : null;
    const offer = open ? '' : who && !behind(who) ? `E: ${who.guest.state === 'ask' ? 'ответить на вопрос' : who.mode === 'go' || who.mode === 'wait' ? 'взять ответ' : who.guest.state === 'work' ? 'что делает' : 'дать задание'} · ${who.name}`
      : view ? (view === 'pc' ? 'E: открыть задания и ответы' : 'E: отойти') : who ? `E: подглядеть · ${who.name}` : near === 'cat' ? 'E: погладить кота' : near === 'pc' ? 'E: сесть за компьютер' : near === 'machine' ? 'E: налить кофе' : '';
    const grab = open || view ? '' : held ? (shelf() ? 'Q: поставить кофе' : '') : reach() ? 'Q: взять кофе' : '';
    hold.hidden = !grab; if (grab && hold.textContent !== grab) hold.textContent = grab; sip.hidden = !held || !!open || !!view;
    toss.hidden = !!open || zone(p) !== 'out'; const throwing = frost.visible ? 'R: бросить снежок' : 'R: бросить мячик'; if (toss.textContent !== throwing) toss.textContent = throwing;
    talk.hidden = !offer; if (talk.textContent !== offer) talk.textContent = offer;
    if (quiet && !(quiet = Math.max(0, quiet - dt))) said.hidden = true;
    wave = Math.max(0, wave - dt);
    const calm = still.matches;
    for (const a of agents) {
      const typing = a.guest.state === 'work' && !calm, carry = a.sheet.visible;
      const busy = a.mode === 'stroll' && !a.path.length && open?.a !== a ? a.rest!.id : '', sipping = Math.max(0, Math.sin(now / 900));
      const up = wave && hello === a && !carry && !a.cupful.visible;
      for (const k of [0, 1]) {
        const to: Arm = up && k ? [-0.25, 1.6, 0, calm ? -1.15 : -1.15 + Math.sin(now / 110) * 0.28, 1.4] : busy === 'dance' ? [-2.3 + Math.sin(now / 170 + k * Math.PI) * 0.5, 0.62, -0.5 + Math.sin(now / 170 + k) * 0.3]
          : busy === 'tree' ? [-1.9 + Math.sin(now / 350 + k * 2) * 0.3, 0.05, -0.55] : busy === 'cat' ? (k ? [-0.95 + Math.sin(now / 160) * 0.2, 0.1, -0.2] : HANG) : busy === 'window' ? [0.45, 0.12, -0.75, 0.75]
          : busy === 'snow' && k ? (a.pitch < 0.4 ? [-2.7, 0.15, -0.7] : a.pitch > 1.6 ? [-0.9, 0, -0.1] : HANG) : a.cupful.visible && k ? [-0.35 - sipping, 0.02, -1.2 + sipping * 0.15, 0.25] : carry && k ? [-0.55, 0.05, -1, 0.3]
          : a.mode === 'sit' ? [-0.98, 0.1, -0.78, 0.3, -1.4, typing ? 0.2 + Math.sin(now / 60 + k * 3) * 0.16 : 0.2] : a.going ? [Math.sin(now / 90 + (k ? 0 : Math.PI)) * 0.55, 0.24, -0.5] : HANG;
        pose(a.b, k, to, Math.min(1, dt * 14));
      }
      if (a.cupful.visible) a.b.palms[1].rotation.x -= sipping * 0.6;
      if (busy === 'cat') a.b.g.rotation.x = 0.28;
      a.b.head.rotation.x += ((a.mode === 'sit' ? 0.1 : busy === 'cat' ? 0.25 : busy === 'tree' ? -0.2 : a.cupful.visible ? -0.12 * sipping : 0) - a.b.head.rotation.x) * Math.min(1, dt * 8);
      a.b.lids.visible = !calm && (now + a.x * 700) % 3700 < 130;
      a.alarm.visible = a.guest.state === 'ask';
    }
    drop.visible = full > 0; drop.position.y = 0.08 + full * 0.032;
    steam.forEach((o, i) => { const t = calm ? i / 3 : (now / 1600 + i / 3) % 1; o.visible = full > 0; o.position.set(Math.sin(t * 6 + i) * 0.03, 0.28 + t * 0.4, 0); o.material.opacity = 0.4 * (1 - t); });
    cat.tick(dt, now, calm, p, root.dataset.nap === 'on'); canvas.dataset.cat = cat.asleep() ? 'sleep' : 'sit';
    if (!calm) {
      const lit = Math.floor(now / 700) % 2;
      if (frost.visible) for (const f of flakes) { const fall = f.geometry.attributes.position; for (let i = 0; i < fall.count; i++) fall.setY(i, fall.getY(i) < 0 ? 9 : fall.getY(i) - dt * 1.1); fall.needsUpdate = true; }
      sparks.forEach((m, i) => { m.opacity = Math.max(0, Math.sin(now / 420 + i * 2.1)); });
      lights.forEach((m, i) => { m.opacity = i % 2 === lit ? 1 : 0.45; });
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
    front.intensity += (indoors * (at === 'out' ? 0.35 : 1) - front.intensity) * 0.1; // на улице хватает солнца
    const cx = at === 'out' ? p.x : 0, cz = at === 'out' ? p.z : 0; sun.position.set(cx - 14, 16, cz - 24); sun.target.position.set(cx, 0, cz);
    if (frame % 2) sun.shadow.needsUpdate = true; else lamp.shadow.needsUpdate = true; // тени по очереди: так вдвое дешевле, а на глаз незаметно
    renderer.setRenderTarget(shotAt); renderer.render(scene, camera); renderer.setRenderTarget(null); composer.render();
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
  canvas.focus({ preventScroll: true });

  return () => {
    cancelAnimationFrame(frame); watch.disconnect(); removeEventListener('keydown', esc);
    scene.traverse((o: Obj) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    free(); dot.dispose(); around360.dispose(); bloom.dispose(); composer.dispose(); shotAt.dispose();
    renderer.dispose(); renderer.forceContextLoss(); host.replaceChildren();
  };
}
