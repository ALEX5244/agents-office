import { execFile } from 'node:child_process';
import { agentEnv, findProgram } from './env.ts';

export interface GitResult { code: number; out: string; err: string }

/**
 * Запускает git без shell. Хуки и фоновые помощники проекта отключены: приложение не должно
 * выполнять чужие команды. Не входит в список процессов агентов, поэтому «Стоп» и выход не обрывают git на полпути.
 */
export function git(cwd: string, args: string[], extra: Record<string, string> = {}): Promise<GitResult> {
  const file = findProgram('git', process.env) ?? '/usr/bin/git';
  return new Promise((resolve) => {
    execFile(file, ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '--literal-pathspecs', ...args], {
      cwd, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8',
      env: { ...agentEnv(process.env), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...extra },
    }, (error, out, err) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, out, err: err.trim() });
    });
  });
}

/** На Mac без инструментов Apple /usr/bin/git только открывает окно установки, поэтому сначала спрашиваем xcode-select. */
export async function gitProblem(): Promise<string | null> {
  const file = findProgram('git', process.env);
  if (file === '/usr/bin/git') {
    const ok = await new Promise<boolean>((resolve) => { execFile('/usr/bin/xcode-select', ['-p'], (error) => resolve(!error)); });
    if (!ok) return 'Для правок нужна программа git. Открой «Терминал», выполни xcode-select --install, дождись установки и попробуй снова.';
  }
  if (!file) return 'Для правок нужна программа git, но она не найдена.';
  const version = /(\d+)\.(\d+)/.exec((await git('/', ['--version'])).out);
  if (!version || Number(version[1]) * 100 + Number(version[2]) < 240) return 'Версия git слишком старая: нужна 2.40 или новее. Обнови инструменты Apple через «Системные настройки» → «Основные» → «Обновление ПО».';
  return null;
}
