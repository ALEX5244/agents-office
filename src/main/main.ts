import { execFile } from 'node:child_process';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, protocol, safeStorage, session, shell, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AGENT_IDS, type AgentEvent, type AgentId, type AgentInfo, type AppState, type ChangeResult, type FolderResult, type HistoryEntry, type RunRequest, type ToolDraft } from '../shared/types.ts';
import { isDark, isTheme, phaseNow } from '../shared/daytime.ts';
import type { AgentAdapter, Question, Run, ToolServer } from './agents/adapter.ts';
import { claude } from './agents/claude.ts';
import { codex } from './agents/codex.ts';
import { gemini } from './agents/gemini.ts';
import { stopAll } from './agents/process.ts';
import { SETUP } from '../shared/setup.ts';
import { Changes, type Copy } from './changes.ts';
import { agentEnv, findProgram, isProgram } from './env.ts';
import { checkFolder } from './folder.ts';
import { FORGOTTEN, History, nativeSession, withMemory } from './history.ts';
import { gitProblem } from './git.ts';
import { cleanMe } from '../shared/me.ts';
import { MediaStore } from './media.ts';
import { mediaNote, montageRules, readMontage, type Material, type Media } from '../shared/montage.ts';
import { measure, paint } from './painter.ts';
import { photoType, Photos } from './photos.ts';
import { fieldOf, photoFields, readDrawings } from '../shared/drawing.ts';
import { safeUrl } from '../shared/links.ts';
import { isModelId, SettingsStore } from './settings.ts';
import { install, Keys, openLogin } from './setup.ts';
import { joinLine, Tools } from './tools.ts';

const adapters: Record<AgentId, AgentAdapter> = { claude, codex, gemini };
const page = pathToFileURL(join(__dirname, 'index.html')).href;
interface Job { agent: AgentId; stopped: boolean; run?: Run; refused: number; asks: Map<string, (allow: boolean) => void> }
const runs = new Map<string, Job>();
let win: BrowserWindow | null = null;
/** Цвет окна, пока страница не нарисована: без него при запуске и растягивании мелькает чужой фон. */
/** Рамка окна и системные списки следуют за временем суток вместе с офисом. */
const dress = () => { const want = isDark(phaseNow(settings.data.theme)) ? 'dark' : 'light'; if (nativeTheme.themeSource !== want) nativeTheme.themeSource = want; };
const backdrop = () => (nativeTheme.shouldUseDarkColors ? '#10142f' : '#ffffff');
let settings: SettingsStore;
let changes: Changes;
let history: History;
let keys: Keys;
let tools: Tools;
let photos: Photos;
let media: MediaStore;
/** Фото, на которые ещё ссылаются задания. */
const usedPhotos = () => history.list().flatMap((e) => [...(e.photos ?? []), ...(e.images ?? [])]);
const usedMedia = () => history.list().flatMap((e) => [...(e.media ?? []).map((m) => m.name), ...(e.video ? [e.video] : [])]);
/** Всё, что было приложено в этом разговоре. Номера не меняются, когда разговор продолжается. */
function materials(talk: HistoryEntry[], q: RunRequest): Material[] {
  const list: Material[] = [], count = { фото: 0, видео: 0, музыка: 0 };
  const add = (now: boolean, e: { photos?: string[]; images?: string[]; media?: Media[] }) => {
    for (const m of e.media ?? []) { const word = m.kind === 'video' ? 'видео' : 'музыка'; if (media.path(m.name)) list.push({ label: `${word} ${++count[word]}`, note: mediaNote(m), media: m }); }
    for (const photo of e.photos ?? []) list.push({ label: `фото ${++count.фото}`, note: now ? 'приложено к этому заданию' : 'приложено раньше', photo });
    for (const photo of e.images ?? []) list.push({ label: `фото ${++count.фото}`, note: 'картинка из твоего прошлого ответа', photo });
  };
  for (const e of talk) add(false, e);
  add(true, { photos: q.photos, media: (q.media ?? []).flatMap((n) => media.info(n) ?? []) });
  return list;
}
const ABOUT_VIDEO = /видео|ролик|монтаж|монтир|клип|слайд|reels|рилс|shorts|шортс/i;
/** Большую картинку программы не примут: отдаём агенту уменьшенную копию. */
function forAgent(name: string): string[] {
  const path = photos.path(name);
  if (!path || statSync(path).size < 3_000_000) return path ? [path] : [];
  const small = join(app.getPath('userData'), 'photos', `${name}.small.jpg`);
  if (!existsSync(small)) {
    const image = nativeImage.createFromPath(path), { width, height } = image.getSize();
    if (!width) return [];
    writeFileSync(small, image.resize(width > height ? { width: Math.min(width, 2000) } : { height: Math.min(height, 2000) }).toJPEG(88), { mode: 0o600 });
  }
  return [small];
}
/** Поля фото, поверх которых можно рисовать. */
async function fields(things: Material[]): Promise<string> {
  const list = things.flatMap((m) => { const path = 'photo' in m && m.photo ? photos.path(m.photo) : null; return path ? [{ label: m.label, note: m.note, path }] : []; }).slice(-8);
  if (!list.length) return '';
  const sizes = await measure(list.map((p) => p.path)).catch(() => []);
  return photoFields(list.flatMap((p, i) => (sizes[i] ? [{ ...p, ...fieldOf(sizes[i].width, sizes[i].height) }] : [])));
}
/** Рисунки из ответа превращает в картинки. О неудаче говорим прямо, а не молчим. */
async function drawn(last: Extract<AgentEvent, { type: 'done' }>, things: Material[]): Promise<AgentEvent> {
  const { text, drawings, problem } = readDrawings(last.text);
  if (!drawings.length && !problem) return last;
  const find = (label: string) => { const m = things.find((x) => x.label === label); return m && 'photo' in m && m.photo ? photos.path(m.photo) : null; };
  const made = drawings.length ? await paint(drawings, find).catch(() => ['его не удалось показать']) : [];
  const images = made.flatMap((x) => (typeof x === 'string' ? [] : [photos.save(x)]));
  const why = problem ?? made.find((x) => typeof x === 'string');
  return { ...last, text: [text || (images.length ? 'Готово.' : ''), why ? `Рисунок не получился: ${why}. Продолжи разговор и попроси это исправить.` : ''].filter(Boolean).join('\n\n'), ...(images.length ? { images: [...(last.images ?? []), ...images] } : {}) };
}
const installing = new Map<AgentId, { stopped: boolean; stop: () => Promise<void> }>();
let quitting = false;

