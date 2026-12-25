import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { AgentId, ChangedFile, ChangeResult, ChangeSet, EditStatus, PendingChange } from '../shared/types.ts';
import { git, gitProblem, type GitResult } from './git.ts';

/** Отдельная копия проекта для одного задания. */
export interface Copy {
  id: string; agent: AgentId; task: string;
  /** Выбранная папка, корень её git и путь папки внутри него («» или «папка/»). */
  project: string; repo: string; prefix: string;
  /** Копия, её служебная папка git, папка агента внутри копии. */
  dir: string; gitDir: string; cwd: string;
  branch: string; base: string;
}
interface Saved extends Copy { ready?: { answer: string; model: string } }

const MAX_FILES = 200, MAX_PATCH = 100_000;
const fail = (what: string, r: GitResult) => new Error(`${what}${r.err ? `: ${r.err.slice(0, 300)}` : ''}`);
const lines = (z: string) => z.split('\0').filter(Boolean);

export class Changes {
  readonly #root: string; readonly #file: string;
  #saved: Saved[] = [];
  #tail: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.#root = join(realpathSync.native(dataDir), 'copies');
    this.#file = join(dataDir, 'changes.json');
    try {
      const saved = JSON.parse(readFileSync(this.#file, 'utf8')) as unknown;
      // Удаляем и меняем только то, что лежит в нашей папке копий.
      if (Array.isArray(saved)) this.#saved = (saved as Saved[]).filter((s) => /^[\w-]+$/.test(s?.id) && s.dir === join(this.#root, s.id));
    } catch { /* файла ещё нет */ }
  }

  /** Операции git идут строго по одной: одновременные агенты не мешают друг другу. */
  #lock<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(work, work);
    this.#tail = next.catch(() => {});
    return next;
  }
  /** Дождаться начатых операций, чтобы выход из приложения не оборвал их. */
  async idle() { let seen; do { seen = this.#tail; await seen; } while (seen !== this.#tail); }

  #save() {
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#saved, null, 2), { mode: 0o600 });
    renameSync(`${this.#file}.tmp`, this.#file);
  }
  #inCopy(c: Copy, args: string[]) {
    // Служебные папки называем сами и ничего не читаем из копии: агент мог подложить туда свой .git.
    return git(c.cwd, args, { GIT_DIR: c.gitDir, GIT_WORK_TREE: c.dir });
  }

  async #place(project: string): Promise<{ repo: string; prefix: string } | null> {
    const top = await git(project, ['rev-parse', '--show-toplevel', '--show-prefix']);
    if (top.code) return null;
    const [repo = '', prefix = ''] = top.out.split('\n');
    // Папка может лежать внутри чужого git, который о ней не знает. Тогда своей истории у неё нет.
    const known = await git(repo, ['ls-tree', 'HEAD', '--', ...(prefix ? [prefix.replace(/\/$/, '')] : [])]);
    return known.code || (prefix && !known.out) ? null : { repo, prefix };
  }

  /** Можно ли давать правки в этой папке и что в копию не попадёт. */
  status(project: string): Promise<EditStatus> {
    return this.#lock(async () => {
      const problem = await gitProblem();
      if (problem) return { state: 'unavailable', message: problem };
      if (!await this.#place(project)) return { state: 'no-git' };
      const dirty = await git(project, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.']);
      if (dirty.code) return { state: 'unavailable', message: fail('Git не смог проверить папку', dirty).message };
      return { state: 'ready', dirty: lines(dirty.out).map((line) => line.slice(3)) };
    });
  }

  /** Только по кнопке человека: создаёт git и сохраняет текущее состояние папки. */
  initGit(project: string): Promise<ChangeResult> {
    return this.#lock(async () => {
      if (await this.#place(project)) return { ok: true, message: 'Git в этой папке уже есть.' };
      const own = existsSync(join(project, '.git'));
      if (!own) {
        const init = await git(project, ['init', '-q', '-b', 'main']);
        if (init.code) return { ok: false, message: fail('Не удалось создать git', init).message };
        // Список исключений лежит внутри .git, файлы проекта не меняются.
        writeFileSync(join(project, '.git/info/exclude'), 'node_modules/\n.DS_Store\n.env\n.env.*\n');
      }
      const add = await git(project, ['add', '-A']);
      const commit = add.code ? add : await git(project, [...await this.#identity(project), 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'Начальное состояние']);
      return commit.code ? { ok: false, message: fail('Не удалось сохранить начальное состояние', commit).message }
        : { ok: true, message: 'Git создан, текущее состояние папки сохранено.' };
    });
  }

  async #identity(cwd: string): Promise<string[]> {
    const known = await git(cwd, ['var', 'GIT_COMMITTER_IDENT']);
    const email = await git(cwd, ['config', 'user.email']);
    return known.code || email.code ? ['-c', 'user.name=Офис агентов', '-c', 'user.email=office@localhost'] : [];
  }

