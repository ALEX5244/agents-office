import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AGENT_IDS, type AgentId, type ChangeResult, type OtherTool, type ToolDraft, type ToolPlan, type ToolState, type ToolsView } from '../shared/types.ts';
import type { ToolServer } from './agents/adapter.ts';
import { claudeServer } from './agents/claude.ts';
import { capture } from './agents/process.ts';
import { findProgram, isProgram } from './env.ts';
import { Keys, type Vault } from './setup.ts';

type Saved = ToolServer & { on: AgentId[] };
type Raw = Record<string, Record<string, any>>;
interface Context {
  /** Папка данных приложения. */
  dir: string; home: string; vault: Vault;
  env: () => Record<string, string>;
  program: (id: AgentId) => string | null;
}
const NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
const CONFIG: Record<AgentId, string> = { claude: '.claude.json', codex: '.codex/config.toml', gemini: '.gemini/config/mcp_config.json' };
const NAME = /^[a-z0-9]+([_-][a-z0-9]+)*$/i; // без «__»: этим знаком программы отделяют сервер от инструмента
/** Эти переменные меняют работу самой программы агента, поэтому ключ сервера так назвать нельзя. */
const RESERVED = /^(anthropic|claude|codex|openai|chatgpt|gemini|google|antigravity|agy|dyld|ld|node|electron|npm_config|office|xdg|git|ssl)_|^(path|home|user|logname|shell|tmpdir|lang|lc_.*|.*_proxy|bash_env|env|ifs|zdotdir|pythonpath|perl5.*|ruby.*)$/i;
const SECRET = /(key|token|secret|passw)[\w-]*[=:]\S|\b(sk|ghp|gho|xox[abp]|glpat)[-_]\w{8,}/i;