const folder = (dir: string) => checkFolder(dir, homedir(), app.getPath('userData'));
const programPath = (adapter: AgentAdapter) => settings.data.programs[adapter.id] ?? findProgram(adapter.program, process.env);

/** Ключ получает только процесс своего агента и только если человек сам его ввёл. */
function envFor(id: AgentId): Record<string, string> {
  const name = adapters[id].keyVar, key = name ? keys.get(id) : undefined;
  return { ...agentEnv(process.env), ...(name && key ? { [name]: key } : {}) };
}

async function info(id: AgentId): Promise<AgentInfo> {
  const adapter = adapters[id];
  const customPath = settings.data.programs[id] !== undefined;
  const modelsEditable = !!adapter.defaultModels;
  const own = (settings.data.modelLists[id] ?? adapter.defaultModels ?? []).map((name) => ({ id: name, name }));
  const base = { id, customPath, modelsEditable, models: own, model: settings.data.models[id] ?? '', skipped: settings.data.skipped.includes(id), hasKey: keys.has(id), met: settings.data.met.includes(id) };
  const path = programPath(adapter);
  if (!path) return { ...base, state: 'missing', message: 'Программа не найдена. Установи её или укажи путь ниже.' };
  if (!isProgram(path)) return { ...base, path, state: 'missing', message: 'По указанному пути программы нет.' };
  const cwd = app.getPath('userData');
  let env: Record<string, string>;
  try { env = envFor(id); } catch (error) { return { ...base, path, state: 'error', message: (error as Error).message }; }
  const checked = await adapter.check(path, env, cwd);
  if (checked.state === 'ready' && !settings.data.met.includes(id)) { settings.data.met.push(id); settings.save(); base.met = true; }
  const models = checked.state === 'ready' ? await adapter.listModels(path, env, cwd) : null;
  return { ...base, path, models: models ?? own, ...checked };
}

/** Принимаем команды только от собственного окна. */
function handle(channel: string, fn: (...args: unknown[]) => unknown) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (event.sender !== win?.webContents || event.senderFrame?.url !== page) throw new Error('Чужой отправитель');
    return fn(...args);
  });
}
const agentId = (value: unknown): AgentId => {
  if (!AGENT_IDS.includes(value as AgentId)) throw new Error('Неизвестный агент');
  return value as AgentId;
};

