import type { AgentEvent } from '../../shared/types.ts';
import { jsonLines } from '../ndjson.ts';
import type { Run } from './adapter.ts';
import { runProcess, type ProcessResult, type RunningProcess } from './process.ts';

type Json = Record<string, any>;
type Done = Extract<AgentEvent, { type: 'done' }>;

/** Разговор с программой агента: JSON-RPC, по одному сообщению в строке. */
export class Rpc {
  #id = 0;
  #waiting = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void }>();
  readonly #proc: RunningProcess;
  readonly #exited: Promise<never>;
  /** Программа спрашивает нас. Всё непонятное должно получать отказ. */
  onRequest: (method: string, params: Json) => unknown = () => { throw new Error('Не поддерживается'); };
  onNotice: (method: string, params: Json) => void = () => {};

  constructor(file: string, args: string[], cwd: string, env: Record<string, string>) {
    const lines = jsonLines((value) => { if (value && typeof value === 'object') void this.#take(value as Json); });
    this.#proc = runProcess({ file, args, cwd, env, interactive: true, track: true, onStdout: lines.push }, 500);
    this.#exited = this.#proc.done.then(() => { throw new Error(''); });
    this.#exited.catch(() => {});
  }
  get done(): Promise<ProcessResult> { return this.#proc.done; }
  stop() { return this.#proc.stop(); }
  #send(message: Json) { this.#proc.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); }

  async #take(m: Json) {
    if (typeof m.method === 'string') {
      if (m.id === undefined) return this.onNotice(m.method, m.params ?? {});
      try { this.#send({ id: m.id, result: await this.onRequest(m.method, m.params ?? {}) }); }
      catch (error) { this.#send({ id: m.id, error: { code: -32601, message: (error as Error).message } }); }
      return;
    }
    const waiter = this.#waiting.get(m.id);
    this.#waiting.delete(m.id);
    if (m.error) waiter?.reject(new Error(String(m.error.message ?? 'ошибка'))); else waiter?.resolve(m.result ?? {});
  }
  call(method: string, params: Json): Promise<Json> {
    const id = ++this.#id;
    const answer = new Promise<Json>((resolve, reject) => { this.#waiting.set(id, { resolve, reject }); });
    this.#send({ id, method, params });
    return this.until(answer);
  }
  notify(method: string) { this.#send({ method }); }
  /** Ждать, но не дольше, чем живёт программа. */
  until<T>(promise: Promise<T>): Promise<T> { promise.catch(() => {}); return Promise.race([promise, this.#exited]); }
}

/** Проводит одно задание. После ответа программа больше не нужна и завершается вместе со всеми помощниками. */
export function converse(rpc: Rpc, session: (rpc: Rpc) => Promise<Done>, problem: (p: ProcessResult, details: string) => string, onEvent: (event: AgentEvent) => void): Run {
  let stopped = false;
  const done = (async () => {
    let last: AgentEvent;
    try {
      last = await session(rpc);
      await rpc.stop();
    } catch (error) {
      await rpc.stop();
      const p = await rpc.done;
      last = { type: 'error', message: problem(p, ((error as Error).message || p.stderr).trim().slice(0, 500)) };
    }
    onEvent(stopped ? { type: 'stopped' } : last);
  })();
  return { done, stop() { stopped = true; return rpc.stop(); } };
}

/** Запуск, которому нужна подготовка. «Стоп» во время подготовки тоже действует. */
export function prepared(name: string, prepare: () => Promise<Run>, onEvent: (event: AgentEvent) => void): Run {
  let run: Run | undefined, stopped = false;
  const done = (async () => {
    try { run = await prepare(); }
    catch (error) { return onEvent(stopped ? { type: 'stopped' } : { type: 'error', message: `Не получилось запустить ${name}. ${(error as Error).message}` }); }
    if (stopped) await run.stop();
    await run.done;
  })();
  return { done, async stop() { stopped = true; await run?.stop(); } };
}