  /** after: продолжить с готовых правок предыдущего звена цепочки. Сравниваем всё равно с проектом. */
  create(agent: AgentId, task: string, project: string, after?: string): Promise<Copy> {
    return this.#lock(async () => {
      const place = await this.#place(project);
      if (!place) throw new Error('В этой папке нет git, поэтому сделать копию для правок нельзя.');
      const head = await git(place.repo, ['rev-parse', '--verify', 'HEAD^{commit}']);
      if (head.code) throw fail('Не удалось прочитать историю проекта', head);
      const previous = after === undefined ? undefined : this.#saved.find((s) => s.id === after && s.ready && s.project === project);
      if (after !== undefined && !previous) throw new Error('Правки предыдущего агента уже приняты, отклонены или относятся к другой папке.');
      const id = `${agent}-${randomUUID().slice(0, 8)}`;
      const dir = join(this.#root, id);
      const copy: Copy = { id, agent, task, project, ...place, dir, gitDir: '', cwd: join(dir, place.prefix), branch: `office/${id}`, base: previous?.base ?? head.out.trim() };
      mkdirSync(this.#root, { recursive: true });
      this.#saved.push(copy);
      this.#save(); // записываем до создания: после сбоя копию будет кому убрать
      try {
        const add = await git(place.repo, ['worktree', 'add', '-q', '--lock', '--reason', 'Офис агентов', '-b', copy.branch, dir, previous ? `refs/heads/${previous.branch}` : copy.base]);
        if (add.code) throw fail('Не удалось сделать копию проекта', add);
        const gitDir = await git(dir, ['rev-parse', '--absolute-git-dir']);
        if (gitDir.code) throw fail('Не удалось сделать копию проекта', gitDir);
        copy.gitDir = gitDir.out.trim();
        // По этому файлу Codex находит основной проект и получает право его менять. Без файла копия ни с чем не связана.
        rmSync(join(dir, '.git'));
        this.#save();
        return copy;
      } catch (error) { await this.#remove(copy); throw error; }
    });
  }

  /** Агент закончил. null: он ничего не изменил, копия убрана. */
  finish(copy: Copy, answer: string, model: string, after?: string): Promise<ChangeSet | null> {
    return this.#lock(async () => {
      const add = await this.#inCopy(copy, ['add', '-A', '--', '.']);
      if (add.code) throw fail('Не удалось собрать правки', add);
      const tree = await this.#inCopy(copy, ['write-tree']);
      if (tree.code) throw fail('Не удалось собрать правки', tree);
      const baseTree = await git(copy.repo, ['rev-parse', `${copy.base}^{tree}`]);
      const set = await this.#describe(copy, tree.out.trim());
      if (tree.out === baseTree.out && !set.skipped.length) { await this.#remove(copy); await this.#replace(after); return null; }
      const commit = await this.#inCopy(copy, [...await this.#identity(copy.repo), 'commit-tree', tree.out.trim(), '-p', copy.base, '-m', `${copy.agent}: правки`]);
      const move = commit.code ? commit : await git(copy.repo, ['update-ref', `refs/heads/${copy.branch}`, commit.out.trim()]);
      if (move.code) throw fail('Не удалось сохранить правки', move);
      this.#saved.find((s) => s.id === copy.id)!.ready = { answer, model };
      this.#save();
      await this.#replace(after);
      return set;
    });
  }