function registerApi() {
  // Агентов окно проверяет по отдельности: медленный или сломанный не задерживает остальных.
  handle('state', async (): Promise<AppState> => {
    const saved = settings.data.projectDir;
    const checked = saved ? folder(saved) : null;
    return { setupDone: settings.data.setupDone, theme: settings.data.theme, me: settings.data.me, team: settings.data.met.filter((id) => !settings.data.skipped.includes(id)), projectDir: checked && 'dir' in checked ? checked.dir : null, pending: await changes.pending(), history: history.list() };
  });

  handle('choose-folder', async (): Promise<FolderResult> => {
    const current = settings.data.projectDir;
    const picked = await dialog.showOpenDialog(win!, {
      title: 'Папка проекта', message: 'Агенты будут видеть только эту папку', buttonLabel: 'Выбрать', properties: ['openDirectory'],
      // При разработке сразу показываем папку приложения: рядом лежит учебный сайт.
      defaultPath: current ?? (app.isPackaged ? undefined : app.getAppPath()),
    });
    if (picked.canceled || !picked.filePaths[0]) return { projectDir: current };
    const checked = folder(picked.filePaths[0]);
    if ('error' in checked) return { projectDir: current, error: checked.error };
    settings.data.projectDir = checked.dir;
    settings.save();
    return { projectDir: checked.dir };
  });

  handle('install', async (value): Promise<ChangeResult> => {
    const id = agentId(value);
    if (installing.has(id)) return { ok: false, message: 'Установка уже идёт.' };
    if (programPath(adapters[id])) return { ok: true, message: 'Программа уже установлена.' };
    // Только для автотестов из папки проекта: вместо сайта производителя локальный файл. В готовом приложении не действует.
    const fake = app.isPackaged ? undefined : process.env.OFFICE_TEST_INSTALL;
    const job = install(id, agentEnv(process.env), homedir(), (text) => { if (win && !win.isDestroyed()) win.webContents.send('install-text', id, text); }, fake ? pathToFileURL(join(fake, `${id}.sh`)).href : undefined);
    const state = { stopped: false, stop: () => { state.stopped = true; return job.run.stop(); } };
    installing.set(id, state);
    const problem = await job.done;
    installing.delete(id);
    if (state.stopped) return { ok: false, message: 'Установка отменена.' };
    if (problem) return { ok: false, message: problem };
    return programPath(adapters[id]) ? { ok: true, message: 'Установлено.' } : { ok: false, message: 'Установщик закончил, но программа не нашлась. Нажми «Проверить снова».' };
  });
  handle('cancel-install', (value) => installing.get(agentId(value))?.stop());
  handle('login', async (value): Promise<ChangeResult> => {
    const id = agentId(value), path = programPath(adapters[id]);
    if (!path || !isProgram(path)) return { ok: false, message: 'Сначала установи программу.' };
    try { await openLogin(id, path, join(app.getPath('userData'), 'login')); return { ok: true, message: 'Открыт «Терминал». Войди там в свой аккаунт и вернись сюда.' }; }
    catch (error) { return { ok: false, message: (error as Error).message }; }
  });
  handle('try-agent', async (value): Promise<ChangeResult> => {
    const id = agentId(value), file = programPath(adapters[id]);
    if (!file) return { ok: false, message: 'Программа не найдена.' };
    if (quitting || [...runs.values()].some((r) => r.agent === id)) return { ok: false, message: 'Агент сейчас занят заданием. Попробуй позже.' };
    // Пустая папка: проверка не читает твоих файлов.
    const cwd = join(app.getPath('userData'), 'check');
    mkdirSync(cwd, { recursive: true });
    let last = { type: 'stopped' } as AgentEvent;
    const started = Date.now(), job: Job = { agent: id, stopped: false, refused: 0, asks: new Map() }, runId = randomUUID();
    runs.set(runId, job);
    try {
      job.run = adapters[id].start({ file, cwd, text: 'Ответь одним словом: готов', env: envFor(id), model: settings.data.models[id] }, (event) => { last = event; });
      const timer = setTimeout(() => void job.run?.stop(), 90_000);
      await job.run.done;
      clearTimeout(timer);
    } catch (error) { last = { type: 'error', message: (error as Error).message }; }
    runs.delete(runId);
    if (last.type === 'done') return { ok: true, message: `Ответил: «${last.text.slice(0, 60)}», ${Math.max(1, Math.round((Date.now() - started) / 1000))} с.` };
    return { ok: false, message: last.type === 'error' ? explain(id, last.message) : 'Не ответил за полторы минуты. Попробуй ещё раз.' };
  });
  handle('skip', (value, skip) => {
    const id = agentId(value);
    settings.data.skipped = [...settings.data.skipped.filter((x) => x !== id), ...(skip === true ? [id] : [])];
    settings.save();
    return info(id);
  });
  handle('set-key', (value, key): ChangeResult => {
    const id = agentId(value);
    if (!adapters[id].keyVar || typeof key !== 'string') return { ok: false, message: 'Этот агент не работает с API-ключом.' };
    try { keys.set(id, key.trim()); } catch (error) { return { ok: false, message: (error as Error).message }; }
    return { ok: true, message: key ? 'Ключ сохранён. Теперь запросы оплачиваются по нему, а не по подписке.' : 'Ключ удалён. Агент снова работает по подписке.' };
  });
  handle('git-problem', () => gitProblem());
  handle('install-git', () => new Promise<void>((resolve) => { execFile('/usr/bin/xcode-select', ['--install'], () => resolve()); }));
  handle('open-link', async (url) => { const safe = safeUrl(url); if (safe) await shell.openExternal(safe); });
  const bytes = (value: unknown) => { if (value instanceof Uint8Array) return value; throw new Error('Неверное фото'); };
  handle('add-photo', (data) => photos.save(bytes(data)));
  handle('convert-photo', (data) => photos.convert(bytes(data)));
  handle('photo', (name) => { const path = photos.path(name); return path ? { data: new Uint8Array(readFileSync(path)), type: photoType(path) } : null; });
  handle('save-photo', async (name) => {
    const path = photos.path(name);
    if (!path) return;
    const to = await dialog.showSaveDialog(win!, { title: 'Сохранить картинку', buttonLabel: 'Сохранить', defaultPath: join(app.getPath('downloads'), `Картинка.${path.split('.').pop()}`) });
    if (!to.canceled && to.filePath) photos.copyTo(String(name), to.filePath);
  });
  handle('add-media', async (path) => {
    if (typeof path !== 'string' || !path) return { error: 'Файл не найден.' };
    try { return await media.add(path); } catch (error) { return { error: (error as Error).message }; }
  });
  handle('make-video', async (entryId) => {
    const id = String(entryId), plan = history.find(id)?.montage;
    if (!plan || quitting) return { error: 'План монтажа не найден.' };
    try {
      const made = await media.make(plan, (name) => photos.path(name), (share) => { if (win && !win.isDestroyed()) win.webContents.send('video-progress', id, share); });
      if (!made) return {};
      if (!history.finish(id, { video: made.name })) { media.drop(made.name); return { error: 'Это задание уже удалено из истории.' }; }
      return { video: made.name };
    } catch (error) { return { error: (error as Error).message }; }
  });
  handle('stop-video', () => media.stop());
  handle('save-video', async (name) => {
    if (!media.path(name)) return;
    const to = await dialog.showSaveDialog(win!, { title: 'Сохранить ролик', buttonLabel: 'Сохранить', defaultPath: join(app.getPath('videos'), 'Ролик.mp4') });
    if (!to.canceled && to.filePath) media.copyTo(String(name), to.filePath);
  });
  handle('set-theme', (theme) => {
    if (!isTheme(theme)) return;
    settings.data.theme = theme;
    dress();
    settings.save();
  });
  handle('set-me', (me) => { settings.data.me = cleanMe(me); settings.save(); });
  handle('finish-setup', () => { settings.data.setupDone = true; settings.save(); });

  const attempt = async (work: () => Promise<ChangeResult>): Promise<ChangeResult> => { try { return await work(); } catch (error) { return { ok: false, message: (error as Error).message }; } };
  const busy = (id?: AgentId) => [...runs.values()].some((r) => !id || r.agent === id);
  const LATER: ChangeResult = { ok: false, message: 'Сейчас агент выполняет задание. Дождись конца и попробуй ещё раз.' };
  handle('tools', () => tools.view());
  // Проверочный сервер лежит внутри приложения и запускается им самим, поэтому Node.js не нужен.
  handle('check-tool', () => ({ name: 'office_check', line: joinLine(['/usr/bin/env', 'ELECTRON_RUN_AS_NODE=1', process.execPath, join(__dirname, 'check-server.js')]) }));
  handle('plan-tool', (draft) => { try { return tools.plan(draft as ToolDraft); } catch (error) { return { error: (error as Error).message }; } });
  handle('add-tool', (draft) => (busy() ? LATER : attempt(() => tools.add(draft as ToolDraft))));
  handle('set-tool', (name, value, on) => { const id = agentId(value); return busy(id) ? LATER : attempt(() => tools.set(String(name), id, on === true)); });
  handle('remove-tool', (name) => (busy() ? LATER : attempt(() => tools.remove(String(name)))));

  handle('check-agent', (id) => info(agentId(id)));
  handle('choose-program', async (value) => {
    const id = agentId(value);
    const picked = await dialog.showOpenDialog(win!, {
      title: 'Программа агента', message: `Укажи файл программы ${adapters[id].program}`, buttonLabel: 'Выбрать',
      properties: ['openFile', 'showHiddenFiles'],
    });
    if (!picked.canceled && picked.filePaths[0]) { settings.data.programs[id] = picked.filePaths[0]; settings.save(); }
    return info(id);
  });
  handle('reset-program', (value) => {
    const id = agentId(value);
    delete settings.data.programs[id];
    settings.save();
    return info(id);
  });

  handle('set-model', (value, model) => {
    const id = agentId(value);
    if (model === '') delete settings.data.models[id];
    else if (isModelId(model)) settings.data.models[id] = model;
    else throw new Error('Неверное имя модели');
    settings.save();
  });
  handle('set-model-list', (value, models) => {
    const id = agentId(value);
    const list = Array.isArray(models) ? [...new Set(models.filter(isModelId))].slice(0, 50) : [];
    if (list.length) settings.data.modelLists[id] = list; else delete settings.data.modelLists[id];
    settings.save();
    return info(id);
  });

  handle('open-project', (id): FolderResult => {
    const current = settings.data.projectDir;
    const checked = folder(history.find(String(id))?.project ?? '');
    if ('error' in checked) return { projectDir: current, error: checked.error };
    settings.data.projectDir = checked.dir;
    settings.save();
    return { projectDir: checked.dir };
  });
  handle('forget', (ids, draft) => {
    // Фото, которые человек прикрепил, но ещё не отправил.
    const held = Array.isArray(draft) ? draft.map(String) : [];
    const chosen = Array.isArray(ids) ? new Set(ids.map(String)) : null;
    // Пока о правках нет решения, запись нужна.
    history.remove((e) => changes.waiting(e.changeId) || !!(chosen && !chosen.has(e.id)));
    if (!busy() && !media.busy) { photos.keep([...usedPhotos(), ...held]); media.keep([...usedMedia(), ...held]); }
    return history.list();
  });

  handle('run', async (runId, request) => {
    const q = checkRequest(request);
    if (typeof runId !== 'string' || !isKey(runId) || runs.has(runId)) throw new Error('Неверный номер задания');
    const id = q.agent;
    const send = (event: AgentEvent) => { if (win && !win.isDestroyed()) win.webContents.send('agent-event', runId, event); };
    const adapter = adapters[id];
    if (quitting) return;
    if ([...runs.values()].some((r) => r.agent === id)) return send({ type: 'error', message: 'Агент ещё занят предыдущим заданием.' });
    if (!settings.data.projectDir) return send({ type: 'error', message: 'Сначала выбери папку проекта.' });
    const checked = folder(settings.data.projectDir);
    if ('error' in checked) return send({ type: 'error', message: checked.error });
    const file = programPath(adapter);
    if (!file) return send({ type: 'error', message: 'Программа агента не найдена. Проверь путь в карточке.' });
    if (q.edit && adapter.keyReadOnly && keys.has(id)) return send({ type: 'error', message: `С API-ключом ${NAMES[id]} умеет только читать. Для правок удали ключ в его карточке и войди в аккаунт.` });
    const talk = q.thread ? history.thread(q.thread).filter((e) => e.agent === id) : [];
    // Разговор об одном проекте не должен попасть в другой.
    if (talk.some((e) => e.project !== checked.dir)) return send({ type: 'error', message: 'Этот разговор о другой папке. Сначала вернись в неё.' });

    const job: Job = { agent: id, stopped: false, refused: 0, asks: new Map() };
    const started = Date.now();
    runs.set(runId, job);
    history.start({
      id: runId, group: q.group, mode: q.mode, step: q.step, steps: q.steps, thread: talk.length ? q.thread! : runId,
      agent: id, task: q.text, project: checked.dir, at: started, edit: q.edit, status: 'running', answer: '', model: q.model, seconds: 0, ...(q.photos?.length ? { photos: q.photos } : {}),
      ...(q.media?.length ? { media: q.media.flatMap((n) => media.info(n) ?? []) } : {}),
    });
    // Правки этого разговора ещё ждут решения: продолжаем с них, чтобы агент видел свою прошлую работу.
    const before = talk.at(-1)?.changeId;
    const after = q.after ?? (q.edit && changes.waiting(before) ? before : undefined);
    const things = materials(talk, q);
    // О монтаже говорим агенту, только когда он нужен: лишний текст тратит лимиты.
    const montage = things.length > 0 && (!!q.media?.length || talk.some((e) => e.montage || e.media) || ABOUT_VIDEO.test(q.text));
    let sessionId = nativeSession(talk, q.edit);
    let mine: ToolServer[] = [], without = '', withPhotos = false;
    let copy: Copy | undefined;
    let last = { type: 'stopped' } as AgentEvent;
    try {
      const text = [q.text, q.extra, montage ? montageRules(things) : '', adapter.drawsWithCode ? await fields(things) : ''].filter(Boolean).join('\n\n');
      mine = await tools.active(id);
      if (mine.length && adapter.keyReadOnly && keys.has(id)) { mine = []; without = `без инструментов: с API-ключом ${NAMES[id]} их не поддерживает`; }
      // С инструментами программа работает в другом режиме, поэтому прежний разговор напоминаем текстом.
      const alone = mine.length > 0 || (!!q.photos?.length && !!adapter.photosBreakSession);
      if (alone) sessionId = undefined;
      const env = { ...envFor(id), ...tools.keyEnv(mine) };
      if (q.edit) {
        send({ type: 'status', text: 'Делаю копию проекта' });
        copy = await changes.create(id, q.text, checked.dir, after);
        changes.setActive(copy, true);
      }
      while (!job.stopped && !quitting) {
        // Без родного продолжения агент не помнит прежних картинок: прикладываем последние из них снова.
        const older = sessionId ? [] : talk.flatMap((e) => [...(e.photos ?? []), ...(e.images ?? [])]).slice(-4);
        withPhotos = older.length + (q.photos?.length ?? 0) > 0;
        job.run = adapter.start({
          photos: [...older, ...(q.photos ?? [])].flatMap(forAgent),
          file, cwd: copy?.cwd ?? checked.dir, text: sessionId ? text : withMemory(talk, text), sessionId,
          model: q.model || undefined, env, tools: mine, edit: !!copy, forbidden: copy?.repo,
          ask: (question) => askPerson(job, question, send),
        }, (event) => { if (event.type === 'done' || event.type === 'error' || event.type === 'stopped') last = event; else send(event); });
        await job.run.done;
        for (const answer of [...job.asks.values()]) answer(false); // агент закончил, не дождавшись ответа
        if (!sessionId || last.type !== 'error' || !FORGOTTEN.test(last.message)) break;
        sessionId = undefined; // программа забыла разговор: напоминаем его текстом
        last = { type: 'stopped' };
      }
      if (last.type === 'done') {
        const made = adapter.pictures && last.sessionId && isKey(last.sessionId) ? photos.adopt(adapter.pictures(homedir(), last.sessionId, started)) : [];
        const lost = mine.length > 0 || (withPhotos && !!adapter.photosBreakSession);
        last = { ...last, refused: job.refused, ...(made.length ? { images: made } : {}), ...(lost ? { sessionId: undefined } : {}) };
      }
      if (last.type === 'done' && montage) {
        const { text: said, montage: plan, problem } = readMontage(last.text, things);
        last = { ...last, text: problem ? `${said}\n\nПлан монтажа не подошёл: ${problem}. Продолжи разговор и попроси это исправить.`.trim() : said || 'План готов.', ...(plan ? { montage: plan } : {}) };
      }
      if (last.type === 'done' && adapter.drawsWithCode && !job.stopped) { send({ type: 'status', text: 'Заканчиваю' }); last = await drawn(last, things); }
      if (last.type === 'error') last = { ...last, message: explain(id, last.message) };
      if (copy) last = await settle(copy, last, after);
      if (last.type === 'done' && without) last = { ...last, note: [last.note, without].filter(Boolean).join(' · ') };
      if (last.type === 'done' && after) last = { ...last, replaced: after };
    } catch (error) {
      last = { type: 'error', message: `Проект не изменён. ${(error as Error).message}` };
      if (copy) await changes.discard(copy).catch(() => {});
    }
    if (copy) changes.setActive(copy, false);
    runs.delete(runId);
    if (last.type === 'done' && last.replaced) history.decide(last.replaced, 'replaced');
    const entry = history.finish(runId, { seconds: Math.max(1, Math.round((Date.now() - started) / 1000)), ...outcome(last) });
    send({ ...last, entry } as AgentEvent);
  });
  handle('stop', async (runId) => {
    const job = runs.get(String(runId));
    if (!job) return;
    job.stopped = true;
    for (const answer of [...job.asks.values()]) answer(false);
    await job.run?.stop();
  });

  handle('answer', (runId, askId, allow) => {
    const job = runs.get(String(runId));
    const answer = job?.asks.get(String(askId));
    if (!job || !answer) return; // уже отвечено или задание закончилось
    if (allow !== true) job.refused++;
    answer(allow === true);
  });

  handle('edit-status', () => {
    const checked = folder(settings.data.projectDir ?? '');
    return 'error' in checked ? { state: 'unavailable', message: 'Сначала выбери папку проекта.' } : changes.status(checked.dir);
  });
  handle('init-git', () => {
    const checked = folder(settings.data.projectDir ?? '');
    return 'error' in checked ? { ok: false, message: checked.error } : changes.initGit(checked.dir);
  });
  handle('accept', async (id) => {
    const result = await changes.accept(String(id));
    if (result.ok) history.decide(String(id), 'accepted');
    return result;
  });
  handle('reject', async (id) => {
    const result = await changes.reject(String(id));
    if (result.ok) history.decide(String(id), 'rejected');
    return result;
  });
}

