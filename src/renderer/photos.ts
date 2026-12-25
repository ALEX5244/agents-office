import type { OfficeApi } from '../shared/types.ts';
import { splitLinks } from '../shared/links.ts';
import { clock, type Media } from '../shared/montage.ts';
import { $, button, el } from './dom.ts';

/** Ответ показываем как текст. Адреса сайтов становятся ссылками, HTML из ответа не выполняется. */
export function fillText(node: HTMLElement, text: string, open: (url: string) => void) {
  node.replaceChildren(...splitLinks(text).map((piece) => (typeof piece === 'string' ? piece
    : el('a', { href: piece.url, title: `Открыть в браузере: ${piece.url}`, textContent: piece.text, onclick: (e: Event) => { e.preventDefault(); open(piece.url); } }))));
}

const urls = new Map<string, Promise<string | null>>();
function source(office: OfficeApi, name: string) {
  let url = urls.get(name);
  if (!url) {
    url = office.photo(name).then((p) => (p ? URL.createObjectURL(new Blob([p.data as BlobPart], { type: p.type })) : null));
    urls.set(name, url);
  }
  return url;
}

function look(office: OfficeApi, name: string, alt: string, src: string) {
  const box = el('dialog', { className: 'look', ariaLabel: alt }, el('img', { src, alt }),
    el('div', { className: 'row' }, button('Сохранить…', () => void office.savePhoto(name)), button('Закрыть', () => box.close())));
  box.onclose = () => box.remove();
  box.onclick = (e: MouseEvent) => { if (e.target === box) box.close(); };
  document.body.append(box);
  box.showModal();
}

/** Ряд картинок. Нажатие открывает крупно. */
export function gallery(office: OfficeApi, names: string[] | undefined, alt: string, small = false): HTMLElement[] {
  if (!names?.length) return [];
  return [el('div', { className: small ? 'pics small' : 'pics' }, ...names.map((name) => {
    const img = el('img', { alt }), b = el('button', { type: 'button', ariaLabel: `${alt}: открыть крупно`, disabled: true }, img);
    void source(office, name).then((src) => {
      if (!src) return b.replaceWith(el('small', { textContent: 'картинка удалена' }));
      img.src = src; b.disabled = false; b.onclick = () => look(office, name, alt, src);
    });
    return b;
  }))];
}

/** Приложенные видео и музыка: название и длина. */
export const mediaChip = (m: Media, ...more: HTMLElement[]) => el('span', { className: 'clip' }, `${m.kind === 'video' ? 'Видео' : 'Музыка'}: ${m.title}, ${clock(m.seconds)}`, ...more);
const isMedia = (file: File) => /^(video|audio)\//.test(file.type) || /\.(mov|mp4|m4v|mp3|m4a|wav|aiff?|aac|mkv|avi|webm)$/i.test(file.name);

const MAX = 5, SIDE = 2000;
/** Уменьшает фото и поворачивает как надо. Заодно пропадают скрытые данные снимка, например место съёмки. */
async function prepare(office: OfficeApi, file: File): Promise<Uint8Array> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { bitmap = await createImageBitmap(new Blob([await office.convertPhoto(new Uint8Array(await file.arrayBuffer())) as BlobPart])); }
  const scale = Math.min(1, SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
  const draw = canvas.getContext('2d')!;
  draw.fillStyle = '#fff'; draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error();
  return new Uint8Array(await blob.arrayBuffer());
}

/** Фото, видео и музыка, которые уйдут со следующим заданием: кнопкой, вставкой из буфера или перетаскиванием. */
export class Attach {
  names: string[] = [];
  media: Media[] = [];
  /** Сколько файлов ещё готовится: раньше времени задание не отправляем. */
  loading = 0;
  readonly #office: OfficeApi;
  readonly #say: (problem?: string) => void;
  constructor(office: OfficeApi, say: (problem?: string) => void) {
    this.#office = office; this.#say = say;
    const pick = $<HTMLInputElement>('photofile');
    $('photoadd').onclick = () => pick.click();
    pick.onchange = () => { void this.#add([...pick.files ?? []]); pick.value = ''; };
    $('t').onpaste = (e: ClipboardEvent) => {
      const files = [...e.clipboardData?.files ?? []];
      if (files.length && !e.clipboardData?.getData('text/plain')) { e.preventDefault(); void this.#add(files); }
    };
    const over = (on: boolean) => $('f').classList.toggle('drop', on);
    document.ondragover = (e) => { e.preventDefault(); over(!!e.dataTransfer?.types.includes('Files')); };
    document.ondragleave = (e) => { if (!e.relatedTarget) over(false); };
    document.ondrop = (e) => {
      over(false);
      const files = [...e.dataTransfer?.files ?? []];
      if (files.length) { e.preventDefault(); void this.#add(files); }
    };
  }
  async #add(files: File[]) {
    let problem = '';
    for (const file of files) {
      if (isMedia(file)) {
        if (this.media.length + this.loading >= MAX) { problem = `К заданию можно приложить не больше ${MAX} видео и музыки.`; break; }
        this.loading++; this.#say();
        const added = await this.#office.addMedia(file).catch(() => ({ error: 'Не получилось.' }));
        if ('error' in added) problem = `Файл «${file.name}» не приложен. ${added.error}`; else this.media.push(added);
        this.loading--; this.#draw();
        continue;
      }
      if (this.names.length + this.loading >= MAX) { problem = `К заданию можно приложить не больше ${MAX} фото.`; break; }
      this.loading++; this.#say();
      try { this.names.push(await this.#office.addPhoto(await prepare(this.#office, file))); }
      catch { problem = `Файл «${file.name}» не получилось открыть как фото.`; }
      this.loading--;
      this.#draw();
    }
    this.#say(problem || undefined);
  }
  /** Забрать для отправки. */
  take() { const taken = { photos: this.names, media: this.media }; this.names = []; this.media = []; this.#draw(); return taken; }
  /** Имена всего приложенного, но не отправленного. */
  held() { return [...this.names, ...this.media.map((m) => m.name)]; }
  #draw() {
    $('photos').hidden = !this.names.length && !this.media.length;
    // Иначе в невысоком окне приложенное прячется под полосой с кнопкой.
    if (!$('photos').hidden) requestAnimationFrame(() => $('photos').scrollIntoView({ block: 'nearest' }));
    $('photos').replaceChildren(...this.names.map((name) => el('div', { className: 'pic' }, ...gallery(this.#office, [name], 'Фото к заданию', true),
      el('button', { type: 'button', className: 'drop1', textContent: '×', ariaLabel: 'Убрать фото', onclick: () => { this.names = this.names.filter((n) => n !== name); this.#draw(); this.#say(); } }))),
    ...this.media.map((m) => mediaChip(m, el('button', { type: 'button', textContent: '×', ariaLabel: `Убрать ${m.title}`, onclick: () => { this.media = this.media.filter((x) => x !== m); this.#draw(); this.#say(); } }))));
  }
}
