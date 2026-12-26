import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { AgentEvent } from '../../shared/types.ts';
import { askServer, type Answer } from './ask-server.ts';
import { commonProblem, freeSearch, launch, otherProblem, rules, toolQuestion, type AgentAdapter, type Reader, type StartOptions, type ToolServer } from './adapter.ts';
import { photoType } from '../photos.ts';
import { prepared } from './rpc.ts';
import { capture, type ProcessResult } from './process.ts';

// Проверено на claude 2.1.332: `claude --help` и пробные запуски.
export function claudeArgs(o: Pick<StartOptions, 'model' | 'sessionId' | 'edit' | 'forbidden' | 'tools' | 'photos'>, mcp = ''): string[] {
  const ask = !!mcp, web = ask || freeSearch(o) ? ',WebSearch,WebFetch' : '';
  return [
    '-p', '--output-format', 'stream-json', '--verbose', ...(o.photos?.length ? ['--input-format', 'stream-json'] : []),
    // Других инструментов у агента просто нет. Команды есть, только когда о них можно спросить человека.
    '--tools', o.edit ? `Read,Glob,Grep,Edit,Write${ask ? ',Bash' : ''}${web}` : `Read,Glob,Grep${web}`,
    ...(freeSearch(o) ? ['--allowedTools', 'WebSearch,WebFetch'] : []), // в остальных режимах о поиске спрашиваем
    '--restricted', // файлы только из рабочей папки; настройки и команды из самого проекта не выполняются
    // acceptEdits разрешает правки только в рабочей папке; всё, что требует вопроса, отклоняется.
    '--permission-mode', o.edit ? 'acceptEdits' : ask ? 'default' : 'dontAsk', ...(ask
      ? ['--permission-prompt-tool', 'mcp__office__ask', '--mcp-config', mcp, '--settings', askSettings(o)]
      : ['--permission-prompts', 'none']),
    '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
    '--append-system-prompt', rules('claude', o.edit, o.tools),
    ...(o.model ? ['--model', o.model] : []),
    ...(o.sessionId ? ['--resume', o.sessionId] : []),
  ];
}

/** Запись о сервере в том виде, в каком её понимает claude. Вместо ключа только имя переменной. */
export const claudeServer = (t: ToolServer) => (t.kind === 'http'
  ? { type: 'http', url: t.url, ...(t.keys[0] ? { headers: { Authorization: `Bearer \${${t.keys[0]}}` } } : {}) }
  : { type: 'stdio', command: t.command, args: t.args, env: Object.fromEntries(t.keys.map((k) => [k, `\${${k}}`])) });

/** Спрашивать о каждой команде и каждом инструменте, даже если в личных настройках они разрешены. Команду держать внутри копии защитой самой macOS. */
const askSettings = ({ forbidden, tools = [] }: Pick<StartOptions, 'forbidden' | 'tools'>) => JSON.stringify({
  permissions: { ask: ['Bash', 'WebSearch', 'WebFetch', ...tools.map((t) => `mcp__${t.name}`)], blockReadsOutsideWorkingDirectories: true },
  sandbox: {
    enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false,
    filesystem: forbidden ? { denyRead: [forbidden], denyWrite: [forbidden] } : {},
  },
});

export async function claudeDecision(ask: NonNullable<StartOptions['ask']>, tool: string, input: Record<string, unknown>, o: Pick<StartOptions, 'edit' | 'tools'> = { edit: true }): Promise<Answer> {
  const server = o.tools?.find((t) => tool.startsWith(`mcp__${t.name}__`));
  if (server) {
    return await ask(toolQuestion(server.name, tool.slice(server.name.length + 7), input)) ? { behavior: 'allow' }
      : { behavior: 'deny', message: 'Человек не разрешил вызов инструмента. Не ищи обходной путь.' };
  }
  if (tool === 'WebSearch' || tool === 'WebFetch') {
    const what = tool === 'WebSearch' ? input.query : input.url;
    return typeof what === 'string' && await ask({ kind: 'search', text: what }) ? { behavior: 'allow' }
      : { behavior: 'deny', message: 'Человек не разрешил поиск. Не ищи обходной путь.' };
  }
  if (!o.edit || tool !== 'Bash' || typeof input.command !== 'string' || input.dangerouslyDisableSandbox) {
    return { behavior: 'deny', message: 'Это действие выходит за пределы копии проекта и запрещено приложением.' };
  }
  return await ask({ kind: 'command', text: input.command }) ? { behavior: 'allow' }
    : { behavior: 'deny', message: 'Человек не разрешил эту команду. Не выполняй её другим способом.' };
}

