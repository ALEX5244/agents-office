// Запускает версию из папки проекта, а с переменной APP готовое приложение, причём как из Finder: почти без окружения.
import { join } from 'node:path';
import { _electron } from 'playwright-core';
// more: переменные поверх обычных. Связка ключей в тестах ненастоящая.
export function launchOffice(data, more = {}) {
  const args = [`--user-data-dir=${data}`, '--use-mock-keychain'];
  if (!process.env.APP) return _electron.launch({ args: ['.', ...args], env: { ...process.env, ...more } });
  const { HOME, USER, LOGNAME, TMPDIR, SHELL } = process.env;
  return _electron.launch({ executablePath: join(process.env.APP, 'Contents/MacOS/OfficeAgents'), args, cwd: '/', env: { HOME, USER, LOGNAME, TMPDIR, SHELL, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...more } });
}
