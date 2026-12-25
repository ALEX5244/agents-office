import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

// Программам агентов передаём только этот список. Ключи API и прочие переменные туда не попадают,
// поэтому случайной отдельной оплаты не будет.
const PASS = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS'];

export function searchDirs(env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME ?? '';
  return [...new Set([
    join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin',
    join(home, '.npm-global/bin'), join(home, '.volta/bin'), join(home, '.bun/bin'),
    ...(env.PATH ?? '').split(delimiter),
    '/usr/bin', '/bin', '/usr/sbin', '/sbin',
  ].filter((dir) => dir.startsWith('/')))];
}

export function agentEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of PASS) if (env[key]) out[key] = env[key]!;
  out.LANG ??= 'en_US.UTF-8'; // у приложения, открытого из Finder, язык не задан
  out.PATH = searchDirs(env).join(delimiter);
  return out;
}

export function isProgram(path: string): boolean {
  try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; }
}

/** Приложение, открытое из Finder, не видит PATH терминала, поэтому ищем сами. */
export function findProgram(name: string, env: NodeJS.ProcessEnv): string | null {
  return searchDirs(env).map((dir) => join(dir, name)).find(isProgram) ?? null;
}