interface Block { type?: string; text?: string; name?: string; input?: Record<string, unknown> }
interface Message {
  type?: string; subtype?: string; model?: string; session_id?: string; error?: string;
  message?: { content?: Block[] };
  parent_tool_use_id?: string | null;
  is_error?: boolean; result?: string; permission_denials?: unknown[];
  rate_limit_info?: { status?: string; resetsAt?: number };
}

export const LOGIN_HELP = 'Нужно войти: открой «Терминал», выполни claude auth login и нажми «Проверить снова».';

function describe(block: Block): string {
  const path = block.input?.file_path;
  if (block.name === 'Read') return typeof path === 'string' ? `Читаю ${basename(path)}` : 'Читаю файл';
  if (block.name === 'Edit' || block.name === 'Write') return typeof path === 'string' ? `Правлю ${basename(path)}` : 'Правлю файл';
  if (block.name?.startsWith('mcp__')) return 'Обращаюсь к инструменту';
  if (block.name === 'Bash') return 'Работаю с командой';
  if (block.name === 'WebSearch') return 'Ищу в интернете';
  if (block.name === 'WebFetch') return 'Читаю сайт';
  if (block.name === 'Glob') return 'Смотрю, какие есть файлы';
  if (block.name === 'Grep') return 'Ищу в файлах';
  return 'Работаю';
}

/** С фото задание уходит одним сообщением: сначала картинки, потом текст. Программе не нужен доступ к папке с фото. */
export const claudeInput = (o: Pick<StartOptions, 'text' | 'photos'>) => (o.photos?.length ? `${JSON.stringify({ type: 'user', message: { role: 'user', content: [
  ...o.photos.map((path) => ({ type: 'image', source: { type: 'base64', media_type: photoType(path), data: readFileSync(path).toString('base64') } })), { type: 'text', text: o.text }] } })}\n` : o.text);

/** Превращает поток `claude` в события приложения. Процессов не касается, поэтому легко проверяется. */
export class ClaudeReader implements Reader {
  #model?: string; #session?: string; #errorCode?: string; #resetsAt?: number; #limited = false;
  #result?: Message;

