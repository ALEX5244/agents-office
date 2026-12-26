import { readFileSync } from 'node:fs';
import { BrowserWindow, session } from 'electron';
import { fill, type Drawing } from '../shared/drawing.ts';
import { photoType } from './photos.ts';

const PAGE = `data:text/html,${encodeURIComponent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:">')}`;
const LONG = 1600, LONG_PHOTO = 2400, WAIT = 20_000;
/** Выполняется в скрытом окне. SVG внутри <img> не запускает скриптов и ничего не загружает из сети. */
const DRAW = `async (src, max) => {
  const image = new Image(); image.src = src; await image.decode();
  const k = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(image.naturalWidth * k)); c.height = Math.max(1, Math.round(image.naturalHeight * k));
  c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
  return { width: c.width, height: c.height, url: c.toDataURL('image/png') };
}`;
interface Picture { width: number; height: number; url: string }
const dataUrl = (path: string) => `data:${photoType(path)};base64,${readFileSync(path).toString('base64')}`;

/** Скрытое окно без сети, доступа к файлам и к приложению. Живёт, пока идёт работа. */
async function withPage<T>(work: (draw: (src: string, max: number) => Promise<Picture>) => Promise<T>): Promise<T> {
  const own = session.fromPartition('painter');
  own.webRequest.onBeforeRequest((d, answer) => answer({ cancel: !d.url.startsWith('data:') }));
  const win = new BrowserWindow({ show: false, width: 100, height: 100, webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  try {
    await win.loadURL(PAGE);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return await work(async (src, max) => {
      let timer: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([
          win.webContents.executeJavaScript(`(${DRAW})(${JSON.stringify(src)}, ${max})`) as Promise<Picture>,
          new Promise<never>((_, reject) => { timer = setTimeout(() => { win.webContents.forcefullyCrashRenderer(); reject(new Error('слишком сложный рисунок')); }, WAIT); }),
        ]);
      } finally { clearTimeout(timer); }
    });
  } finally { win.destroy(); }
}

/** Размеры фото с учётом поворота. Непонятный файл пропускаем. */
export const measure = (paths: string[]) => withPage(async (draw) => {
  const sizes: ({ width: number; height: number } | null)[] = [];
  for (const path of paths) sizes.push(await draw(dataUrl(path), LONG).then(({ width, height }) => ({ width, height }), () => null));
  return sizes;
});

/** Превращает рисунки в PNG. Для неудачного вместо картинки причина. */
export const paint = (drawings: Drawing[], photo: (label: string) => string | null) => withPage(async (draw) => {
  const done: (Buffer | string)[] = [];
  for (const d of drawings) {
    const missing = d.photos.find((label) => !photo(label));
    if (missing) { done.push(`в нём указано ${missing}, а такого нет`); continue; }
    try {
      const ready = new Map<string, Picture>();
      for (const label of d.photos) ready.set(label, await draw(dataUrl(photo(label)!), LONG_PHOTO));
      const long = Math.max(LONG, ...[...ready.values()].map((p) => Math.max(p.width, p.height)));
      const made = await draw(`data:image/svg+xml;base64,${Buffer.from(fill(d, long, (label) => ready.get(label)!.url)).toString('base64')}`, long);
      done.push(Buffer.from(made.url.slice(made.url.indexOf(',') + 1), 'base64'));
    } catch (error) { done.push(/слишком сложный/.test(String(error)) ? 'он слишком сложный' : 'он записан с ошибкой'); if (/слишком сложный/.test(String(error))) break; }
  }
  return done;
});
