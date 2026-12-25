import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { AgentEvent } from '../../shared/types.ts';
import { commonProblem, launch, otherProblem, rules, toolQuestion, type AgentAdapter, type Reader, type StartOptions, type ToolServer } from './adapter.ts';
import { isPlainCall } from './codex-call.ts';
import { freshPictures } from '../photos.ts';
import { capture, type ProcessResult } from './process.ts';
import { converse, prepared, Rpc } from './rpc.ts';

const LOGIN_HELP = 'Нужно войти: открой «Терминал», выполни codex login и нажми «Проверить снова».';

const files = (program: string, o: Pick<StartOptions, 'edit' | 'forbidden'>) => {
  // В режиме правок рабочая папка (копия проекта) открыта на запись, служебные папки в ней нет.
  const folder = o.edit ? '{"."="write",".git"="read",".codex"="read",".agents"="read"}' : '{"."="read"}';
  // Без системной папки OpenSSL не запускается node, а значит, и проверки проекта.
  return `{":minimal"="read","/System/Library/OpenSSL"="read",":workspace_roots"=${folder},${JSON.stringify(program)}="read"${o.forbidden ? `,${JSON.stringify(o.forbidden)}="deny"` : ''}}`;
};

// Проверено на codex 0.180.0: `codex exec --help`, learn.chatgpt.com/docs/permissions и пробные запуски.
// Обычный `--sandbox read-only` запрещает запись, но разрешает читать весь диск. Поэтому задаём свой профиль:
// читать можно рабочую папку, системный минимум и сам файл программы. Записи и сети у команд нет.
export function codexArgs(program: string, o: Pick<StartOptions, 'model' | 'sessionId' | 'edit' | 'forbidden' | 'photos'>): string[] {
  return [
    'exec', ...(o.sessionId ? ['resume'] : []),
    ...(o.photos ?? []).map((path) => `--image=${path}`), // фото читает сама программа, команды агента их папку не видят
    '--json', '--skip-git-repo-check',
    '--ignore-user-config', '--ignore-rules', // личные MCP-серверы и правила пользователя сюда не попадают
    '-c', 'default_permissions="office-read"',
    '-c', `permissions.office-read.filesystem=${files(program, o)}`,
    '-c', `developer_instructions=${JSON.stringify(rules('codex', o.edit))}`,
    ...(o.model ? ['--model', o.model] : []),
    ...(o.sessionId ? [o.sessionId] : []),
    '-', // задание читается из stdin
  ];
}

interface Item { type?: string; text?: string; phase?: string; command?: string; aggregated_output?: string; exit_code?: number | null; status?: string }
interface Message { type?: string; thread_id?: string; item?: Item; message?: string; error?: { message?: string } }

