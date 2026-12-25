// Твой стол: ноутбук, лампа, стопка ответов, кофе и ты сам.
import { HAIR_COLORS, SHIRTS, type Me } from '../shared/me.ts';
import type { AgentId } from '../shared/types.ts';

/** ask: агент ждёт решения; type: человек пишет задание; coffee: агенты работают, ждём; rest: заданий нет. */
export type Mood = 'ask' | 'type' | 'coffee' | 'rest';
export interface Line { id: AgentId; name: string; color: string; state: 'ask' | 'work' | 'free' }

const HAIR: Record<Me['hair'], string> = {
  short: '<circle cx="500" cy="437" r="25"/>',
  long: '<path d="M475 437a25 25 0 0 1 50 0q0 28 5 44h-60q5-16 5-44z"/>',
  bun: '<circle cx="500" cy="437" r="25"/><circle cx="500" cy="411" r="11"/>',
  curly: '<circle cx="500" cy="437" r="24"/><circle cx="480" cy="426" r="11"/><circle cx="494" cy="416" r="11"/><circle cx="510" cy="417" r="11"/><circle cx="521" cy="428" r="11"/><circle cx="477" cy="442" r="10"/><circle cx="523" cy="444" r="10"/><circle cx="488" cy="457" r="10"/><circle cx="511" cy="457" r="10"/>',
  none: '',
};
const SKIN = '#e9b48c', FONT = 'font-family="Rubik Variable,sans-serif"';
const MARKUP = `
<g class="lamp"><path class="beam" d="M352 388L322 424H398L370 380z" fill="#ffd84a" opacity=".75"/><rect x="326" y="418" width="32" height="6" rx="3" fill="#14204a"/><path d="M342 418L334 388L354 370" fill="none" stroke="#14204a" stroke-width="5" stroke-linejoin="round"/><path class="shade" d="M350 358L376 376L354 394z" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></g>
<rect x="433" y="350" width="134" height="68" rx="6" fill="#dfe5fa" stroke="#14204a" stroke-width="3"/><g class="screen"></g><rect x="424" y="417" width="152" height="8" rx="4" fill="#8b97c9"/>
<rect x="310" y="424" width="380" height="20" rx="5" fill="var(--desk)"/><rect x="322" y="444" width="356" height="56" fill="#14204a"/>
<g class="pile"><g class="sheets"></g><g class="count"><circle cx="652" cy="388" r="12" fill="#d93a2b" stroke="#fff" stroke-width="2"/><text x="652" y="393" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" ${FONT}></text></g></g>
<rect x="328" y="454" width="88" height="28" rx="4" fill="#fff"/><text class="plate" x="372" text-anchor="middle" font-weight="700" fill="#14204a" ${FONT}></text>
<g class="mug"><g class="cup"><path d="M591 406q11 5 0 13" fill="none" stroke="#fff" stroke-width="4"/><rect x="567" y="400" width="25" height="26" rx="4" fill="#fff" stroke="#14204a" stroke-width="2"/><path d="M568 409h23" stroke="#d93a2b" stroke-width="5"/></g><path class="steam" d="M575 395q-4-6 0-12M584 395q-4-6 0-12" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></g>
<g class="left"><path d="M428 482V436" stroke-width="16" stroke-linecap="round" class="sleeve"/><circle cx="428" cy="428" r="8" fill="${SKIN}"/></g>
<g class="right"><path d="M572 482V438" stroke-width="16" stroke-linecap="round" class="sleeve"/><circle cx="572" cy="430" r="8" fill="${SKIN}"/></g>
<path class="sleeve" d="M470 478L428 484M530 478L572 484" stroke-width="16" stroke-linecap="round"/>
<path class="shirt" d="M454 500q2-42 46-42t46 42z"/>
<g class="head"><rect x="491" y="452" width="18" height="14" rx="5" fill="${SKIN}"/><circle cx="475" cy="440" r="5" fill="${SKIN}"/><circle cx="525" cy="440" r="5" fill="${SKIN}"/><circle cx="500" cy="437" r="24" fill="${SKIN}"/><g class="hair"></g></g>`;

const NS = 'http://www.w3.org/2000/svg';
const node = (tag: string, attrs: Record<string, string | number>, text = '') => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  n.textContent = text;
  return n;
};

