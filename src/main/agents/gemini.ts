import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { AgentEvent } from '../../shared/types.ts';
import { commonProblem, freeSearch, launch, otherProblem, rules, toolQuestion, type AgentAdapter, type Reader, type StartOptions, type ToolServer } from './adapter.ts';
import { freshPictures, photoType } from '../photos.ts';
import { inside } from './codex.ts';
import { capture, type ProcessResult } from './process.ts';
import { converse, prepared, Rpc } from './rpc.ts';

const LOGIN_HELP = 'Нужно войти: открой «Терминал», выполни agy login и нажми «Проверить снова».';

// Проверено на agy 1.6.4: `agy --help`, antigravity.google/docs/cli/headless и /docs/permissions, пробные запуски.
// Настройки действуют на один запуск и никуда не сохраняются. Запрет сильнее любых разрешений пользователя.
const settings = (edit?: boolean, forbidden?: string) => JSON.stringify({
  // accept-edits разрешает правки только в рабочей папке, команды по-прежнему запрещены.
  agentMode: edit ? 'accept-edits' : '', toolPermission: 'request-review', allowNonWorkspaceAccess: false, enableTerminalSandbox: true,
  permissions: { deny: [...(edit ? [] : ['write_file(*)']), ...(forbidden ? [`read_file(${forbidden})`] : []), 'command(*)', 'execute_url(*)', 'mcp(*)'] },
});
export function geminiArgs(o: Pick<StartOptions, 'model' | 'sessionId' | 'edit' | 'forbidden'>): string[] {
  return [
    '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--no-server', // без общего фонового сервера: после задания ничего не остаётся
    '--sandbox', '--settings', settings(o.edit, o.forbidden),
    ...(o.model ? ['--model', o.model] : []),
    ...(o.sessionId ? ['--conversation', o.sessionId] : []),
  ];
}
export const geminiInput = (text: string, edit?: boolean) => `${JSON.stringify({ event: 'user', message: { content: `${rules('gemini', edit)}\n\nЗадание: ${text}` } })}\n`;

interface Step { state?: string; step_type?: string; tool_name?: string; text_delta?: string; tool_info?: { parameters?: Record<string, unknown>; error?: { message?: string } } }
interface Result { status?: string; response?: string; error?: string; conversation_id?: string; denied_actions?: unknown[] }
interface Message { event?: string; step_update?: Step; result?: Result }

function describe(step: Step): string {
  const path = step.tool_info?.parameters?.Path;
  switch (step.tool_name) {
    case 'read_file': case 'view_file': return typeof path === 'string' ? `Читаю ${basename(path)}` : 'Читаю файл';
    case 'write_file': case 'write_to_file': case 'replace_file_content': case 'multi_replace_file_content':
      return typeof path === 'string' ? `Правлю ${basename(path)}` : 'Правлю файл';
    case 'find_by_name': case 'list_dir': return 'Смотрю, какие есть файлы';
    case 'grep_search': return 'Ищу в файлах';
    case 'call_mcp_tool': return 'Обращаюсь к инструменту';
    case 'search_web': return 'Ищу в интернете';
    case 'read_url_content': return 'Читаю сайт';
    case 'generate_image': return 'Рисую';
    default: return 'Работаю';
  }
}

