import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isTheme, type Theme } from '../shared/daytime.ts';
import { cleanMe, type Me } from '../shared/me.ts';
import { AGENT_IDS, type AgentId } from '../shared/types.ts';

export interface Settings {
  projectDir: string | null;
  programs: Partial<Record<AgentId, string>>;
  /** Выбранная модель каждого агента. */
  models: Partial<Record<AgentId, string>>;
  /** Свой список моделей там, где программа его не отдаёт. */
  modelLists: Partial<Record<AgentId, string[]>>;
  /** Без кого человек решил обойтись. */
  skipped: AgentId[];
  /** Кто хоть раз был готов к работе. */
  met: AgentId[];
  /** Имя и внешность человека в офисе. */
  me: Me;
  theme: Theme;
  /** Мастер первого запуска пройден. */
  setupDone: boolean;
}

/** Имя модели уходит в аргумент программы, поэтому допускаем только безопасный вид. */
export const isModelId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][\w.:/[\]-]{0,99}$/i.test(value);

/** Личные настройки. Лежат в папке данных приложения у каждого пользователя. */
export class SettingsStore {
  readonly data: Settings = { projectDir: null, programs: {}, models: {}, modelLists: {}, skipped: [], met: [], me: cleanMe(null), theme: 'time', setupDone: false };
  readonly #file: string;
  constructor(file: string) {
    this.#file = file;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<Settings> | null;
      if (typeof saved?.projectDir === 'string') this.data.projectDir = saved.projectDir;
      // Кто уже пользовался приложением до появления мастера, тому он сам не открывается.
      this.data.setupDone = saved?.setupDone === true || (saved?.setupDone === undefined && !!this.data.projectDir);
      if (Array.isArray(saved?.skipped)) this.data.skipped = AGENT_IDS.filter((id) => saved.skipped!.includes(id));
      if (Array.isArray(saved?.met)) this.data.met = AGENT_IDS.filter((id) => saved.met!.includes(id));
      this.data.me = cleanMe(saved?.me);
      if (isTheme(saved?.theme)) this.data.theme = saved.theme;
      for (const id of AGENT_IDS) {
        const path = saved?.programs?.[id];
        if (typeof path === 'string') this.data.programs[id] = path;
        const model = saved?.models?.[id];
        if (isModelId(model)) this.data.models[id] = model;
        const list = saved?.modelLists?.[id];
        if (Array.isArray(list) && list.length) this.data.modelLists[id] = list.filter(isModelId);
      }
    } catch { /* первого запуска или испорченного файла не боимся: берём значения по умолчанию */ }
  }
  save(): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(`${this.#file}.tmp`, this.#file);
  }
}
