/** Рисование кодом: агент без своего генератора картинок пишет SVG, а приложение превращает его в обычную картинку. */
const OPEN = '<<<РИСУНОК', CLOSE = 'РИСУНОК>>>';
/** Только с начала строки: упоминание посреди текста это не рисунок. */
const BEGIN = /(?<=^[ \t]*)<<<РИСУНОК/m;
const MAX = 500_000, AT_ONCE = 4;
/** Длинная сторона поля, в котором агент рисует поверх фото. */
export const FIELD = 1000;

export const DRAWING_RULES = `Встроенного генератора картинок у тебя нет, но рисовать ты можешь кодом SVG, и приложение само превратит его в картинку. Если просят нарисовать, дорисовать, сделать логотип, открытку, аватарку или другую картинку, не отказывайся и не отправляй к другим программам: нарисуй. Ответ начни с одной-двух фраз о том, что получилось, без самого кода, а потом дай рисунок точно в таком виде:
${OPEN}
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">…</svg>
${CLOSE}
Всё в одном корректном SVG: без скриптов, анимации, внешних ссылок и шрифтов из интернета. Фон рисуй сам, если не просят прозрачный. Прорабатывай детали и проверяй, что части стоят на своих местах и ничего не обрезано. Вариантов может быть несколько, не больше ${AT_ONCE}, каждый в своём блоке. Чтобы дорисовать поверх приложенного фото, положи его первым слоем: <image href="фото 1" x="0" y="0" width="…" height="…"/>, приложение подставит сам файл; не перерисовывай его заново. Файлов для этого не создавай. Реалистичную фотографию так не сделать: если просят именно её, скажи об этом и предложи рисованный вариант.`;

/** Номера и размеры приложенных фото: без них агент не попадёт в нужное место. */
export const photoFields = (list: { label: string; note: string; width: number; height: number }[]) => (list.length
  ? `Фото для рисования (размер это поле viewBox, на которое фото ложится целиком):\n${list.map((p) => `- ${p.label}: ${p.width}×${p.height}, ${p.note}`).join('\n')}` : '');

export function fieldOf(width: number, height: number) {
  const k = FIELD / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

export interface Drawing { svg: string; width: number; height: number; /** Какие фото вставить: «фото 1». */ photos: string[] }
class Bad extends Error {}

/** Достаёт рисунки из ответа. Код человеку не показываем. */
export function readDrawings(answer: string): { text: string; drawings: Drawing[]; problem?: string } {
  const drawings: Drawing[] = [];
  let text = '', rest = answer, problem: string | undefined;
  for (;;) {
    const start = rest.search(BEGIN);
    if (start < 0) { text += rest; break; }
    text += rest.slice(0, start);
    const end = rest.indexOf(CLOSE, start);
    try {
      if (end < 0) throw new Bad('он оборвался на середине');
      if (drawings.length < AT_ONCE) drawings.push(check(rest.slice(start + OPEN.length, end)));
    } catch (error) {
      if (!(error instanceof Bad)) throw error;
      problem = error.message;
    }
    if (end < 0) break;
    rest = rest.slice(end + CLOSE.length);
  }
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), drawings, ...(problem ? { problem } : {}) };
}

const PHOTO = /((?:xlink:)?href\s*=\s*)(["'])\s*фото\s*(\d+)\s*\2/gi;
function check(raw: string): Drawing {
  if (raw.length > MAX) throw new Bad('он слишком большой');
  // Сущности XML умеют раздуваться до бесконечности, а рисунку они не нужны.
  if (/<!ENTITY/i.test(raw)) throw new Bad('в нём есть запрещённый код');
  const from = raw.search(/<svg[\s>]/i), to = raw.toLowerCase().lastIndexOf('</svg>');
  if (from < 0 || to < from) throw new Bad('в нём нет картинки');
  const svg = raw.slice(from, to + 6), root = /^<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(svg)?.[0];
  if (!root) throw new Bad('он записан с ошибкой');
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(root)?.slice(1).find((x) => x !== undefined);
  const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const width = box?.[2] ?? parseFloat(attr('width') ?? ''), height = box?.[3] ?? parseFloat(attr('height') ?? '');
  if (!(width > 0 && height > 0 && Number.isFinite(width / height)) || (box && (box.length !== 4 || !box.every(Number.isFinite)))) throw new Bad('у него не указан размер');
  if (width / height > 10 || height / width > 10) throw new Bad('он слишком вытянутый');
  let head = root.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
  if (!box) head = head.replace(/^<svg/i, `<svg viewBox="0 0 ${width} ${height}"`);
  if (!attr('xmlns')) head = head.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (/xlink:/.test(svg) && !attr('xmlns:xlink')) head = head.replace(/^<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  const body = svg.slice(root.length);
  return { svg: head + body, width, height, photos: [...new Set([...body.matchAll(PHOTO)].map((m) => `фото ${Number(m[3])}`))] };
}

/** Подставляет размер готовой картинки и сами фото. */
export function fill(d: Drawing, long: number, photo: (label: string) => string): string {
  const k = long / Math.max(d.width, d.height);
  return d.svg.replace(/^<svg/i, `<svg width="${Math.round(d.width * k)}" height="${Math.round(d.height * k)}"`)
    .replace(PHOTO, (_all, name: string, _q, n: string) => `${name}"${photo(`фото ${Number(n)}`)}"`);
}