export class GeminiReader implements Reader {
  #result?: Result; #denied = 0;
  readonly #model?: string;
  constructor(model?: string) { this.#model = model; }

  read(value: unknown): AgentEvent[] {
    if (!value || typeof value !== 'object') return [];
    const m = value as Message;
    if (m.event === 'init') return [{ type: 'status', text: 'Думаю' }];
    if (m.event === 'result') { this.#result = m.result; return []; }
    const step = m.step_update;
    if (m.event !== 'step_update' || !step) return [];
    if (step.step_type === 'tool') {
      if (step.state === 'ERROR' && /permission/i.test(step.tool_info?.error?.message ?? '')) this.#denied++;
      return step.state === 'ACTIVE' ? [{ type: 'status', text: describe(step) }] : [];
    }
    if (step.step_type === 'agent_response' && step.text_delta) return [{ type: 'status', text: 'Пишу ответ' }, { type: 'text', text: step.text_delta }];
    return [];
  }

  finish(p: ProcessResult): AgentEvent {
    const r = this.#result;
    const denied = Math.max(this.#denied, r?.denied_actions?.length ?? 0);
    if (r?.status === 'SUCCESS' && p.code === 0) {
      const text = r.response?.trim();
      if (text) return { type: 'done', text, model: this.#model, sessionId: r.conversation_id, denied };
      // agy прерывает работу после отклонённого действия, но всё равно сообщает «SUCCESS».
      return { type: 'error', message: denied
        ? 'Gemini попытался сделать то, что запрещено: выйти за пределы папки или выполнить команду. Он получил отказ и остановился без ответа. Уточни задание и попробуй ещё раз.'
        : 'Gemini закончил, но ничего не написал. Попробуй ещё раз.' };
    }
    const details = (r?.error || p.stderr).trim().slice(0, 500);
    if (/not signed in|authentication required|unauthenticated/i.test(details)) return { type: 'error', message: LOGIN_HELP };
    if (/invalid model selection/i.test(details)) return { type: 'error', message: 'Эта модель недоступна для твоего аккаунта Google. Выбери другую в карточке Gemini.' };
    return { type: 'error', message: commonProblem('Gemini', p, details) ?? otherProblem('Gemini', p, details, !!r) };
  }
}

// Режим с вопросами. Проверено на agy 1.6.4: `agy acp --help`, antigravity.google/docs/cli/acp и пробные запуски.
// Обычный режим `agy -p` спрашивать не умеет: сразу отказывает.
type Decision = 'ask' | 'allow' | 'deny';
interface ToolCall { toolCallId?: string; name?: string; kind?: string; args?: Record<string, unknown>; locations?: { path?: string }[]; status?: string; rawOutput?: unknown }
export function geminiDecision(call: ToolCall, cwd: string, o: Pick<StartOptions, 'edit' | 'tools'> & { home?: string } = { edit: true }): Decision {
  const tools = o.tools ?? [];
  if (call.name === 'call_mcp_tool') return tools.some((t) => t.name === call.args?.ServerName) && typeof call.args?.ToolName === 'string' ? 'ask' : 'deny';
  if (!o.edit && (call.name === 'run_command' || call.kind === 'edit')) return 'deny';
  // BypassSandbox: просьба выполнить команду вне защиты, то есть за пределами копии.
  if (call.name === 'run_command') return call.args?.BypassSandbox || typeof call.args?.CommandLine !== 'string' ? 'deny' : 'ask';
  if (call.name === 'search_web' || call.name === 'read_url_content') return freeSearch(o) ? 'allow' : 'ask';
  if (call.name === 'generate_image') return 'allow'; // картинка сохраняется у самой программы, не в проекте
  if (['read', 'edit'].includes(call.kind ?? '')) {
    const paths = [call.args?.Path, ...(call.locations ?? []).map((l) => l.path)].filter((p): p is string => typeof p === 'string');
    return paths.length && paths.every((path) => inside(cwd, path) || (call.kind === 'read' && !!o.home
      && tools.some((t) => inside(join(cache(o.home!), t.name), path)))) ? 'allow' : 'deny';
  }
  return 'deny';
}

/** Сюда agy складывает описания подключённых инструментов и сам их читает. */
const cache = (home: string) => join(home, '.gemini/antigravity-cli/mcp');

/** Настройки на один запуск этот режим не принимает. Поэтому проверяем, не разрешено ли что-то заранее в личных. */
export function geminiSettingsProblem(home: string): string | null {
  let text: string;
  try { text = readFileSync(join(home, '.gemini/antigravity-cli/settings.json'), 'utf8'); }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'Не удалось проверить настройки разрешений Gemini.'; }
  try {
    const s = JSON.parse(text);
    const allow: unknown = s.permissions?.allow ?? [];
    const open = !Array.isArray(allow) || allow.some((rule) => !/^(read_file|read_url)\(/.test(String(rule)));
    if (!open && !s.allowNonWorkspaceAccess && [undefined, 'request-review', 'strict'].includes(s.toolPermission)) return null;
  } catch { /* непонятные настройки считаем небезопасными */ }
  return 'В личных настройках Antigravity CLI что-то разрешено без вопросов, поэтому приложение не даёт Gemini править файлы и пользоваться инструментами. Открой agy в «Терминале», выполни /permissions и убери разрешения, а в /config верни Request Review.';
}

function problem(p: ProcessResult, details: string): string {
  if (/not signed in|authentication required|unauthenticated/i.test(details)) return LOGIN_HELP;
  if (/invalid model|unknown model|model .*not (found|recognized|available)/i.test(details)) return 'Эта модель недоступна для твоего аккаунта Google. Выбери другую в карточке Gemini.';
  return commonProblem('Gemini', p, details) ?? otherProblem('Gemini', p, details, !!details);
}

/** Ключ сетевого сервера agy хранила бы открытым текстом, поэтому передаём его только на время разговора и не через аргументы. */
const sessionServer = (t: ToolServer, env: Record<string, string>) => ({ type: 'http', name: t.name, url: t.url, headers: [{ name: 'Authorization', value: `Bearer ${env[t.keys[0]!] ?? ''}` }] });

const HOW = 'Файлы меняй только своим инструментом правки: команды в терминале могут читать копию, но не записывать в неё.';
function geminiSession(o: StartOptions, ask: NonNullable<StartOptions['ask']>, onEvent: (event: AgentEvent) => void) {
  return async (rpc: Rpc) => {
    const asked = new Set<string>(), refused = new Set<string>();
    let all = '', last = '', unasked = false, no = false;
    const status = (text: string) => onEvent({ type: 'status', text });
    rpc.onRequest = async (method, p) => {
      if (method !== 'session/request_permission') throw new Error('Приложение этого не разрешает');
      const call: ToolCall = p.toolCall ?? {};
      const decision = geminiDecision(call, o.cwd, { edit: o.edit, tools: o.tools, home: o.env.HOME });
      const yes = decision === 'allow' || (decision === 'ask' && await ask(call.name === 'call_mcp_tool' ? toolQuestion(String(call.args?.ServerName), String(call.args?.ToolName), call.args?.Arguments) : ['search_web', 'read_url_content'].includes(String(call.name))
        ? { kind: 'search', text: String(call.args?.query ?? call.args?.Query ?? call.args?.Url ?? JSON.stringify(call.args ?? {})) } : { kind: 'command', text: String(call.args?.CommandLine) }));
      if (decision === 'ask' && !yes) no = true;
      if (yes) asked.add(String(call.toolCallId)); else refused.add(String(call.toolCallId));
      const option = p.options?.find((x: any) => x.kind === (yes ? 'allow_once' : 'reject_once')); // «всегда» не выбираем никогда
      return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
    };
    rpc.onNotice = (method, p) => {
      const u = p.update ?? {};
      if (method !== 'session/update') return;
      if (u.sessionUpdate === 'agent_thought_chunk') status('Думаю');
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.text) { all += u.content.text; last += u.content.text; status('Пишу ответ'); }
      if (u.sessionUpdate === 'tool_call') { last = ''; status(u.name === 'run_command' ? 'Работаю с командой' : describe({ tool_name: u.name, tool_info: { parameters: u.args } })); }
      if (u.sessionUpdate === 'tool_call_update') {
        if (u.status === 'failed' && /permission/i.test(JSON.stringify(u.rawOutput ?? ''))) refused.add(String(u.toolCallId));
        // Команда или инструмент сработали без вопроса: такого быть не должно, работу прекращаем.
        if (['run_command', 'call_mcp_tool'].includes(u.name) && u.status === 'completed' && !asked.has(String(u.toolCallId))) { unasked = true; void rpc.stop(); }
      }
    };
    try {
      await rpc.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'office-agents', version: '0.1.0' } });
      const { sessionId } = await rpc.call('session/new', { cwd: o.cwd, mcpServers: (o.tools ?? []).filter((t) => t.kind === 'http' && t.keys.length).map((t) => sessionServer(t, o.env)) });
      await rpc.call('session/set_mode', { sessionId, modeId: o.edit ? 'accept-edits' : 'default' });
      if (o.model) await rpc.call('session/set_model', { sessionId, modelId: o.model });
      status('Думаю');
      const end = await rpc.call('session/prompt', { sessionId, prompt: [{ type: 'text', text: `${rules('gemini', o.edit, o.tools)}${o.edit ? ` ${HOW}` : ''}\n\nЗадание: ${o.text}` },
        ...(o.photos ?? []).map((path) => ({ type: 'image', mimeType: photoType(path), data: readFileSync(path).toString('base64') }))] });
      if (unasked) throw new Error(''); // программа успела закончить раньше, чем её остановили
      if (end.stopReason !== 'end_turn') throw new Error(`работа прервана (${end.stopReason})`);
      // После отказа agy часто просто останавливается. Это решение человека, а не поломка.
      const text = (last || all).trim() || (no ? 'Ты не разрешил действие, и Gemini на этом остановился.' : '');
      if (!text) throw new Error(refused.size ? 'действие запрещено приложением, работа остановлена без ответа' : 'работа закончена, но ответа нет');
      return { type: 'done' as const, text, model: o.model, sessionId: String(sessionId), denied: refused.size };
    } catch (error) {
      throw unasked ? new Error('действие выполнилось без вопроса, поэтому приложение остановило работу') : error;
    }
  };
}

