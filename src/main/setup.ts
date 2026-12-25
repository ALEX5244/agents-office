import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETUP } from '../shared/setup.ts';
import type { AgentId } from '../shared/types.ts';
import { runProcess, type RunningProcess } from './agents/process.ts';

/** $1: адрес, $2: чем запускать. Оба значения постоянные и заданы в приложении. */
const INSTALL = 'set -e; f=$(/usr/bin/mktemp); trap \'/bin/rm -f "$f"\' EXIT; echo "Скачиваю $1"; /usr/bin/curl -fsSL --proto "=https,file" "$1" -o "$f"; [ -s "$f" ]; "/bin/$2" "$f" 2>&1';
const plain = (text: string) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g, '').replace(/[^\n\t\u0020-\uffff]/g, '');

export function install(id: AgentId, env: Record<string, string>, cwd: string, onText: (text: string) => void, url = SETUP[id].url): { run: RunningProcess; done: Promise<string | null> } {
  const run = runProcess({
    file: '/bin/bash', args: ['-c', INSTALL, 'install', url, SETUP[id].shell], cwd,
    env: { ...env, CODEX_NON_INTERACTIVE: '1', NONINTERACTIVE: '1', TERM: 'dumb' }, // спрашивать некого: ввода у установщика нет
    onStdout: (chunk) => { const text = plain(chunk.toString('utf8')); if (text.trim()) onText(text); },
  });
  return { run, done: run.done.then((p) => (p.code === 0 ? null : /could not resolve|couldn't connect|timed out/i.test(p.stderr) ? 'Нет связи с сайтом установщика. Проверь интернет и попробуй ещё раз.' : `Установка не закончилась (код ${p.code ?? 'нет'}). ${plain(p.stderr).slice(0, 300)}`.trim())) };
}

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
/** Файл для Терминала: официальная программа сама проводит вход, приложение его не видит. */
export function loginScript(id: AgentId, program: string): string {
  return `#!/bin/zsh -f\nclear\necho ${quote(`Вход в ${SETUP[id].product}. Его проводит сама программа, «Офис агентов» твоих паролей и кодов не видит.`)}\necho\n${[program, ...SETUP[id].login].map(quote).join(' ')}\necho\necho 'Готово. Закрой это окно и вернись в «Офис агентов».'\n`;
}
export function openLogin(id: AgentId, program: string, dir: string): Promise<void> {
  const file = join(dir, `login-${id}.command`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, loginScript(id, program), { mode: 0o700 });
  chmodSync(file, 0o700);
  return new Promise((resolve, reject) => { execFile('/usr/bin/open', ['-a', 'Terminal', file], (error) => (error ? reject(new Error('Не удалось открыть «Терминал».')) : resolve())); });
}

export interface Vault { isEncryptionAvailable(): boolean; encryptString(text: string): Buffer; decryptString(data: Buffer): string }
/** Ключи агентов и инструментов. Шифрует macOS: секрет для расшифровки лежит в Связке ключей и доступен только этому приложению. */
export class Keys<Id extends string = AgentId> {
  #data: Partial<Record<Id, string>> = {};
  readonly #file: string; readonly #vault: Vault;
  constructor(file: string, vault: Vault) {
    this.#file = file; this.#vault = vault;
    try { const saved = JSON.parse(readFileSync(file, 'utf8')); if (saved && typeof saved === 'object') this.#data = saved; } catch { /* ключей нет */ }
  }
  has(id: Id) { return typeof this.#data[id] === 'string'; }
  get(id: Id): string | undefined {
    const saved = this.#data[id];
    if (typeof saved !== 'string') return undefined;
    try { return this.#vault.decryptString(Buffer.from(saved, 'base64')); }
    catch { throw new Error('Не удалось прочитать API-ключ из Связки ключей. Удали его и введи заново.'); }
  }
  set(id: Id, key: string, min = 16, max = 400) {
    if (key && (!/^[\x21-\x7e]+$/.test(key) || key.length < min || key.length > max)) throw new Error('Это не похоже на API-ключ.');
    if (key && !this.#vault.isEncryptionAvailable()) throw new Error('Связка ключей недоступна, поэтому ключ не сохранён.');
    if (key) this.#data[id] = this.#vault.encryptString(key).toString('base64'); else delete this.#data[id];
    writeFileSync(this.#file, JSON.stringify(this.#data), { mode: 0o600 });
  }
}