export class Boss {
  readonly #g: SVGGElement;
  #drawn = '';

  constructor(place: SVGElement) {
    this.#g = document.createElementNS(NS, 'g');
    this.#g.innerHTML = MARKUP; // только постоянная разметка из этого файла
    place.append(this.#g);
    this.mood('rest'); this.pile(0);
  }
  #find(selector: string) { return this.#g.querySelector<SVGElement>(selector)!; }

  look(me: Me) {
    const plate = this.#find('.plate'), name = me.name || 'Ты', size = Math.min(17, 78 / (0.64 * [...name].length));
    plate.textContent = name;
    plate.setAttribute('font-size', size.toFixed(1)); plate.setAttribute('y', (468 + size * 0.35).toFixed(1));
    const shirt = SHIRTS[me.shirt][1];
    this.#find('.shirt').setAttribute('fill', shirt);
    for (const s of this.#g.querySelectorAll('.sleeve')) { s.setAttribute('stroke', shirt); s.setAttribute('fill', 'none'); }
    this.#find('.hair').innerHTML = HAIR[me.hair];
    this.#find('.hair').setAttribute('fill', HAIR_COLORS[me.hairColor][1]);
  }

  /** x: где сидит агент с вопросом. К нему поворачивается голова. */
  mood(mood: Mood, x = 500) {
    const side = mood !== 'ask' ? '' : x < 480 ? ' to-left' : x > 520 ? ' to-right' : '';
    const name = `boss ${mood}${side}`;
    if (this.#g.getAttribute('class') !== name) this.#g.setAttribute('class', name);
  }

  /** На экране ноутбука: кто из агентов чем занят. Процентов программы не сообщают, поэтому полоска просто движется. */
  screen(lines: Line[]) {
    const key = lines.map((l) => l.id + l.state).join();
    if (key === this.#drawn) return; // не перезапускаем движение без причины
    this.#drawn = key;
    const top = 384 - (lines.length * 15) / 2;
    this.#find('.screen').replaceChildren(...lines.flatMap((l, i) => {
      const y = top + i * 15, color = l.state === 'ask' ? '#d93a2b' : l.color;
      return [node('circle', { cx: 443, cy: y, r: 3.5, fill: l.color }), node('text', { x: 451, y: y + 4, 'font-size': 11, 'font-weight': 500, fill: '#14204a', 'font-family': 'Rubik Variable,sans-serif' }, l.name),
        node('rect', { x: 496, y: y - 3, width: 62, height: 6, rx: 3, fill: '#fff' }),
        ...(l.state === 'free' ? [] : [node('rect', { x: 496, y: y - 3, width: 62, height: 6, rx: 3, fill: color, class: l.state === 'work' ? 'bar' : '' })])];
    }));
  }

  /** Стопка растёт до восьми листов, дальше меняется только число. */
  pile(count: number) {
    this.#find('.sheets').replaceChildren(...Array.from({ length: Math.min(count, 8) }, (_, i) =>
      node('rect', { x: 602 + [0, 3, -1, 2][i % 4]!, y: 419 - i * 5, width: 44, height: 5, fill: '#fff', stroke: '#14204a', 'stroke-width': 1.5 })));
    this.#find('.count').setAttribute('visibility', count ? 'visible' : 'hidden');
    this.#find('.count').setAttribute('transform', `translate(0 ${(8 - Math.min(count, 8)) * 4})`);
    this.#find('.count text').textContent = count > 99 ? '99' : String(count);
    const pile = this.#find('.pile');
    if (!count) { for (const a of ['role', 'tabindex', 'aria-label']) pile.removeAttribute(a); return; }
    pile.setAttribute('role', 'button'); pile.setAttribute('tabindex', '0'); pile.setAttribute('aria-label', `Готовых ответов: ${count}. Показать`);
  }
  onpile(open: () => void) {
    const pile = this.#find('.pile');
    const go = () => { if (pile.hasAttribute('role')) open(); };
    pile.addEventListener('click', go);
    pile.addEventListener('keydown', (e) => { const { key } = e as KeyboardEvent; if (key === 'Enter' || key === ' ') { e.preventDefault(); go(); } });
  }
}
