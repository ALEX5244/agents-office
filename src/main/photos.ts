import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NAME = /^[0-9a-f-]{36}\.(png|jpg|webp)$/;
const MAX = 30_000_000, AT_ONCE = 8;
export const PHOTO_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
export const photoType = (path: string) => PHOTO_TYPES[path.split('.').pop()!] ?? 'image/png';

/** Смотрим на содержимое, а не на имя файла. */
export function kindOf(data: Uint8Array): string | null {
  const head = Buffer.from(data.subarray(0, 12));
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  return head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
}

/** Фото к заданиям и картинки агентов. Лежат в папке данных приложения, имена выдаёт только оно само. */
export class Photos {
  readonly #dir: string;
  constructor(dir: string) { this.#dir = dir; mkdirSync(dir, { recursive: true, mode: 0o700 }); }

  path(name: unknown): string | null {
    if (typeof name !== 'string' || !NAME.test(name)) return null;
    const path = join(this.#dir, name);
    return existsSync(path) ? path : null;
  }
  save(data: Uint8Array): string {
    const kind = data.length <= MAX ? kindOf(data) : null;
    if (!kind) throw new Error('Это не похоже на фото, или файл слишком большой.');
    const name = `${randomUUID()}.${kind}`;
    writeFileSync(join(this.#dir, name), data, { mode: 0o600 });
    return name;
  }
  /** Забирает копии картинок, которые программа агента создала за это задание. */
  adopt(files: string[]): string[] {
    return files.slice(0, AT_ONCE).flatMap((file) => { try { return [this.save(readFileSync(file))]; } catch { return []; } });
  }
  copyTo(name: string, target: string) { const from = this.path(name); if (!from) throw new Error('Картинка не найдена.'); copyFileSync(from, target); }
  /** Удаляет то, на что больше не ссылается ни одно задание. */
  keep(used: Iterable<string>) {
    const names = new Set(used);
    for (const name of readdirSync(this.#dir)) if (!names.has(name)) rmSync(join(this.#dir, name), { force: true });
  }
  /** Снимки iPhone (HEIC) и другие редкие форматы переводит в JPEG программа самой macOS. */
  async convert(data: Uint8Array): Promise<Uint8Array> {
    if (data.length > MAX * 2) throw new Error('Файл слишком большой.');
    const base = join(this.#dir, randomUUID()), out = `${base}.out.jpg`;
    writeFileSync(base, data, { mode: 0o600 });
    try {
      await new Promise<void>((resolve, reject) => { execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', base, '--out', out], { timeout: 30_000 }, (error) => (error ? reject(error) : resolve())); });
      return readFileSync(out);
    } finally { rmSync(base, { force: true }); rmSync(out, { force: true }); }
  }
}

/** Картинки в папке программы агента, появившиеся после начала задания. Другие файлы не открываем. */
export function freshPictures(dir: string, since: number): string[] {
  try {
    return readdirSync(dir).filter((name) => !name.startsWith('.') && /\.(png|jpe?g|webp)$/i.test(name)).map((name) => join(dir, name))
      .filter((path) => { const s = lstatSync(path); return s.isFile() && s.mtimeMs >= since - 1000; })
      .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
  } catch { return []; }
}
