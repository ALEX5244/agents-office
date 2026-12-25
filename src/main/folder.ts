import { realpathSync, statSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';

const PRIVATE = ['.claude', '.codex', '.gemini', '.ssh', '.config', '.aws', '.gnupg', 'Library/Keychains'];
const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith('../') && !isAbsolute(path));
};

/** Папка для агента: настоящий путь или понятная причина отказа. */
export function checkFolder(dir: string, home: string, appData: string): { dir: string } | { error: string } {
  let real: string;
  try {
    real = realpathSync.native(dir);
    if (!statSync(real).isDirectory()) return { error: 'Это не папка.' };
  } catch { return { error: 'Папка не найдена или к ней нет доступа. Выбери её заново.' }; }
  const resolve = (path: string) => { try { return realpathSync.native(path); } catch { return path; } };
  for (const path of [...PRIVATE.map((name) => join(home, name)), appData].map(resolve)) {
    if (inside(real, path) || inside(path, real)) {
      return { error: 'Эту папку выбрать нельзя: в ней лежат личные данные и файлы входа. Выбери папку одного проекта.' };
    }
  }
  return { dir: real };
}