const isKey = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);
/** Окну не доверяем: проверяем каждое поле. */
function checkRequest(value: unknown): RunRequest {
  const q = (value ?? {}) as RunRequest;
  agentId(q.agent);
  if (typeof q.text !== 'string' || !q.text.trim() || q.text.length > 100_000) throw new Error('Неверный текст задания');
  if (q.extra !== undefined && (typeof q.extra !== 'string' || q.extra.length > 50_000)) throw new Error('Неверный результат предыдущего');
  if (q.model !== '' && !isModelId(q.model)) throw new Error('Неверное имя модели');
  if (typeof q.edit !== 'boolean' || (q.after !== undefined && (!q.edit || !isKey(q.after)))) throw new Error('Неверный номер правок');
  if (!['own', 'all', 'chain'].includes(q.mode) || !isKey(q.group) || !Number.isInteger(q.step) || !Number.isInteger(q.steps)) throw new Error('Неверный режим');
  if (q.photos !== undefined && (!Array.isArray(q.photos) || q.photos.length > 10 || !q.photos.every((name) => photos.path(name)))) throw new Error('Неверное фото');
  if (q.media !== undefined && (!Array.isArray(q.media) || q.media.length > 5 || !q.media.every((name) => media.info(name)))) throw new Error('Неверное видео');
  if (q.thread !== undefined && !isKey(q.thread)) throw new Error('Неверный номер разговора');
  return q;
}
/** Что из итога остаётся в истории. Содержимое файлов не храним, только их список. */
function outcome(last: AgentEvent): Partial<HistoryEntry> {
  if (last.type === 'error') return { status: 'error', answer: last.message };
  if (last.type !== 'done') return { status: 'stopped', answer: 'Остановлено: ты нажал «Стоп».' };
  return {
    status: 'done', answer: last.text, ...(last.model ? { model: last.model } : {}), sessionId: last.sessionId, denied: last.denied, ...(last.images ? { images: last.images } : {}), ...(last.montage ? { montage: last.montage } : {}), refused: last.refused, note: last.note,
    changeId: last.changes?.id, files: last.changes?.files.map(({ path, status, added, removed }) => ({ path, status, added, removed })),
  };
}