/** Делит строку на части, как Терминал, но ничего не подставляет и не выполняет. */
export function splitLine(line: string): string[] {
  const out: string[] = [];
  let word = '', open = false, quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = ''; else if (c === '\\' && quote === '"' && '"\\'.includes(line[i + 1] ?? ' ')) word += line[++i]; else word += c;
    } else if (c === '"' || c === "'") { quote = c; open = true; }
    else if (c === '\\' && i + 1 < line.length) { word += line[++i]; open = true; }
    else if (/\s/.test(c)) { if (word || open) out.push(word); word = ''; open = false; }
    else word += c;
  }
  if (quote) throw new Error('В команде не закрыта кавычка.');
  if (word || open) out.push(word);
  return out;
}
export const joinLine = (parts: string[]) => parts.map((p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`)).join(' ');

/** agy умеет хранить ключ сетевого сервера только открытым текстом. Поэтому такой сервер получает его от приложения на время задания, без записи в файл. */
const sessionOnly = (id: AgentId, s: ToolServer) => id === 'gemini' && s.kind === 'http' && s.keys.length > 0;

const what = (raw: Record<string, any>): Pick<ToolServer, 'kind' | 'command' | 'args' | 'url'> => {
  const t = raw.transport ?? raw, url = t.url ?? t.serverUrl;
  return typeof url === 'string' ? { kind: 'http', url } : { kind: 'stdio', command: String(t.command ?? ''), args: Array.isArray(t.args) ? t.args.map(String) : [] };
};
const isOff = (raw: Record<string, any>) => raw.enabled === false || raw.disabled === true;
const same = (s: ToolServer, raw: Record<string, any>) => { const w = what(raw); return s.kind === 'http' ? w.url === s.url : w.kind === 'stdio' && w.command === s.command && isDeepStrictEqual(w.args, s.args); };
/** Чужую запись описываем коротко: в аргументах и адресе могут быть ключи. */
const describe = (raw: Record<string, any>) => {
  const w = what(raw);
  if (w.kind === 'http') { try { return `адрес ${new URL(w.url!).host}`; } catch { return 'адрес в интернете'; } }
  return `программа ${w.command!.split('/').pop()}`;
};

export class Tools {
  #list: Saved[] = [];
  #turn: Promise<unknown> = Promise.resolve();
  readonly #c: Context; readonly #file: string; readonly #keys: Keys<string>;
  constructor(context: Context) {
    this.#c = context;
    this.#file = join(context.dir, 'tools.json');
    this.#keys = new Keys<string>(join(context.dir, 'tool-keys.json'), context.vault);
    try {
      const saved = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (Array.isArray(saved)) this.#list = saved.filter((s) => NAME.test(s?.name) && ['stdio', 'http'].includes(s.kind) && Array.isArray(s.keys) && Array.isArray(s.on));
    } catch { /* инструментов ещё нет */ }
  }
  #save() {
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#list, null, 2), { mode: 0o600 });
    renameSync(`${this.#file}.tmp`, this.#file);
  }
  /** Изменения идут строго по одному. */
  #alone<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#turn.then(work);
    this.#turn = next.catch(() => {});
    return next;
  }
  idle() { return this.#turn; }

  /** Что сейчас записано у программы. Сами серверы при этом не запускаются. */
  async #read(id: AgentId): Promise<Raw> {
    const path = join(this.#c.home, CONFIG[id]);
    if (id === 'codex') {
      const file = this.#c.program(id);
      if (!file) return {};
      const r = await capture({ file, args: ['--disable', 'plugins', 'mcp', 'list', '--json'], cwd: this.#c.dir, env: this.#c.env() });
      try {
        const list = JSON.parse(r.stdout) as Record<string, any>[];
        return Object.fromEntries(list.map(({ auth_status: _, ...s }) => [String(s.name), s]));
      } catch { throw new Error('Не удалось прочитать настройки Codex.'); }
    }
    if (!existsSync(path)) return {};
    try {
      const text = readFileSync(path, 'utf8');
      const servers = text.trim() ? JSON.parse(text)?.mcpServers ?? {} : {};
      if (typeof servers !== 'object' || Array.isArray(servers)) throw new Error();
      return servers;
    } catch { throw new Error(`Не удалось прочитать настройки ${NAMES[id]}.`); }
  }

  #backup(id: AgentId, before: Raw) {
    const dir = join(this.#c.dir, 'backups'), path = join(this.#c.home, CONFIG[id]);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    // В файле Claude есть и другое личное, поэтому сохраняем только раздел с серверами.
    if (id === 'claude') writeFileSync(join(dir, `${name}.json`), JSON.stringify({ mcpServers: before }, null, 2), { mode: 0o600 });
    else if (existsSync(path)) {
      const to = join(dir, `${name}${id === 'codex' ? '.toml' : '.json'}`);
      writeFileSync(to, readFileSync(path), { mode: 0o600 });
    }
    for (const old of readdirSync(dir).filter((f) => f.startsWith(`${id}-`)).sort().slice(0, -20)) unlinkSync(join(dir, old));
  }

  /** Меняет ровно одну запись собственной командой программы и проверяет, что остальные не изменились. */
  async #write(id: AgentId, s: ToolServer, add: boolean) {
    const file = this.#c.program(id);
    if (!file || !isProgram(file)) throw new Error(`Программа ${NAMES[id]} не установлена.`);
    const before = await this.#read(id), mine = before[s.name];
    if (add && mine) { if (same(s, mine) && !isOff(mine)) return; throw new Error(`У ${NAMES[id]} уже есть другой инструмент с именем ${s.name}. Он не тронут. Выбери другое имя.`); }
    if (!add && !mine) return;
    if (!add && !same(s, mine!)) throw new Error(`Запись ${s.name} у ${NAMES[id]} изменена вне приложения, поэтому она не тронута.`);
    this.#backup(id, before);
    const { args, input } = add ? addCommand(id, s) : { args: removeCommand(id, s.name), input: '' };
    const r = await capture({ file, args, input, cwd: this.#c.dir, env: this.#c.env() }, 30_000);
    const after = await this.#read(id);
    const { [s.name]: now, ...rest } = after, { [s.name]: _, ...others } = before;
    if (!isDeepStrictEqual(rest, others)) throw new Error(`В настройках ${NAMES[id]} изменились другие записи. Прежние настройки сохранены в папке backups в данных приложения.`);
    if (add ? !now || !same(s, now) : !!now) throw new Error(`${NAMES[id]} не ${add ? 'добавил' : 'удалил'} инструмент. ${(r.stderr || r.stdout).trim().slice(0, 200)}`.trim());
  }

  async view(): Promise<ToolsView> {
    const problems: ToolsView['problems'] = {}, others = {} as Record<AgentId, OtherTool[]>, raw = {} as Record<AgentId, Raw>;
    await Promise.all(AGENT_IDS.map(async (id) => {
      raw[id] = {};
      try { raw[id] = await this.#read(id); } catch (error) { problems[id] = (error as Error).message; }
      others[id] = Object.entries(raw[id]).filter(([name]) => !this.#list.some((s) => s.name === name && s.on.includes(id)))
        .map(([name, r]) => ({ name, what: describe(r), off: isOff(r) }));
    }));
    return {
      problems, others,
      tools: this.#list.map((s) => ({
        name: s.name, kind: s.kind, what: s.kind === 'http' ? s.url! : joinLine([s.command!, ...s.args!]), keys: s.keys,
        agents: Object.fromEntries(AGENT_IDS.map((id) => [id, this.#state(s, id, raw[id])])) as Record<AgentId, ToolState>,
      })),
    };
  }
  #state(s: Saved, id: AgentId, raw: Raw): ToolState {
    if (!s.on.includes(id)) return this.#c.program(id) ? 'off' : 'unavailable';
    if (sessionOnly(id, s)) return 'on';
    const mine = raw[s.name];
    return !mine ? 'lost' : same(s, mine) && !isOff(mine) ? 'on' : 'changed';
  }

  /** Инструменты для задания: включены здесь и не изменены в настройках самой программы. */
  async active(id: AgentId): Promise<ToolServer[]> {
    await this.#turn;
    const mine = this.#list.filter((s) => s.on.includes(id));
    if (!mine.length) return [];
    const raw = await this.#read(id);
    return mine.filter((s) => this.#state(s, id, raw) === 'on').map(({ on: _, ...s }) => s);
  }
  /** Ключи нужных серверов. Попадают только в процесс агента, которому инструмент включён. */
  keyEnv(tools: ToolServer[]): Record<string, string> {
    return Object.fromEntries(tools.flatMap((t) => t.keys.map((key) => {
      const value = this.#keys.get(key);
      if (!value) throw new Error(`Ключ ${key} для инструмента ${t.name} не найден. Удали инструмент и добавь заново.`);
      return [key, value];
    })));
  }

  #parse(draft: ToolDraft): Saved {
    const name = String(draft?.name ?? '').trim(), line = String(draft?.line ?? '').trim();
    if (!NAME.test(name) || name.length > 40 || name.toLowerCase() === 'office') throw new Error('Имя: латинские буквы, цифры, дефис и одиночное подчёркивание, до 40 знаков.');
    if (this.#list.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new Error('Инструмент с таким именем уже есть.');
    if (!line || line.length > 4000 || /[\u0000-\u001f\u007f]/.test(line)) throw new Error(draft?.kind === 'http' ? 'Укажи адрес сервера.' : 'Укажи команду запуска одной строкой.');
    if (line.includes('${')) throw new Error('Подстановки вида ${…} не поддерживаются. Ключ введи в поле «Ключи».');
    const on = AGENT_IDS.filter((id) => Array.isArray(draft.agents) && draft.agents.includes(id));
    if (!on.length) throw new Error('Выбери хотя бы одного агента.');
    const given = (Array.isArray(draft.keys) ? draft.keys : []).filter((k) => k && (String(k.name ?? '').trim() || String(k.value ?? '').trim()));
    if (draft.kind === 'http') {
      let url: URL;
      try { url = new URL(line); } catch { throw new Error('Это не похоже на адрес. Он начинается с https://'); }
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Нужен адрес, который начинается с https://');
      if (url.username || url.password) throw new Error('Не пиши логин и пароль в адресе.');
      return { name, kind: 'http', url: line, keys: given.length ? [`OFFICE_KEY_${name.toUpperCase().replaceAll('-', '_')}`] : [], on };
    }
    if (draft.kind !== 'stdio') throw new Error('Неверный вид инструмента.');
    const [first = '', ...args] = splitLine(line).map((p) => (p.startsWith('~/') ? join(this.#c.home, p.slice(2)) : p));
    if (isAbsolute(first) ? !isProgram(first) : first.includes('/') || !findProgram(first, this.#c.env())) throw new Error(`Программа «${first}» на этом Mac не найдена. Сначала установи её или укажи полный путь.`);
    const keys = given.map((k) => String(k.name ?? '').trim());
    for (const key of keys) {
      if (!/^[A-Z][A-Z0-9_]{1,60}$/i.test(key) || RESERVED.test(key)) throw new Error(`Имя ключа «${key}» не подходит: его использует сама программа агента или в нём лишние знаки.`);
      if (this.#list.some((s) => s.keys.includes(key))) throw new Error(`Ключ с именем ${key} уже занят другим инструментом.`);
    }
    if (new Set(keys).size !== keys.length) throw new Error('Имена ключей повторяются.');
    return { name, kind: 'stdio', command: first, args, keys, on };
  }
  #values(s: Saved, draft: ToolDraft) {
    const given = draft.keys.filter((k) => String(k.name ?? '').trim() || String(k.value ?? '').trim());
    return s.keys.map((key, i) => { const value = String(given[i]?.value ?? '').trim(); if (!/^[\x21-\x7e]{1,1000}$/.test(value)) throw new Error(`Введи значение ключа${s.kind === 'http' ? '' : ` ${key}`}: без пробелов, латинскими знаками.`); return { key, value }; });
  }

  /** Что произойдёт после согласия. Ничего не меняет и не запускает. */
  plan(draft: ToolDraft): ToolPlan {
    const s = this.#parse(draft), who = s.on.map((id) => NAMES[id]).join(', '), access: string[] = [], warnings: string[] = [];
    this.#values(s, draft);
    let run: string;
    if (s.kind === 'http') {
      run = s.url!;
      access.push(`На этом Mac ничего не запустится. Сервер ${new URL(s.url!).host} получит всё, что агент передаст в запросе, в том числе куски файлов проекта.`);
    } else {
      const full = isAbsolute(s.command!) ? s.command! : findProgram(s.command!, this.#c.env())!;
      run = joinLine([full, ...s.args!]);
      access.push('Это обычная программа с правами твоей учётной записи. Она может читать и менять любые твои файлы и выходить в интернет: защита, которая держит агента внутри проекта, на неё не действует.', `Её будет запускать ${s.on.length > 1 ? `каждый из агентов (${who})` : who} на время своего задания.`);
      if (/^(npx|bunx|uvx|pipx|pnpx|npm|yarn|pnpm|bun|uv|docker)$/.test(full.split('/').pop()!)) access.push('При запуске она может скачать из интернета другие программы, указанные в команде, и выполнить их.');
    }
    access.push('О каждом вызове инструмента агент спросит тебя в офисе.');
    if (s.keys.length) {
      access.push(`Ключ (${s.keys.join(', ')}) хранится зашифрованным через Связку ключей macOS. Во время задания его получат сервер и программа агента.`);
      warnings.push('В файлы настроек ключ не пишется. Поэтому в «Терминале», без «Офиса агентов», этот инструмент работать не будет.');
      if (s.kind === 'http' && s.on.includes('gemini')) warnings.push('Программа Gemini хранила бы такой ключ открытым текстом. Поэтому в её настройки запись не добавляется: у Gemini инструмент будет только в офисе.');
    }
    if (SECRET.test(s.kind === 'http' ? new URL(s.url!).search : s.args!.join(' '))) warnings.push('Похоже, прямо в строке есть ключ или пароль. Так он попадёт в настройки открытым текстом. Лучше вернись и перенеси его в поле «Ключи».');
    return { run, access, warnings, changes: s.on.filter((id) => !sessionOnly(id, s)).map((id) => `${NAMES[id]}: добавится одна запись в ~/${CONFIG[id]}, перед этим сделаю резервную копию`) };
  }

  add(draft: ToolDraft): Promise<ChangeResult> {
    return this.#alone(async () => {
      const s = this.#parse(draft), values = this.#values(s, draft);
      if (s.kind === 'http') await probe(s.url!, values[0]?.value);
      const wanted = s.on, failed: string[] = [];
      for (const { key, value } of values) this.#keys.set(key, value, 1, 1000);
      this.#list.push(s); s.on = []; this.#save();
      for (const id of wanted) {
        try { if (!sessionOnly(id, s)) await this.#write(id, s, true); s.on.push(id); this.#save(); }
        catch (error) { failed.push((error as Error).message); }
      }
      if (!s.on.length) { this.#drop(s); return { ok: false, message: failed.join(' ') }; }
      return { ok: !failed.length, message: [`Инструмент ${s.name} включён: ${s.on.map((id) => NAMES[id]).join(', ')}.`, ...failed].join(' ') };
    });
  }
  #drop(s: Saved) { for (const key of s.keys) this.#keys.set(key, ''); this.#list = this.#list.filter((x) => x !== s); this.#save(); }
  #find(name: string) { const s = this.#list.find((x) => x.name === name); if (!s) throw new Error('Такого инструмента уже нет.'); return s; }

  async #off(s: Saved, id: AgentId) {
    // Запись изменили вне приложения: она больше не наша, оставляем как есть.
    const mine = sessionOnly(id, s) || !this.#c.program(id) ? undefined : (await this.#read(id))[s.name];
    if (mine && same(s, mine)) await this.#write(id, s, false);
    s.on = s.on.filter((x) => x !== id); this.#save();
    return mine && !same(s, mine) ? ` У ${NAMES[id]} запись изменена вне приложения, поэтому в его настройках она осталась.` : '';
  }
  set(name: string, id: AgentId, on: boolean): Promise<ChangeResult> {
    return this.#alone(async () => {
      const s = this.#find(name);
      if (!on) return { ok: true, message: `${NAMES[id]}: инструмент ${name} выключен.${await this.#off(s, id)}` };
      if (!sessionOnly(id, s)) await this.#write(id, s, true);
      if (!s.on.includes(id)) s.on.push(id);
      this.#save();
      return { ok: true, message: `${NAMES[id]}: инструмент ${name} включён.` };
    });
  }
  remove(name: string): Promise<ChangeResult> {
    return this.#alone(async () => {
      const s = this.#find(name);
      let note = '';
      for (const id of [...s.on]) note += await this.#off(s, id);
      this.#drop(s);
      return { ok: true, message: `Инструмент ${name} удалён.${note}` };
    });
  }
}

// Проверено на claude 2.1.332, codex 0.180.0, agy 1.6.4: `mcp add --help` и пробы в отдельной папке.
export function addCommand(id: AgentId, s: ToolServer): { args: string[]; input: string } {
  if (id === 'claude') return { args: ['mcp', 'add-json', '--scope', 'user', s.name, '-'], input: JSON.stringify(claudeServer(s)) };
  const tail = s.kind === 'http' ? [s.name, id === 'codex' ? '--url' : '', s.url!].filter(Boolean) : [s.name, '--', s.command!, ...s.args!];
  return { args: ['mcp', 'add', ...tail, ...(id === 'codex' && s.kind === 'http' && s.keys[0] ? ['--bearer-token-env-var', s.keys[0]] : [])], input: '' };
}
export const removeCommand = (id: AgentId, name: string) => ['mcp', 'remove', ...(id === 'claude' ? ['--scope', 'user'] : []), name];

/** Отвечает ли сервер и хватает ли ключа. Вход через браузер приложение не проводит. */
async function probe(url: string, key?: string) {
  let status: number;
  try {
    const r = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(15_000), redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'office-agents', version: '0.1.0' } } }),
    });
    status = r.status; await r.body?.cancel();
  } catch { throw new Error('Сервер не отвечает по этому адресу. Проверь адрес и интернет. Ничего не добавлено.'); }
  if (status === 401 || status === 403) throw new Error(key ? 'Сервер не принял ключ. Ничего не добавлено.' : 'Сервер требует ключ или вход через браузер. Ключ можно ввести здесь, а вход через браузер приложение пока не поддерживает. Ничего не добавлено.');
  if (status >= 400) throw new Error(`По этому адресу нет подходящего MCP-сервера (ответ ${status}). Ничего не добавлено.`);
}
