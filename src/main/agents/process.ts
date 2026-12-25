import { execFile, spawn } from 'node:child_process';

export interface ProcessOptions {
  file: string; args: string[]; cwd: string; env: Record<string, string>;
  input?: string;
  /** Ввод остаётся открытым: с программой можно переписываться. */
  interactive?: boolean;
  onStdout?: (chunk: Buffer) => void;
  /** Следить за всеми потомками: MCP-серверы агент запускает в отдельных группах, и остановка группы их не касается. */
  track?: boolean;
}
export interface ProcessResult { code: number | null; stderr: string; spawnError?: NodeJS.ErrnoException }
export interface RunningProcess { done: Promise<ProcessResult>; stop(): Promise<void>; write(text: string): void }

const live = new Set<RunningProcess>();
export const liveCount = () => live.size;
export const stopAll = async () => { await Promise.all([...live].map((p) => p.stop())); };

// Сторож на случай, если приложение завершили принудительно. Он ждёт, пока приложение держит его ввод открытым.
// Приложение исчезло: ввод закрылся, сторож останавливает группу агента. Текст задания сюда не попадает.
const GUARD = 'read -r _; kill -TERM "-$1" 2>/dev/null; sleep 2; kill -KILL "-$1" 2>/dev/null';
function guard(pid: number): () => void {
  const watcher = spawn('/bin/sh', ['-c', GUARD, 'guard', String(pid)], { detached: true, env: { PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'ignore'] });
  watcher.on('error', () => { /* без сторожа обычная остановка всё равно работает */ });
  watcher.stdin.on('error', () => {});
  return () => { watcher.kill('SIGKILL'); };
}

/** Все процессы Mac: номер, родитель, время запуска. По времени отличаем процесс от нового с тем же номером. */
const processes = () => new Promise<{ pid: number; parent: number; born: string }[]>((resolve) => {
  execFile('/bin/ps', ['-axo', 'pid=,ppid=,lstart='], { env: { LC_ALL: 'C' }, maxBuffer: 8e6 }, (_error, out) => {
    resolve((out || '').split('\n').flatMap((line) => { const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line); return m ? [{ pid: Number(m[1]), parent: Number(m[2]), born: m[3]! }] : []; }));
  });
});
/** Запоминает потомков, пока агент работает, и завершает тех, кто его пережил. */
function family(root: number) {
  const seen = new Map<number, string>();
  const look = async () => {
    const all = await processes(), ours = new Set([root, ...seen.keys()]);
    for (let size = 0; size !== ours.size;) { size = ours.size; for (const p of all) if (ours.has(p.parent) && !ours.has(p.pid)) { ours.add(p.pid); seen.set(p.pid, p.born); } }
    return all.filter((p) => seen.get(p.pid) === p.born);
  };
  void look();
  const timer = setInterval(() => void look(), 1000);
  return {
    look,
    async sweep() {
      clearInterval(timer);
      // Обычный сервер выходит сам, как только агент закрыл связь. Остальных просим, потом заставляем.
      for (const signal of [null, 'SIGTERM', 'SIGKILL'] as const) {
        const left = await look();
        if (!left.length) return;
        if (signal) for (const p of left) { try { process.kill(p.pid, signal); } catch { /* уже вышел */ } }
        await new Promise((resolve) => { setTimeout(resolve, 400); });
      }
    },
  };
}

/**
 * Запускает программу агента без shell, в собственной группе процессов.
 * Остановка действует на всю группу: и на агента, и на всё, что он успел запустить.
 */
export function runProcess(o: ProcessOptions, graceMs = 2000): RunningProcess {
  const child = spawn(o.file, o.args, { cwd: o.cwd, env: o.env, detached: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
  const dismissGuard = child.pid ? guard(child.pid) : () => {};
  const kin = o.track && child.pid ? family(child.pid) : null;
  let stderr = '';
  let spawnError: NodeJS.ErrnoException | undefined;
  let closed = false;
  const killGroup = (signal: NodeJS.Signals) => {
    if (!child.pid) return;
    try { process.kill(-child.pid, signal); } catch { /* группы уже нет */ }
  };
  const done = new Promise<ProcessResult>((resolve) => {
    const finish = async (code: number | null) => {
      if (closed) return;
      closed = true;
      if (kin) await kin.sweep();
      live.delete(running);
      resolve({ code, stderr: stderr.trim(), spawnError });
    };
    child.on('error', (error) => { spawnError = error; if (!child.pid) void finish(null); });
    child.on('exit', () => { dismissGuard(); killGroup('SIGKILL'); }); // главный процесс вышел: добираем оставшихся помощников
    child.on('close', (code) => void finish(code));
  });
  child.stdout.on('data', (chunk: Buffer) => o.onStdout?.(chunk));
  child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on('error', () => { /* программа вышла раньше, чем дочитала задание */ });
  if (o.interactive) child.stdin.write(o.input ?? ''); else child.stdin.end(o.input ?? '');
  const running: RunningProcess = {
    done,
    write(text) { if (child.stdin.writable) child.stdin.write(text); },
    async stop() {
      if (!closed) {
        if (kin) await kin.look();
        killGroup('SIGTERM');
        const timer = setTimeout(() => killGroup('SIGKILL'), graceMs);
        await done;
        clearTimeout(timer);
      }
    },
  };
  live.add(running);
  return running;
}

/** Короткая проверочная команда с ограничением по времени. */
export async function capture(o: Omit<ProcessOptions, 'onStdout'>, timeoutMs = 15000) {
  const chunks: Buffer[] = [];
  const running = runProcess({ ...o, onStdout: (chunk) => chunks.push(chunk) });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; void running.stop(); }, timeoutMs);
  const result = await running.done;
  clearTimeout(timer);
  return { ...result, timedOut, stdout: Buffer.concat(chunks).toString('utf8') };
}