  read(value: unknown): AgentEvent[] {
    if (!value || typeof value !== 'object') return [];
    const m = value as Message;
    if (typeof m.session_id === 'string') this.#session = m.session_id;
    if (m.type === 'system' && m.subtype === 'init') {
      this.#model = m.model;
      return [{ type: 'status', text: 'Думаю' }];
    }
    if (m.type === 'rate_limit_event') {
      this.#limited = m.rate_limit_info?.status === 'rejected';
      this.#resetsAt = m.rate_limit_info?.resetsAt;
    }
    if (m.type === 'result') this.#result = m;
    if (m.type === 'assistant') {
      if (m.error) { this.#errorCode = m.error; return []; }
      if (m.parent_tool_use_id) return [];
      return (Array.isArray(m.message?.content) ? m.message.content : []).flatMap((b): AgentEvent[] => {
        if (b.type === 'tool_use') return [{ type: 'status', text: describe(b) }];
        if (b.type === 'thinking') return [{ type: 'status', text: 'Думаю' }];
        if (b.type === 'text' && b.text) return [{ type: 'status', text: 'Пишу ответ' }, { type: 'text', text: b.text }];
        return [];
      });
    }
    return [];
  }

  /** Итог после завершения процесса. */
  finish(p: ProcessResult): AgentEvent {
    const r = this.#result;
    if (r && !r.is_error && r.subtype === 'success' && p.code === 0) {
      return {
        type: 'done', text: r.result?.trim() || 'Claude закончил, но ничего не написал.',
        model: this.#model, sessionId: this.#session, denied: r.permission_denials?.length ?? 0,
      };
    }
    return { type: 'error', message: this.#explain(p) };
  }

  #explain(p: ProcessResult): string {
    const details = (this.#result?.result || p.stderr || '').trim().slice(0, 500);
    if (this.#errorCode === 'authentication_failed' || /not logged in/i.test(details)) return LOGIN_HELP;
    if (this.#limited || this.#errorCode === 'rate_limit' || /(usage|session|weekly) limit/i.test(details)) {
      const when = this.#resetsAt
        ? ` Обновится ${new Date(this.#resetsAt * 1000).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.` : '';
      return `Лимит подписки Claude исчерпан.${when}`;
    }
    if (this.#errorCode === 'billing_error') return 'Claude сообщает о проблеме с оплатой подписки. Проверь её на claude.ai.';
    if (/requires usage credits/i.test(details)) return 'Эта модель не входит в твою подписку и требует отдельных платных кредитов. Выбери другую в карточке Claude.';
    return commonProblem('Claude', p, details) ?? otherProblem('Claude', p, details, !!this.#result);
  }
}

export const claude: AgentAdapter = {
  id: 'claude',
  program: 'claude',
  keyVar: 'ANTHROPIC_API_KEY',
  drawsWithCode: true,

  async check(file, env, cwd) {
    const version = await capture({ file, args: ['--version'], cwd, env });
    const number = /^(\S+) \(Claude Code\)/.exec(version.stdout.trim())?.[1];
    if (!number) return { state: 'error', message: 'Программа не отвечает как Claude. Укажи другой путь или переустанови её.' };
    const auth = await capture({ file, args: ['auth', 'status'], cwd, env });
    try {
      const status = JSON.parse(auth.stdout) as { loggedIn?: boolean; authMethod?: string };
      if (!status.loggedIn) return { state: 'login', message: LOGIN_HELP, version: number };
      // Вход не через подписку может означать отдельную оплату за каждый запрос.
      if (status.authMethod === 'api_key' && env.ANTHROPIC_API_KEY) return { state: 'ready', message: 'Свободен', version: number };
      if (status.authMethod !== 'claude.ai') {
        return { state: 'login', version: number, message: 'Вход выполнен не по подписке, за запросы могла бы идти отдельная оплата. Выполни в «Терминале» claude auth login и войди через Claude.' };
      }
    } catch { return { state: 'error', message: 'Не удалось узнать, выполнен ли вход. Нажми «Проверить снова».', version: number }; }
    return { state: 'ready', message: 'Свободен', version: number };
  },

  // Команды со списком моделей у claude нет. Это постоянные короткие имена из официальной документации
  // (code.claude.com/docs/en/model-config): каждое указывает на свежую модель. Список можно изменить в приложении.
  async listModels() { return null; },
  // fable здесь нет намеренно: на подписке Pro она требует отдельных платных кредитов.
  defaultModels: ['opus', 'sonnet', 'haiku'],

  start(o, onEvent) {
    const { ask } = o;
    if (!ask || !(o.edit || o.tools?.length)) return launch(o, { args: claudeArgs(o), input: claudeInput(o) }, new ClaudeReader(), onEvent);
    return prepared('Claude', async () => {
      const server = await askServer((tool, input) => claudeDecision(ask, tool, input, o));
      const { mcpServers } = JSON.parse(server.config);
      const config = JSON.stringify({ mcpServers: { ...Object.fromEntries((o.tools ?? []).map((t) => [t.name, claudeServer(t)])), ...mcpServers } });
      const run = launch(o, { args: claudeArgs(o, config), input: claudeInput(o) }, new ClaudeReader(), onEvent);
      return { done: run.done.finally(() => server.close()), stop: () => run.stop() };
    }, onEvent);
  },
};
