import { phaseAt, phaseNow } from '../src/shared/daytime.ts';
import { cleanMe } from '../src/shared/me.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { claude } from '../src/main/agents/claude.ts';
import { codex } from '../src/main/agents/codex.ts';
import { gemini } from '../src/main/agents/gemini.ts';
import { liveCount } from '../src/main/agents/process.ts';
import { install, Keys, loginScript, type Vault } from '../src/main/setup.ts';
import { SettingsStore } from '../src/main/settings.ts';
import { SETUP } from '../src/shared/setup.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'office setup-'));
const env = { PATH: '/usr/bin:/bin' };
const script = (text: string) => { const f = join(dir(), 'i.sh'); writeFileSync(f, text); return pathToFileURL(f).href; };

test('установка: официальные адреса, вывод, ошибка, отмена', async () => {
  for (const s of Object.values(SETUP)) assert.match(s.url, /^https:\/\/(claude\.ai|chatgpt\.com|antigravity\.google)\//);
  const cwd = dir(); let text = '';
  assert.equal(await install('claude', env, cwd, (t) => { text += t; }, script('printf "\\033[32mставлю\\033[0m\\n"; touch готово')).done, null);
  assert.match(text, /ставлю/); assert.ok(!text.includes('\u001b')); assert.ok(existsSync(join(cwd, 'готово')));
  assert.match((await install('codex', env, cwd, () => {}, script('exit 3')).done)!, /не закончилась/);
  assert.match((await install('codex', env, cwd, () => {}, 'file:///нет/такого').done)!, /не закончилась/);
  assert.match((await install('gemini', env, cwd, () => {}, 'http://127.0.0.1:9/x').done)!, /не закончилась/); // только https
  const long = install('gemini', env, cwd, () => {}, script('sleep 60; touch лишнее'));
  await new Promise((r) => setTimeout(r, 300)); await long.run.stop(); await long.done;
  assert.ok(!existsSync(join(cwd, 'лишнее'))); assert.equal(liveCount(), 0);
});
test('вход: кавычки и пробелы в пути не выполняются как команда', () => {
  const d = dir(), program = join(d, "a'; touch взлом; '$(touch взлом2)");
  writeFileSync(program, '#!/bin/sh\necho "аргументы: $*"\n'); chmodSync(program, 0o755);
  const file = join(d, 'login.command'); writeFileSync(file, loginScript('claude', program), { mode: 0o700 });
  const out = execFileSync('/bin/zsh', ['-f', file], { cwd: d, encoding: 'utf8', env: { ...env, TERM: 'dumb' } });
  assert.match(out, /аргументы: auth login/); assert.ok(!existsSync(join(d, 'взлом')) && !existsSync(join(d, 'взлом2')));
});
const vault: Vault = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from([...t].reverse().join('')), decryptString: (b) => [...b.toString()].reverse().join('') };
test('ключ: в файле его не видно, доступен только владельцу, удаляется', () => {
  const file = join(dir(), 'keys.json'), key = 'sk-test-1234567890abcdef', keys = new Keys(file, vault);
  keys.set('claude', key);
  assert.ok(!readFileSync(file, 'utf8').includes(key)); assert.equal(statSync(file).mode & 0o777, 0o600);
  const again = new Keys(file, vault);
  assert.equal(again.get('claude'), key); assert.equal(again.get('codex'), undefined);
  for (const bad of ['коротко', 'a b c d e f g h i j k', 'x'.repeat(500)]) assert.throws(() => again.set('codex', bad));
  assert.throws(() => new Keys(file, { ...vault, isEncryptionAvailable: () => false }).set('codex', key), /недоступна/);
  again.set('claude', ''); assert.ok(!again.has('claude'));
});
test('ключ предлагается только там, где программа его действительно использует', () => {
  assert.deepEqual([claude, codex, gemini].map((a) => [a.keyVar, !!a.keyReadOnly, !!SETUP[a.id].key]), [['ANTHROPIC_API_KEY', false, true], ['CODEX_API_KEY', true, true], [undefined, false, false]]);
});
test('имя и внешность: берём только известные значения', () => {
  const plain = { name: '', hair: 'short', hairColor: 'brown', shirt: 'blue' };
  for (const bad of [null, 5, 'x', [], { hair: '__proto__', shirt: 'constructor', name: 7 }]) assert.deepEqual(cleanMe(bad), plain);
  assert.deepEqual(cleanMe({ name: '  Аня\n\u0000 Б ', hair: 'bun', hairColor: 'red', shirt: 'pink' }), { name: 'Аня Б', hair: 'bun', hairColor: 'red', shirt: 'pink' });
  assert.equal([...cleanMe({ name: '😀'.repeat(40) }).name].length, 14);
  const file = join(dir(), 's.json'), s = new SettingsStore(file);
  s.data.me = cleanMe({ name: 'Аня' }); s.data.met = ['codex']; s.save();
  const again = new SettingsStore(file).data; assert.equal(again.me.name, 'Аня'); assert.deepEqual(again.met, ['codex']);
});
test('время суток: границы и закреплённая тема', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 17, 18, 21, 22, 23].map(phaseAt), ['night', 'night', 'morning', 'morning', 'day', 'day', 'evening', 'evening', 'night', 'night']);
  assert.equal(phaseNow('light', new Date(2026, 0, 1, 2)), 'day'); assert.equal(phaseNow('dark', new Date(2026, 0, 1, 14)), 'night');
});
test('тема: по умолчанию по часам, чужое значение не берём', () => {
  const store = (text: string) => { const f = join(dir(), 's.json'); writeFileSync(f, text); return new SettingsStore(f).data.theme; };
  assert.deepEqual(['{}', '{"theme":"light"}', '{"theme":"constructor"}', '{"theme":5}'].map(store), ['time', 'light', 'time', 'time']);
});
test('мастер открывается только новому человеку', () => {
  const store = (text?: string) => { const f = join(dir(), 's.json'); if (text) writeFileSync(f, text); return new SettingsStore(f).data; };
  assert.equal(store().setupDone, false);
  assert.equal(store('{"projectDir":"/x"}').setupDone, true);
  assert.equal(store('{"projectDir":"/x","setupDone":false}').setupDone, false);
  assert.deepEqual(store('{"skipped":["codex","чужой"]}').skipped, ['codex']);
});