  /** Новые правки включают прежние, поэтому прежние больше не нужны. */
  async #replace(after?: string) {
    const old = this.#saved.find((s) => s.id === after);
    if (old) await this.#remove(old);
  }

  async #describe(copy: Copy, to: string): Promise<ChangeSet> {
    const diff = (...args: string[]) => git(copy.repo, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', ...args.slice(0, -1), copy.base, to, '--', ...(args.at(-1) ? [args.at(-1)!] : [])]);
    const names = lines((await diff('--name-status', '-z', '')).out);
    const files: ChangedFile[] = [];
    for (let i = 0; i + 1 < names.length && files.length < MAX_FILES; i += 2) {
      const path = names[i + 1]!;
      const stat = (await diff('--numstat', '-z', path)).out.split('\t');
      const patch = (await diff('--unified=3', path)).out;
      const start = patch.indexOf('\n@@');
      files.push({
        path: path.startsWith(copy.prefix) ? path.slice(copy.prefix.length) : path,
        status: names[i] === 'A' ? 'added' : names[i] === 'D' ? 'deleted' : 'modified',
        added: Number(stat[0]) || 0, removed: Number(stat[1]) || 0,
        patch: stat[0] === '-' ? 'Двоичный файл: содержимое не показываем.' : start < 0 ? 'Содержимое пустое или изменились только свойства файла.'
          : patch.slice(start + 1, start + 1 + MAX_PATCH) + (patch.length - start > MAX_PATCH ? '\n… показано не полностью' : ''),
      });
    }
    // Копия новая, поэтому всё игнорируемое в ней создал агент. Человек должен знать, что в проект это не войдёт.
    const skipped = existsSync(copy.cwd) ? lines((await this.#inCopy(copy, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z', '--', '.'])).out) : [];
    return { id: copy.id, project: basename(copy.project), files, more: Math.max(0, names.length / 2 - files.length), skipped };
  }

  /** Ждут ли эти правки решения. */
  waiting(id?: string): boolean { return this.#saved.some((s) => s.id === id && !!s.ready); }

  /** Правки, которые ещё ждут решения. Недоделанные копии после сбоя убираются. */
  pending(): Promise<PendingChange[]> {
    return this.#lock(async () => {
      const out: PendingChange[] = [];
      for (const s of [...this.#saved]) {
        if (!s.ready) { if (!this.#active.has(s.id)) await this.#remove(s); continue; }
        if (!existsSync(s.repo)) continue; // проект на отключённом диске: подождём
        const tip = await git(s.repo, ['rev-parse', '--verify', `refs/heads/${s.branch}^{commit}`]);
        if (tip.code) { await this.#remove(s); continue; }
        out.push({ agent: s.agent, task: s.task, answer: s.ready.answer, model: s.ready.model, changes: await this.#describe(s, tip.out.trim()) });
      }
      return out;
    });
  }
  readonly #active = new Set<string>();
  /** Пока агент работает, его копию нельзя считать забытой. */
  setActive(copy: Copy, value: boolean) { if (value) this.#active.add(copy.id); else this.#active.delete(copy.id); }

  accept(id: string): Promise<ChangeResult> {
    return this.#lock(async () => {
      const s = this.#saved.find((x) => x.id === id && x.ready);
      if (!s) return { ok: false, message: 'Эти правки уже приняты или отклонены.' };
      const safe = 'Проект не изменён.';
      const head = await git(s.repo, ['rev-parse', '--verify', 'HEAD^{commit}']);
      if (head.code) return { ok: false, message: `${safe} Не удалось открыть его git. Возможно, папку перенесли или удалили.` };
      const from = head.out.trim();
      // Слияние считается в памяти git: файлы проекта при этом не трогаются.
      const merged = await git(s.repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', `--merge-base=${s.base}`, from, `refs/heads/${s.branch}`]);
      const [tree = '', ...conflicts] = lines(merged.out);
      if (merged.code === 1) {
        return { ok: false, message: `${safe} Конфликт: пока агент работал, в проекте поменялись те же места в файлах: ${[...new Set(conflicts)].join(', ')}. Можно отклонить эти правки и дать задание заново: агент увидит уже новую версию.` };
      }
      if (merged.code || !tree) return { ok: false, message: `${safe} ${fail('Git не смог соединить правки', merged).message}` };
      const same = (await git(s.repo, ['rev-parse', `${from}^{tree}`])).out.trim() === tree;
      if (!same) {
        const title = `${s.agent}: ${s.task.split('\n')[0]!.slice(0, 60)}`;
        const commit = await git(s.repo, [...await this.#identity(s.repo), 'commit-tree', tree, '-p', from, '-m', title]);
        if (commit.code) return { ok: false, message: `${safe} ${fail('Не удалось подготовить правки', commit).message}` };
        // Перемотка вперёд либо проходит целиком, либо не меняет ничего: чужие несохранённые правки git не затрёт.
        const apply = await git(s.repo, ['merge', '--ff-only', '--no-autostash', '-q', commit.out.trim()]);
        if (apply.code) {
          const busy = /would be overwritten/.test(apply.err);
          const files = apply.err.split('\n').filter((l) => l.startsWith('\t')).map((l) => l.trim()).join(', ');
          return { ok: false, message: busy
            ? `${safe} В нём есть твои несохранённые в git изменения в тех же файлах: ${files}. Сохрани или убери их и нажми «Принять» ещё раз.`
            : `${safe} ${fail('Git не смог применить правки', apply).message}` };
        }
      }
      await this.#remove(s);
      return { ok: true, message: same ? 'Принято. Точно такие же изменения уже были в проекте.' : 'Принято: изменения в проекте и сохранены в его git.' };
    });
  }

  reject(id: string): Promise<ChangeResult> {
    return this.#lock(async () => {
      const s = this.#saved.find((x) => x.id === id && x.ready);
      if (!s) return { ok: false, message: 'Эти правки уже приняты или отклонены.' };
      await this.#remove(s);
      return { ok: true, message: 'Отклонено: копия удалена, проект не изменился.' };
    });
  }
  /** Агент не закончил работу: копия не нужна. */
  discard(copy: Copy) { return this.#lock(() => this.#remove(copy)); }

  async #remove(copy: Copy) {
    // Ветку и папку создавали мы. Сам проект и его файлы здесь не участвуют.
    if (copy.dir !== join(this.#root, copy.id)) return;
    rmSync(copy.dir, { recursive: true, force: true });
    if (existsSync(copy.repo)) {
      // Убираем только свою служебную запись. Общая команда prune могла бы задеть чужие копии проекта.
      const common = await git(copy.repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
      if (!common.code) rmSync(join(common.out.trim(), 'worktrees', copy.id), { recursive: true, force: true });
      await git(copy.repo, ['branch', '-q', '-D', copy.branch]);
    }
    this.#saved = this.#saved.filter((s) => s.id !== copy.id);
    this.#save();
  }
}
