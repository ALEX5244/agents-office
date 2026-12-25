import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { AGENT_IDS, type Decision, type HistoryEntry } from '../shared/types.ts';

const MAX = 1000, MEMORY = 40_000;

/** История заданий. Лежит в папке данных приложения и никуда не отправляется. */
export class History {
  #entries: HistoryEntry[] = [];
  readonly #file: string;
  constructor(file: string) {
    this.#file = file;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (Array.isArray(saved)) this.#entries = (saved as HistoryEntry[]).filter((e) => AGENT_IDS.includes(e?.agent) && [e.id, e.group, e.thread, e.task, e.answer, e.project].every((v) => typeof v === 'string'));
    } catch { /* истории ещё нет */ }
    // Задание, которое не успело закончиться до закрытия приложения.
    for (const e of this.#entries) if (e.status === 'running') { e.status = 'stopped'; e.answer = 'Прервано: приложение закрылось раньше, чем агент закончил.'; }
  }
  #save() {
    mkdirSync(dirname(this.#file), { recursive: true });
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#entries), { mode: 0o600 });
    renameSync(`${this.#file}.tmp`, this.#file);
  }
  /** Новые впереди. */
  list(): HistoryEntry[] { return [...this.#entries].reverse(); }
  start(entry: HistoryEntry) { this.#entries.push(entry); this.#entries = this.#entries.slice(-MAX); this.#save(); }
  finish(id: string, patch: Partial<HistoryEntry>): HistoryEntry | undefined {
    const entry = this.#entries.find((e) => e.id === id);
    if (entry) { Object.assign(entry, patch); this.#save(); }
    return entry;
  }
  /** Что человек решил о правках. */
  decide(changeId: string, decision: Decision) {
    for (const e of this.#entries) if (e.changeId === changeId) e.decision = decision;
    this.#save();
  }
  /** Законченные ответы одного разговора по порядку. */
  thread(id: string): HistoryEntry[] { return this.#entries.filter((e) => e.thread === id && e.status === 'done'); }
  find(id: string) { return this.#entries.find((e) => e.id === id); }
  /** Без списка убирает всё. Задания в работе остаются. */
  remove(keep: (e: HistoryEntry) => boolean) { this.#entries = this.#entries.filter((e) => e.status === 'running' || keep(e)); this.#save(); }
}

const FATE: Record<Decision, string> = { accepted: 'человек их принял', rejected: 'человек их отклонил, в проекте их нет', replaced: 'они вошли в следующие правки' };
/** Прежний разговор текстом: для случаев, когда программа агента не может продолжить его сама. */
export function withMemory(talk: HistoryEntry[], text: string): string {
  let past = talk.map((e) => `Человек: ${e.task}\nТы: ${e.answer}${e.files?.length ? `\n(Ты менял файлы: ${e.files.map((f) => f.path).join(', ')}; ${e.decision ? FATE[e.decision] : 'человек ещё не решил, принять ли их, поэтому в проекте их пока нет'}.)` : ''}${e.photos?.length || e.images?.length ? '\n(Последние фото и картинки этого разговора приложены.)' : ''}${e.montage ? `\n(Твой план монтажа, ${e.video ? 'ролик по нему собран' : 'ролик по нему не собирали'}: ${JSON.stringify({ ...e.montage, clips: e.montage.clips.map(({ name: _, ...c }) => c), music: e.montage.music && { file: e.montage.music.label, volume: e.montage.music.volume } })})` : ''}`).join('\n\n');
  if (!past) return text;
  if (past.length > MEMORY) past = `… начало пропущено\n${past.slice(-MEMORY)}`;
  return `Это продолжение нашего разговора. Вот что было раньше, для памяти:\n<<<\n${past}\n>>>\nФайлы с тех пор могли измениться, поэтому при необходимости прочитай их заново.\n\nНовое сообщение человека:\n${text}`;
}

/**
 * Родное продолжение надёжно, только если папка и режим прежние. После правок папка другая (это была копия), и программы
 * держатся за старую папку или старые правила. Тогда начинаем чистый запуск и передаём разговор текстом.
 */
export function nativeSession(talk: HistoryEntry[], edit: boolean): string | undefined {
  const last = talk.at(-1);
  return !edit && last && !last.edit ? last.sessionId : undefined;
}
/** Программа забыла разговор: её историю почистили или сменился аккаунт. */
export const FORGOTTEN = /no conversation found|no rollout found|conversation \S* ?not found|this session was started with/i;
