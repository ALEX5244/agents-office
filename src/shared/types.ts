import type { Theme } from './daytime.ts';
import type { Me } from './me.ts';
import type { Media, Montage } from './montage.ts';

export const AGENT_IDS = ['claude', 'codex', 'gemini'] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export type AgentState = 'ready' | 'login' | 'missing' | 'error';

/** Что показать в карточке агента. */
export interface AgentInfo {
  id: AgentId;
  state: AgentState;
  message: string;
  version?: string;
  path?: string;
  /** Путь указан человеком, а не найден автоматически. */
  customPath?: boolean;
  models: Model[];
  /** Список моделей хранится в настройках, и его можно править. */
  modelsEditable: boolean;
  /** Человек решил обойтись без этого агента. */
  skipped: boolean;
  /** Хоть раз был готов к работе. Такой агент остаётся в офисе, даже если сломался или вышел из аккаунта. */
  met: boolean;
  /** Работает по API-ключу, а не по подписке. */
  hasKey: boolean;
  /** Выбранная модель. Пусто: решает сама программа. */
  model: string;
}

export interface Model { id: string; name: string }

export type AgentEvent =
  | { type: 'status'; text: string }
  | { type: 'text'; text: string }
  /** Агент ждёт решения человека. text: точная команда или запрос. */
  | { type: 'ask'; askId: string; kind: 'command' | 'search' | 'tool'; text: string }
  | { type: 'done'; text: string; model?: string; sessionId?: string; denied: number; /** Сколько раз человек ответил «Нет». */ refused?: number; changes?: ChangeSet; note?: string; entry?: HistoryEntry;
    /** Прежние правки, которые вошли в эти. */ replaced?: string; images?: string[]; montage?: Montage }
  | { type: 'error'; message: string; entry?: HistoryEntry }
  | { type: 'stopped'; entry?: HistoryEntry };

export type Mode = 'own' | 'all' | 'chain';
export type Decision = 'accepted' | 'rejected' | 'replaced';
/** Одно выполненное задание в истории. */
export interface HistoryEntry {
  id: string;
  /** Общий номер у ответов одного сравнения или одной цепочки. */
  group: string; mode: Mode; step: number; steps: number;
  /** Общий номер у сообщений одного разговора. */
  thread: string;
  agent: AgentId; task: string; project: string; at: number; edit: boolean;
  status: 'running' | 'done' | 'error' | 'stopped';
  answer: string; model: string; seconds: number;
  /** Фото к заданию и картинки, созданные агентом: имена в хранилище приложения. */
  photos?: string[]; images?: string[];
  /** Видео и музыка к заданию, план монтажа и собранный по нему ролик. */
  media?: Media[]; montage?: Montage; video?: string;
  sessionId?: string; denied?: number; refused?: number; note?: string;
  files?: Pick<ChangedFile, 'path' | 'status' | 'added' | 'removed'>[];
  changeId?: string; decision?: Decision;
}
export interface RunRequest {
  agent: AgentId; text: string; model: string; edit: boolean;
  /** Результат предыдущего звена цепочки: идёт агенту вместе с заданием. */
  extra?: string;
  /** Номер правок предыдущего звена цепочки, с которых продолжать. */
  after?: string;
  mode: Mode; group: string; step: number; steps: number;
  /** Продолжить этот разговор. */
  thread?: string;
  photos?: string[];
  /** Имена приложенных видео и музыки. */
  media?: string[];
}

export interface ChangedFile { path: string; status: 'added' | 'modified' | 'deleted'; added: number; removed: number; patch: string }
export interface ChangeSet {
  id: string; project: string; files: ChangedFile[];
  /** Сколько файлов не поместилось в список. */
  more: number;
  /** Созданы агентом, но git их пропускает: в проект не войдут. */
  skipped: string[];
}
export interface PendingChange { agent: AgentId; task: string; answer: string; model: string; changes: ChangeSet }
export interface ChangeResult { ok: boolean; message: string }
export type EditStatus = { state: 'ready'; dirty: string[] } | { state: 'no-git' } | { state: 'unavailable'; message: string };

export interface AppState { setupDone: boolean; theme: Theme; me: Me; /** Кто был в офисе в прошлый раз. */ team: AgentId[]; projectDir: string | null; pending: PendingChange[]; history: HistoryEntry[] }

export interface FolderResult { projectDir: string | null; error?: string }

