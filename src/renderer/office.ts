// Сцена и персонажи.
import type { AgentId } from '../shared/types.ts';

const still = matchMedia('(prefers-reduced-motion:reduce)');
const byId = (id: string) => document.getElementById(id)!;
export const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

export interface Look { id: AgentId; name: string; color: string; hair: string; skin: string; extra: string }
export const LOOKS: Look[] = [
  { id: 'claude', name: 'Claude', color: '#e8743b', hair: '#6b2f1a', skin: '#f3c6a5', extra: '<g fill="none" stroke="#14204a" stroke-width="2.5"><circle cx="-8" cy="-77" r="6.5"/><circle cx="8" cy="-77" r="6.5"/></g>' },
  { id: 'codex', name: 'Codex', color: '#14204a', hair: '#1b1b22', skin: '#c98f66', extra: '<path d="M-22-78a22 22 0 0 1 44 0" fill="none" stroke="#d93a2b" stroke-width="5"/><rect x="-27" y="-82" width="9" height="16" rx="4" fill="#d93a2b"/><rect x="18" y="-82" width="9" height="16" rx="4" fill="#d93a2b"/>' },
  { id: 'gemini', name: 'Gemini', color: '#7a4fd6', hair: '#f0f3ff', skin: '#e6ae86', extra: '<path d="M-15-59h30v9h-30z" fill="#ffd84a"/><path d="M6-52h9v20h-9z" fill="#ffd84a"/>' },
];

/** Колпак: виден только на праздники. */
const HAT = '<g class="festive hat"><path d="M-20-88Q-12-116 14-112L32-92Q22-97 20-86z" fill="#d93a2b"/><rect x="-23" y="-92" width="46" height="9" rx="4" fill="#fff"/><circle cx="28" cy="-92" r="6" fill="#fff"/></g>';

const desk = (l: Look) => `<rect x="-78" y="0" width="156" height="15" rx="4" fill="var(--desk)"/><rect x="-68" y="15" width="136" height="40" fill="${l.color}" stroke="#fff" stroke-width="2"/><rect x="-28" y="-34" width="56" height="34" rx="4" fill="#dfe5fa" stroke="#14204a" stroke-width="2"/><circle cy="-17" r="5" fill="${l.color}"/><text y="42" text-anchor="middle" font-family="Rubik Variable,sans-serif" font-size="20" font-weight="700" fill="#fff">${l.name}</text>`;
const person = (l: Look) => `<ellipse rx="24" ry="6" fill="#14204a" opacity=".25"/><g class="legs" fill="#27305c"><path class="l1" d="M-13-24h11V0h-13z"/><path class="l2" d="M2-24h11L15 0H2z"/></g><g class="up"><path d="M-20-22q-3-36 20-36t20 36z" fill="${l.color}" stroke="#fff" stroke-width="1.5"/><g class="hands" fill="${l.skin}"><circle cx="-21" cy="-32" r="6"/><circle cx="21" cy="-32" r="6"/></g><circle cy="-76" r="20" fill="${l.skin}"/><path d="M-21-76a21 21 0 0 1 42 0q-10-10-22-9-12 0-20 9z" fill="${l.hair}"/><g fill="#14204a"><circle cx="-8" cy="-76" r="2.4"/><circle cx="8" cy="-76" r="2.4"/></g><path d="M-5-67q5 5 10 0" fill="none" stroke="#14204a" stroke-width="2"/>${l.extra}${HAT}<g class="paper" visibility="hidden"><rect x="8" y="-48" width="24" height="30" rx="2" fill="#fff" stroke="#14204a" stroke-width="2"/><path d="M13-40h14M13-34h14M13-28h9" stroke="#2b59c3" stroke-width="2"/></g></g>`;

function group(markup: string): SVGGElement {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.innerHTML = markup; // только постоянная разметка из этого файла, не ответы агентов
  return g;
}

/** Где сидят и куда подходят агенты, когда их один, двое или трое. */
const SEATS = [[], [500], [330, 670], [180, 500, 820]];
/** Средний встаёт чуть дальше: перед ним ноутбук. */
const VISITS: [number, number][][] = [[], [[500, 380]], [[392, 404], [610, 404]], [[392, 404], [500, 380], [610, 404]]];

export class Character {
  readonly look: Look;
  #seat = 500; #visit: [number, number] = [500, 380];
  #x = 500; #y = 236; #away = false;
  #g: SVGGElement; #desk: SVGGElement; #bubble: HTMLDivElement;

  constructor(look: Look) {
    this.look = look;
    this.#desk = group(desk(look));
    byId('desks').append(this.#desk);
    this.#g = group(person(look));
    byId('back').append(this.#g);
    this.#bubble = document.createElement('div');
    this.#bubble.className = 'bub';
    byId('bubs').append(this.#bubble);
    this.seat(null);
  }

  get x() { return this.#seat; }
  /** Место среди тех, кто в офисе. null: агента в офисе нет, стола тоже. */
  seat(place: { index: number; of: number } | null) {
    for (const g of [this.#g, this.#desk]) g.style.display = place ? '' : 'none';
    this.#bubble.hidden = !place;
    if (!place) return;
    this.#seat = SEATS[place.of]![place.index]!; this.#visit = VISITS[place.of]![place.index]!;
    this.#desk.setAttribute('transform', `translate(${this.#seat} 232)`);
    if (!this.#away) { this.#x = this.#seat; this.#place(); }
  }

  #place() {
    this.#g.setAttribute('transform', `translate(${this.#x} ${this.#y})`);
    this.#bubble.style.left = `${this.#x / 10}%`;
    this.#bubble.style.top = `${(this.#y - 102) / 5}%`;
  }
  say(text: string, alert = false) {
    this.#bubble.textContent = text;
    this.#bubble.classList.toggle('ask', alert);
  }
  paper(visible: boolean) { this.#g.querySelector('.paper')!.setAttribute('visibility', visible ? 'inherit' : 'hidden'); }
  pose(name: '' | 'walk' | 'work') { this.#g.setAttribute('class', name); }

  #go(x: number, y: number): Promise<void> {
    const sx = this.#x, sy = this.#y;
    const land = () => { this.#x = x; this.#y = y; this.#place(); };
    if (still.matches) { land(); return wait(150); }
    const ms = Math.max(1, Math.hypot(x - sx, y - sy) / 0.26);
    return new Promise((resolve) => {
      let start: number | undefined;
      let over = false;
      const end = () => { if (!over) { over = true; land(); resolve(); } };
      // Свёрнутое окно не рисует кадры: таймер всё равно доведёт персонажа до места.
      setTimeout(end, ms + 250);
      const frame = (t: number) => {
        if (over) return;
        start ??= t;
        const k = Math.min(1, (t - start) / ms);
        this.#x = sx + (x - sx) * k; this.#y = sy + (y - sy) * k;
        this.#place();
        if (k < 1) requestAnimationFrame(frame); else end();
      };
      requestAnimationFrame(frame);
    });
  }
  async toBoss() {
    this.#away = true;
    this.pose('walk');
    await this.#go(this.#seat + 100, 236);
    byId('front').append(this.#g);
    await this.#go(this.#seat + 100, 310);
    await this.#go(...this.#visit);
    this.pose('');
  }
  async toDesk() {
    this.pose('walk');
    await this.#go(this.#seat + 100, 310);
    await this.#go(this.#seat + 100, 236);
    byId('back').append(this.#g);
    await this.#go(this.#seat, 236);
    this.#away = false; this.#x = this.#seat; this.#place(); // пока шёл, столы могли переставить
    this.pose('');
  }
}