export class CodexReader implements Reader {
  #session?: string; #answer = ''; #final = ''; #failure = ''; #finished = false; #denied = 0;
  readonly #model?: string;
  constructor(model?: string) { this.#model = model; }

  read(value: unknown): AgentEvent[] {
    if (!value || typeof value !== 'object') return [];
    const m = value as Message;
    if (m.type === 'thread.started') this.#session = m.thread_id;
    if (m.type === 'turn.started') return [{ type: 'status', text: 'Думаю' }];
    if (m.type === 'turn.completed') this.#finished = true;
    if (m.type === 'error' && m.message) {
      this.#failure = m.message;
      if (/^Reconnecting/.test(m.message)) return [{ type: 'status', text: 'Связь прервалась, подключаюсь снова' }];
    }
    if (m.type === 'turn.failed') { this.#finished = false; this.#failure = m.error?.message ?? this.#failure; }
    const item = m.item;
    if (!item) return [];
    if (m.type === 'item.started') {
      if (item.type === 'command_execution') return [{ type: 'status', text: 'Работаю с файлами' }];
      if (item.type === 'file_change') return [{ type: 'status', text: 'Правлю файлы' }];
      if (item.type === 'web_search') return [{ type: 'status', text: 'Ищу в интернете' }];
    }
    if (m.type === 'item.completed') {
      if (item.type === 'reasoning') return [{ type: 'status', text: 'Думаю' }];
      if (item.type === 'command_execution' && item.status !== 'completed' && (item.exit_code == null || /denied by sandbox/i.test(item.aggregated_output ?? ''))) this.#denied++;
      if (item.type === 'agent_message' && item.text) {
        this.#answer = item.text;
        if (item.phase === 'final_answer') this.#final = item.text;
        return [{ type: 'status', text: item.phase === 'commentary' ? 'Работаю' : 'Пишу ответ' }, { type: 'text', text: item.text }];
      }
    }
    return [];
  }

  finish(p: ProcessResult): AgentEvent {
    const text = (this.#final || this.#answer).trim();
    if (this.#finished && p.code === 0) {
      return { type: 'done', text: text || 'Codex закончил, но ничего не написал.', model: this.#model, sessionId: this.#session, denied: this.#denied };
    }
    const lastLine = p.stderr.split('\n').filter((line) => line.startsWith('Error:')).at(-1);
    const details = (this.#failure || lastLine || p.stderr).trim().slice(0, 500);
    return { type: 'error', message: problem(p, details) };
  }
}

// Режим с вопросами. Проверено на codex 0.180.0: `codex app-server --help`, generate-ts,
// learn.chatgpt.com/docs/app-server и пробные запуски. `codex exec` спрашивать не умеет: сразу отказывает.
const OFF = ['plugins', 'apps', 'hooks', 'computer_use', 'browser_use', 'in_app_browser', 'goals'];
interface McpServer { name: string; transport?: { type?: string } }
const toml = (value: unknown) => JSON.stringify(value).replaceAll('\u007f', '\\u007F'); // строки и списки строк в TOML выглядят так же
/** Включённый инструмент: ключ берётся из окружения, о каждом вызове обязательно спросить. */
const serverConfig = (t: ToolServer) => `${toml(t.name)}={${t.kind === 'http'
  ? `url=${toml(t.url)}${t.keys[0] ? `,bearer_token_env_var=${toml(t.keys[0])}` : ''}`
  : `command=${toml(t.command)},args=${toml(t.args)},env_vars=${toml(t.keys)}`},enabled=true,default_tools_approval_mode="prompt",startup_timeout_sec=60,tool_timeout_sec=300}`;
const profile = (o: Pick<StartOptions, 'edit'>) => (o.edit ? 'office-edit' : 'office-read');
/** Остальные подключения (MCP) человека в офисе не нужны. Отключаем их только на этот запуск, настройки не меняются. */
export function serverArgs(program: string, o: Pick<StartOptions, 'edit' | 'forbidden' | 'tools'>, mcp: McpServer[]): string[] {
  const tools = o.tools ?? [];
  const off = mcp.filter((s) => !tools.some((t) => t.name === s.name)).map((s) => `${JSON.stringify(s.name)}={${s.transport?.type === 'stdio' ? 'command="/usr/bin/false"' : 'url="http://127.0.0.1:9"'},enabled=false}`).concat(tools.map(serverConfig));
  return [
    'app-server', ...OFF.flatMap((name) => ['--disable', name]),
    ...(off.length ? ['-c', `mcp_servers={${off.join(',')}}`] : []),
    '-c', `default_permissions="${profile(o)}"`,
    '-c', `permissions.${profile(o)}.filesystem=${files(program, o)}`,
  ];
}

/** Простое чтение файлов без перенаправлений, подстановок и второй команды: Codex не всегда узнаёт его сам. */
const READING = /^(cat|ls|head|tail|wc|nl|pwd|grep)( [^|&;<>`$(){}\\\n]*)?$/;
type Decision = 'ask' | 'allow' | 'deny';
/**
 * Что делать с командой. calls: незавершённые вызовы агента в исходном виде. Одобренная просьба о повышенных правах
 * выполнилась бы вне копии, а сам вопрос её не всегда выдаёт, поэтому смотрим на вызов. Не нашли его: отказ.
 */
export function codexDecision(p: Record<string, any>, calls: string[]): Decision {
  if ((p.kind ?? 'command') !== 'command' || typeof p.command !== 'string' || p.reason || p.approvalId || p.networkApprovalContext || p.additionalPermissions) return 'deny';
  if (!calls.length || !calls.every(isPlainCall)) return 'deny';
  // Другого способа читать файлы у Codex нет. Это то же, что инструмент чтения у остальных: только внутри копии.
  const actions: unknown = p.commandActions;
  if (Array.isArray(actions) && actions.length && actions.every((a) => ['read', 'listFiles', 'search'].includes(a?.type) || READING.test(String(a?.command)))) return 'allow';
  return 'ask';
}

/** Лежит ли путь внутри папки, даже если файла ещё нет и по дороге есть ссылки. */
export function inside(folder: string, path: string): boolean {
  let at = isAbsolute(path) ? path : join(folder, path), tail = '';
  for (;;) {
    try { at = join(realpathSync.native(at), tail); break; } catch { /* поднимаемся до существующей папки */ }
    const up = dirname(at);
    if (up === at) return false;
    tail = join(relative(up, at), tail); at = up;
  }
  const way = relative(realpathSync.native(folder), at);
  return way === '' || (way !== '..' && !way.startsWith('../') && !isAbsolute(way));
}

function problem(p: ProcessResult, details: string): string {
  if (/not logged in|401 Unauthorized|refresh token|sign in again/i.test(details)) return LOGIN_HELP;
  if (/model is not supported|model .*(not found|does not exist)/i.test(details)) return 'Эта модель недоступна для твоего аккаунта ChatGPT. Выбери другую в карточке Codex.';
  return commonProblem('Codex', p, details) ?? otherProblem('Codex', p, details, !!details);
}

function codexSession(o: StartOptions, ask: NonNullable<StartOptions['ask']>, onEvent: (event: AgentEvent) => void) {
  return async (rpc: Rpc) => {
    const calls = new Map<string, string>(), changed = new Map<string, string[]>();
    let answer = '', final = '', failure = '', denied = 0, allowed = 0;
    let finish!: (turn: Record<string, any>) => void;
    const finished = new Promise<Record<string, any>>((resolve) => { finish = resolve; });
    const status = (text: string) => onEvent({ type: 'status', text });

    rpc.onRequest = async (method, p) => {
      if (method === 'item/commandExecution/requestApproval') {
        const decision = codexDecision(p, [...calls.values()]);
        const yes = decision === 'allow' || (decision === 'ask' && o.edit && await ask({ kind: 'command', text: p.command }));
        return { decision: yes ? 'accept' : 'decline' };
      }
      if (method === 'item/fileChange/requestApproval') {
        // Правки человек уже включил для этого задания, но только внутри копии.
        const paths = changed.get(p.itemId) ?? [];
        return { decision: o.edit && !p.grantRoot && paths.length && paths.every((path) => inside(o.cwd, path)) ? 'accept' : 'decline' };
      }
      if (method === 'item/permissions/requestApproval') { denied++; return { permissions: {} }; }
      if (method === 'mcpServer/elicitation/request') {
        // Так приходит и вопрос о вызове инструмента, и просьба самого сервера заполнить форму. Отвечаем только на первый.
        const meta = p._meta ?? {}, server = o.tools?.find((t) => t.name === p.serverName);
        const yes = server && p.mode === 'form' && meta.codex_approval_kind === 'mcp_tool_call' && !Object.keys(p.requestedSchema?.properties ?? {}).length
          && await ask(toolQuestion(server.name, String(meta.tool_name ?? /tool "([^"]+)"/.exec(p.message)?.[1] ?? p.message), meta.tool_params));
        if (yes) allowed++; else denied++;
        return yes ? { action: 'accept', content: {} } : { action: 'decline', content: null };
      }
      throw new Error('Приложение этого не разрешает');
    };
    rpc.onNotice = (method, p) => {
      const item = p.item ?? {};
      if (method === 'rawResponseItem/completed') {
        const id = String(item.call_id ?? item.id);
        if (/_call$/.test(item.type)) calls.set(id, String(item.input ?? item.arguments ?? JSON.stringify(item)));
        if (/_output$/.test(item.type) && (item.type === 'function_call_output' || /Script (completed|failed|terminated)/.test(JSON.stringify(item.output)))) calls.delete(id);
      }
      if (method === 'turn/started') status('Думаю');
      if (method === 'error') { failure = String(p.error?.message ?? ''); if (p.willRetry) status('Связь прервалась, подключаюсь снова'); }
      if (method === 'item/started') {
        if (item.type === 'commandExecution') status('Работаю с командой');
        if (item.type === 'webSearch') status('Ищу в интернете');
        if (item.type === 'mcpToolCall') status('Обращаюсь к инструменту');
        if (item.type === 'fileChange') { status('Правлю файлы'); changed.set(item.id, (item.changes ?? []).flatMap((c: any) => [c.path, c.kind?.move_path].filter(Boolean))); }
      }
      if (method === 'item/completed') {
        if (item.type === 'reasoning') status('Думаю');
        // Инструмент сработал без вопроса: такого быть не должно, работу прекращаем.
        if (item.type === 'mcpToolCall' && item.status === 'completed' && --allowed < 0) finish({ status: 'failed', error: { message: 'инструмент сработал без вопроса, поэтому приложение остановило работу' } });
        if (item.type === 'commandExecution' && (item.status === 'declined' || (item.status === 'failed' && /denied by sandbox/i.test(item.aggregatedOutput ?? '')))) denied++;
        if (item.type === 'fileChange' && item.status === 'declined') denied++;
        if (item.type === 'agentMessage' && item.text) {
          answer = item.text;
          if (item.phase === 'final_answer') final = item.text;
          status(item.phase === 'commentary' ? 'Работаю' : 'Пишу ответ');
        }
      }
      if (method === 'turn/completed') finish(p.turn ?? {});
    };

    // Сырые вызовы доступны только с experimentalApi. Без них codexDecision отклонит любую команду.
    await rpc.call('initialize', { clientInfo: { name: 'office_agents', title: 'Офис агентов', version: '0.1.0' }, capabilities: { experimentalApi: true, requestAttestation: false } });
    rpc.notify('initialized');
    const started = await rpc.call('thread/start', {
      cwd: o.cwd, approvalPolicy: 'untrusted', approvalsReviewer: 'user', experimentalRawEvents: true, developerInstructions: rules('codex', o.edit, o.tools),
      ...(o.model ? { model: o.model } : {}),
    });
    // Личные настройки могли бы отдать вопросы автоматическому проверяющему. Проверяем, что ответит именно человек.
    if (started.approvalPolicy !== 'untrusted' || started.approvalsReviewer !== 'user' || started.activePermissionProfile?.id !== profile(o)) {
      throw new Error('эта версия Codex не подтвердила, что будет спрашивать разрешение, поэтому задание не запущено');
    }
    await rpc.call('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: o.text, text_elements: [] }, ...(o.photos ?? []).map((path) => ({ type: 'localImage', path }))] });
    const turn = await rpc.until(finished);
    if (turn.status !== 'completed') throw new Error(turn.error?.message || failure || 'работа прервана');
    return { type: 'done' as const, text: (final || answer).trim() || 'Codex закончил, но ничего не написал.', model: o.model, sessionId: started.thread.id, denied };
  };
}

export const codex: AgentAdapter = {
  id: 'codex',
  program: 'codex',
  // Проверено: ключ из этой переменной берёт только `codex exec`. app-server, нужный для правок, его не замечает.
  keyVar: 'CODEX_API_KEY',
  keyReadOnly: true,
  pictures: (home, sessionId, since) => freshPictures(join(home, '.codex/generated_images', sessionId), since),

  async check(file, env, cwd) {
    const version = await capture({ file, args: ['--version'], cwd, env });
    const number = /^codex-cli (\S+)/m.exec(version.stdout)?.[1];
    if (!number) return { state: 'error', message: 'Программа не отвечает как Codex. Укажи другой путь или переустанови её.' };
    if (env.CODEX_API_KEY) return { state: 'ready', message: 'Свободен', version: number };
    const auth = await capture({ file, args: ['login', 'status'], cwd, env });
    const text = `${auth.stdout}\n${auth.stderr}`;
    if (/logged in using chatgpt/i.test(text)) return { state: 'ready', message: 'Свободен', version: number };
    if (/not logged in/i.test(text)) return { state: 'login', message: LOGIN_HELP, version: number };
    if (/logged in/i.test(text)) {
      return { state: 'login', version: number, message: 'Вход выполнен не по подписке, за запросы могла бы идти отдельная оплата. Выполни в «Терминале» codex login и войди через ChatGPT.' };
    }
    return { state: 'error', message: 'Не удалось узнать, выполнен ли вход. Нажми «Проверить снова».', version: number };
  },

  async listModels(file, env, cwd) {
    const result = await capture({ file, args: ['debug', 'models'], cwd, env });
    try {
      const { models } = JSON.parse(result.stdout) as { models: { slug: string; display_name?: string; visibility?: string }[] };
      return models.filter((m) => m.visibility === 'list').map((m) => ({ id: m.slug, name: m.display_name || m.slug }));
    } catch { return []; }
  },

  start(o, onEvent) {
    // Песочница Codex перезапускает его же файл и не проходит по ссылкам, поэтому берём настоящий путь.
    let program = o.file;
    try { program = realpathSync.native(o.file); } catch { /* сообщение об ошибке даст сам запуск */ }
    const { ask } = o;
    if (ask && (o.edit || o.tools?.length)) {
      return prepared('Codex', async () => {
        const list = await capture({ file: program, args: ['--disable', 'plugins', 'mcp', 'list', '--json'], cwd: o.cwd, env: o.env });
        let mcp: McpServer[];
        try { mcp = JSON.parse(list.stdout); if (!Array.isArray(mcp)) throw new Error(); }
        catch { throw new Error(problem(list, list.stderr.slice(0, 500))); }
        return converse(new Rpc(program, serverArgs(program, o, mcp), o.cwd, o.env), codexSession(o, ask, onEvent), problem, onEvent);
      }, onEvent);
    }
    return launch(o, { file: program, args: codexArgs(program, o), input: o.text }, new CodexReader(o.model), onEvent);
  },
};