/** MCP-сервер, который хочет добавить человек. */
export interface ToolDraft { name: string; kind: 'stdio' | 'http'; /** Команда запуска или адрес. */ line: string; keys: { name: string; value: string }[]; agents: AgentId[] }
export interface ToolPlan { run: string; access: string[]; warnings: string[]; changes: string[] }
/** lost: записи в настройках программы больше нет; changed: её изменили вне приложения. */
export type ToolState = 'on' | 'off' | 'lost' | 'changed' | 'unavailable';
export interface ToolView { name: string; kind: 'stdio' | 'http'; what: string; keys: string[]; agents: Record<AgentId, ToolState> }
export interface OtherTool { name: string; what: string; off: boolean }
export interface ToolsView { tools: ToolView[]; others: Record<AgentId, OtherTool[]>; problems: Partial<Record<AgentId, string>> }

export interface OfficeApi {
  tools(): Promise<ToolsView>;
  /** Заготовка безопасного проверочного инструмента. */
  checkTool(): Promise<Pick<ToolDraft, 'name' | 'line'>>;
  planTool(draft: ToolDraft): Promise<ToolPlan | { error: string }>;
  addTool(draft: ToolDraft): Promise<ChangeResult>;
  setTool(name: string, id: AgentId, on: boolean): Promise<ChangeResult>;
  removeTool(name: string): Promise<ChangeResult>;
  getState(): Promise<AppState>;
  chooseFolder(): Promise<FolderResult>;
  /** Мастер первого запуска. */
  install(id: AgentId): Promise<ChangeResult>;
  cancelInstall(id: AgentId): Promise<void>;
  login(id: AgentId): Promise<ChangeResult>;
  /** Короткий настоящий запрос. */
  tryAgent(id: AgentId): Promise<ChangeResult>;
  skip(id: AgentId, value: boolean): Promise<AgentInfo>;
  setKey(id: AgentId, key: string): Promise<ChangeResult>;
  /** null: git готов. */
  gitProblem(): Promise<string | null>;
  installGit(): Promise<void>;
  finishSetup(): Promise<void>;
  setMe(me: Me): Promise<void>;
  setTheme(theme: Theme): Promise<void>;
  openLink(url: string): Promise<void>;
  /** Сохраняет фото у приложения и возвращает его имя. */
  addPhoto(data: Uint8Array): Promise<string>;
  /** Переводит HEIC и другие форматы, которых не понимает окно, в JPEG. */
  convertPhoto(data: Uint8Array): Promise<Uint8Array>;
  photo(name: string): Promise<{ data: Uint8Array; type: string } | null>;
  savePhoto(name: string): Promise<void>;
  /** Делает копию видео или музыки у приложения. Исходный файл не меняется. */
  addMedia(file: File): Promise<Media | { error: string }>;
  /** Собрать ролик по плану из этого ответа. */
  makeVideo(entryId: string): Promise<{ video?: string; error?: string }>;
  stopVideo(): Promise<void>;
  onVideo(handler: (entryId: string, share: number) => void): void;
  saveVideo(name: string): Promise<void>;
  onInstall(handler: (id: AgentId, text: string) => void): void;
  checkAgent(id: AgentId): Promise<AgentInfo>;
  chooseProgram(id: AgentId): Promise<AgentInfo>;
  resetProgram(id: AgentId): Promise<AgentInfo>;
  setModel(id: AgentId, model: string): Promise<void>;
  /** Пустой список возвращает исходный. */
  setModelList(id: AgentId, models: string[]): Promise<AgentInfo>;
  run(runId: string, request: RunRequest): Promise<void>;
  /** Перейти в папку, о которой было задание из истории. */
  openProject(entryId: string): Promise<FolderResult>;
  /** Убрать записи из истории. Без списка: все. Записи с нерешёнными правками остаются. */
  forget(entryIds?: string[], /** Прикреплённые, но не отправленные фото: их не удалять. */ draft?: string[]): Promise<HistoryEntry[]>;
  answer(runId: string, askId: string, allow: boolean): Promise<void>;
  editStatus(): Promise<EditStatus>;
  initGit(): Promise<ChangeResult>;
  accept(changeId: string): Promise<ChangeResult>;
  reject(changeId: string): Promise<ChangeResult>;
  stop(runId: string): Promise<void>;
  onEvent(handler: (runId: string, event: AgentEvent) => void): void;
}
