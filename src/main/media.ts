import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, open, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, join } from 'node:path';
import type { Media, Montage } from '../shared/montage.ts';
import { capture, runProcess, type RunningProcess } from './agents/process.ts';
import { jsonLines } from './ndjson.ts';

const NAME = /^[0-9a-f-]{36}\.(mov|mp4|m4v|mp3|m4a|wav|aif|aiff|aac)$/;
const MAX = 20_000_000_000;
const TYPES: Record<string, string> = { mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4' };

/** Видео и музыка к заданиям и готовые ролики. Исходный файл человека не меняем: работаем с копией. */
export class MediaStore {
  readonly #dir: string; readonly #program: string; readonly #env: () => Record<string, string>;
  #adding = 0;
  #job: { run?: RunningProcess; stopped: boolean } | null = null;
  constructor(dir: string, program: string, env: () => Record<string, string>) { this.#dir = dir; this.#program = program; this.#env = env; mkdirSync(dir, { recursive: true, mode: 0o700 }); }

  path(name: unknown): string | null {
    if (typeof name !== 'string' || !NAME.test(name)) return null;
    const path = join(this.#dir, name);
    return existsSync(path) ? path : null;
  }
  info(name: unknown): Media | null {
    const path = this.path(name);
    try { return path ? JSON.parse(readFileSync(`${path}.json`, 'utf8')) as Media : null; } catch { return null; }
  }
  async add(from: string): Promise<Media> {
    const name = `${randomUUID()}${extname(from).toLowerCase()}`, path = join(this.#dir, name);
    if (!NAME.test(name)) throw new Error('Такой вид файла не подходит. Подойдут MOV, MP4, M4V, MP3, M4A, WAV и AIFF.');
    this.#adding++;
    try {
      const s = await stat(from);
      if (!s.isFile() || s.size > MAX) throw new Error('Файл слишком большой: можно до 20 ГБ.');
      // На том же диске macOS делает мгновенную копию, которая почти не занимает места.
      await copyFile(from, path, constants.COPYFILE_FICLONE);
      return await this.#remember(name, basename(from));
    } catch (error) { this.#drop(name); throw error; } finally { this.#adding--; }
  }
  async #remember(name: string, title: string): Promise<Media> {
    const p = await capture({ file: this.#program, args: ['probe', join(this.#dir, name)], cwd: this.#dir, env: this.#env() }, 60_000);
    let seen: { seconds: number; sound: boolean; video: boolean; width?: number; height?: number };
    try { if (p.code !== 0) throw new Error(); seen = JSON.parse(p.stdout) as typeof seen; } catch { throw new Error('macOS не может открыть этот файл как видео или музыку.'); }
    const media: Media = {
      name, title: title.replace(/[\p{C}\p{Zl}\p{Zp}«»<>]/gu, ' ').trim().slice(0, 80) || 'файл', kind: seen.video ? 'video' : 'music', seconds: seen.seconds, sound: seen.sound,
      ...(seen.video ? { width: seen.width, height: seen.height } : {}),
    };
    writeFileSync(join(this.#dir, `${name}.json`), JSON.stringify(media), { mode: 0o600 });
    return media;
  }
  /** Вместе со сведениями и временным файлом, который macOS оставляет после прерванной записи. */
  #drop(name: string) { for (const file of readdirSync(this.#dir)) if (file.startsWith(name)) rmSync(join(this.#dir, file), { force: true }); }
  get busy() { return !!this.#job || this.#adding > 0; }

  /** Собирает ролик по проверенному плану. null: человек отменил. */
  async make(m: Montage, photo: (name: string) => string | null, progress: (share: number) => void): Promise<Media | null> {
    if (this.#job) throw new Error('Уже собирается другой ролик. Дождись его.');
    const file = (name: string, isPhoto = false) => { const p = isPhoto ? photo(name) : this.path(name); if (!p) throw new Error('Одного из файлов для ролика больше нет. Приложи его заново.'); return p; };
    const name = `${randomUUID()}.mp4`, out = join(this.#dir, name);
    const plan = {
      out, width: m.width, height: m.height, crop: m.crop, fade: m.fade, titles: m.titles,
      clips: m.clips.map((c) => ({ path: file(c.name, c.photo), photo: c.photo, from: c.from, length: c.length, speed: c.speed, mute: c.mute })),
      ...(m.music ? { music: { path: file(m.music.name), volume: m.music.volume } } : {}),
    };
    const job: { run?: RunningProcess; stopped: boolean } = { stopped: false };
    this.#job = job;
    let ok = false, finished = false;
    try {
      const lines = jsonLines((v) => { const e = v as { progress?: number; done?: boolean }; if (typeof e.progress === 'number') progress(e.progress); if (e.done) finished = true; });
      job.run = runProcess({ file: this.#program, args: ['make'], cwd: this.#dir, env: this.#env(), input: JSON.stringify(plan), onStdout: lines.push });
      const result = await job.run.done;
      lines.end();
      if (job.stopped) return null;
      if (result.code !== 0 || !finished) throw new Error(`Ролик не собрался${result.stderr ? `: ${result.stderr.slice(0, 300)}` : '.'}`);
      const media = await this.#remember(name, 'Ролик.mp4');
      ok = true;
      return media;
    } finally { this.#job = null; if (!ok) this.#drop(name); }
  }
  async stop() { if (this.#job) { this.#job.stopped = true; await this.#job.run?.stop(); } }
  copyTo(name: string, target: string) { const from = this.path(name); if (!from) throw new Error('Ролик не найден.'); copyFileSync(from, target, constants.COPYFILE_FICLONE); }
  drop(name: string) { if (NAME.test(name)) this.#drop(name); }
  /** Удаляет то, на что больше не ссылается ни одно задание. */
  keep(used: Iterable<string>) {
    if (this.busy) return;
    const names = new Set(used);
    for (const name of readdirSync(this.#dir)) if (!names.has(name.replace(/\.json$/, ''))) rmSync(join(this.#dir, name), { force: true });
  }
  /** Отдаёт ролик окну частями: проигрыватель просит нужный кусок, большой файл не грузится в память. */
  async respond(request: Request): Promise<Response> {
    const path = this.path(new URL(request.url).pathname.slice(1)), type = path && TYPES[path.split('.').pop()!];
    if (!path || !type) return new Response(null, { status: 404 });
    const size = statSync(path).size, m = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
    const from = m ? Number(m[1]) : 0;
    if (from >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    const to = Math.min(m?.[2] ? Number(m[2]) : size - 1, from + 4_000_000 - 1, size - 1), data = Buffer.alloc(Math.max(0, to - from + 1));
    const file = await open(path);
    try { await file.read(data, 0, data.length, from); } finally { await file.close(); }
    return new Response(data, { status: 206, headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(data.length), 'content-range': `bytes ${from}-${to}/${size}` } });
  }
}