/** Об исчерпанном лимите agy иногда сообщает как об обычном ответе. Длинный ответ, где это лишь упомянуто, не трогаем. */
const limitAnswer = (event: AgentEvent): AgentEvent => (event.type === 'done' && event.text.length < 400 && /^\W*(individual )?quota (reached|exceeded)/i.test(event.text)
  ? { type: 'error', message: commonProblem('Gemini', { code: 0, stdout: '', stderr: '' } as unknown as ProcessResult, event.text)! } : event);

export const gemini: AgentAdapter = {
  id: 'gemini',
  program: 'agy',
  photosBreakSession: true,
  pictures: (home, sessionId, since) => freshPictures(join(home, '.gemini/antigravity-cli/brain', sessionId), since),

  async check(file, env, cwd) {
    const version = await capture({ file, args: ['--version'], cwd, env });
    const number = /^(\d+\.\d+\.\d+\S*)$/m.exec(version.stdout.trim())?.[1];
    if (!number) return { state: 'error', message: 'Программа не отвечает как Antigravity CLI. Укажи другой путь или переустанови её.' };
    const auth = await capture({ file, args: ['login', '--status'], cwd, env });
    const text = `${auth.stdout}\n${auth.stderr}`;
    // Адрес почты из ответа не показываем и не сохраняем.
    if (/^signed in as .*oauth/im.test(text)) return { state: 'ready', message: 'Свободен', version: number };
    if (/not signed in/i.test(text)) return { state: 'login', message: LOGIN_HELP, version: number };
    if (/signed in/i.test(text)) {
      return { state: 'login', version: number, message: 'Вход выполнен не через аккаунт Google, за запросы могла бы идти отдельная оплата. Выполни в «Терминале» agy login.' };
    }
    return { state: 'error', message: 'Не удалось узнать, выполнен ли вход. Нажми «Проверить снова».', version: number };
  },

  async listModels(file, env, cwd) {
    const result = await capture({ file, args: ['--no-server', 'models'], cwd, env });
    return result.stdout.split('\n').flatMap((line) => {
      const m = /^([a-z0-9][\w.-]*)\t\s*(.+)$/i.exec(line.trim());
      return m ? [{ id: m[1]!, name: m[2]! }] : [];
    });
  },

  start(o, tell) {
    const { ask } = o, onEvent = (event: AgentEvent) => tell(limitAnswer(event));
    // Обычный режим agy принимает только текст, фото понимает режим с вопросами.
    if (ask && (o.edit || o.tools?.length || o.photos?.length)) {
      return prepared('Gemini', async () => {
        const unsafe = geminiSettingsProblem(o.env.HOME ?? '');
        if (unsafe) throw new Error(unsafe);
        return converse(new Rpc(o.file, ['acp', '--sandbox'], o.cwd, o.env), geminiSession(o, ask, onEvent), problem, onEvent);
      }, onEvent);
    }
    return launch(o, { args: geminiArgs(o), input: geminiInput(o.text, o.edit) }, new GeminiReader(o.model), onEvent);
  },
};