/** С ключом совет «войди в аккаунт» был бы неверным. */
const explain = (id: AgentId, message: string) => (keys.has(id) && message.startsWith('Нужно войти')
  ? `${SETUP[id].maker} не принимает этот API-ключ. Проверь его на сайте или удали в карточке агента, чтобы работать по подписке.` : message);

const NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
/** Невидимые знаки и знаки, меняющие порядок букв, показываем кодом: команда на экране должна совпадать с настоящей. */
const visible = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`);

/** Число вопросов на значке в Dock. Работает, даже если macOS не разрешила уведомления. */
function showWaiting() {
  let count = 0;
  for (const job of runs.values()) count += job.asks.size;
  app.dock?.setBadge(count ? String(count) : '');
}

/** Ждёт ответа человека сколько угодно. «Стоп» и выход означают «Нет». */
function askPerson(job: Job, question: Question, send: (event: AgentEvent) => void): Promise<boolean> {
  if (job.stopped || quitting) return Promise.resolve(false);
  const askId = randomUUID(), text = visible(question.text);
  return new Promise((resolve) => {
    let note: Notification | undefined, bounce: number | undefined;
    job.asks.set(askId, (allow) => { job.asks.delete(askId); note?.close(); if (bounce !== undefined) app.dock?.cancelBounce(bounce); showWaiting(); resolve(allow); });
    showWaiting();
    send({ type: 'ask', askId, kind: question.kind, text });
    if (win?.isFocused()) return;
    bounce = app.dock?.bounce('critical'); // прыгает, пока человек не откроет окно
    if (!Notification.isSupported()) return;
    note = new Notification({ title: `${NAMES[job.agent]} ждёт твоего решения`, body: `${{ command: 'Команда', search: 'Поиск в интернете', tool: 'Инструмент' }[question.kind]}: ${text.slice(0, 120)}` });
    note.on('click', () => { if (win?.isMinimized()) win.restore(); win?.show(); win?.focus(); });
    note.on('failed', (_event, error) => console.error('Уведомление не показано:', error)); // значок в Dock прыгает в любом случае
    note.on('show', () => console.log('Уведомление показано'));
    note.show();
  });
}

/** Итог задания с правками: законченная работа ждёт решения человека, незаконченная копия удаляется. */
async function settle(copy: Copy, last: AgentEvent, after?: string): Promise<AgentEvent> {
  if (last.type !== 'done') {
    await changes.discard(copy);
    return last.type === 'error' ? { ...last, message: `${last.message} Проект не изменён, копия с правками удалена.` } : last;
  }
  const set = await changes.finish(copy, last.text, last.model ?? '', after);
  return set ? { ...last, changes: set } : { ...last, note: 'файлы не изменились' };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 900, minWidth: 420, minHeight: 500, title: 'Офис агентов', backgroundColor: backdrop(),
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('render-process-gone', () => { void stopAll().then(() => { if (!quitting) win?.reload(); }); });
  win.on('closed', () => { win = null; app.quit(); });
  void win.loadURL(page);
}

function createMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Офис агентов', submenu: [
      { role: 'about', label: 'Об «Офисе агентов»' }, { type: 'separator' },
      { role: 'hide', label: 'Скрыть «Офис агентов»' }, { role: 'hideOthers', label: 'Скрыть остальные' }, { role: 'unhide', label: 'Показать все' },
      { type: 'separator' }, { role: 'quit', label: 'Завершить «Офис агентов»' }] },
    { label: 'Правка', submenu: [
      { role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' },
      { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Скопировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выбрать все' }] },
    { label: 'Вид', submenu: [
      { role: 'zoomIn', label: 'Увеличить' }, { role: 'zoomOut', label: 'Уменьшить' }, { role: 'resetZoom', label: 'Обычный размер' },
      { type: 'separator' }, { role: 'togglefullscreen', label: 'На весь экран' }] },
    { label: 'Окно', role: 'windowMenu', submenu: [{ role: 'minimize', label: 'Свернуть' }, { role: 'close', label: 'Закрыть' }] },
  ]));
}

// Выходим только после того, как все процессы агентов завершены.
let ready = false;
app.on('before-quit', (event) => {
  quitting = true;
  if (ready) return;
  event.preventDefault();
  // Сначала агенты, потом дождаться git: принятие правок не должно оборваться на полпути.
  void stopAll().then(() => Promise.all([changes?.idle(), tools?.idle()])).then(() => { ready = true; app.quit(); });
});
app.on('window-all-closed', () => app.quit());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => app.quit());

// Свой адрес только для показа роликов: по нему видны лишь файлы из хранилища приложения.
protocol.registerSchemesAsPrivileged([{ scheme: 'office-media', privileges: { standard: true, secure: true, stream: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  void app.whenReady().then(() => {
    settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
    changes = new Changes(app.getPath('userData'));
    keys = new Keys(join(app.getPath('userData'), 'keys.json'), safeStorage);
    tools = new Tools({ dir: app.getPath('userData'), home: homedir(), vault: safeStorage, env: () => agentEnv(process.env), program: (id) => programPath(adapters[id]) });
    history = new History(join(app.getPath('userData'), 'history.json'));
    photos = new Photos(join(app.getPath('userData'), 'photos'));
    media = new MediaStore(join(app.getPath('userData'), 'media'), join(__dirname, 'montage'), () => agentEnv(process.env));
    media.keep(usedMedia());
    protocol.handle('office-media', (request) => media.respond(request));
    photos.keep(usedPhotos()); // прикреплённое, но не отправленное до выхода
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
    registerApi();
    dress();
    setInterval(dress, 30_000);
    nativeTheme.on('updated', () => win?.setBackgroundColor(backdrop()));
    createMenu();
    createWindow();
  });
}
