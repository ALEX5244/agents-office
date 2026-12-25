import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FORGOTTEN, History, nativeSession, withMemory } from '../src/main/history.ts';
import type { HistoryEntry } from '../src/shared/types.ts';

const file = () => join(mkdtempSync(join(tmpdir(), 'office-history-')), 'history.json');
const entry = (id: string, more: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id, group: id, mode: 'own', step: 0, steps: 1, thread: id, agent: 'claude', task: `задание ${id}`, project: '/п', at: 1, edit: false,
  status: 'done', answer: `ответ ${id}`, model: '', seconds: 1, sessionId: `s-${id}`, ...more,
});
test('история переживает перезапуск, новые впереди, файл виден только владельцу', () => {
  const f = file(), h = new History(f);
  h.start(entry('1')); h.start(entry('2', { status: 'running', answer: '' }));
  const again = new History(f).list();
  assert.deepEqual(again.map((e) => [e.id, e.status]), [['2', 'stopped'], ['1', 'done']]);
  assert.match(again[0]!.answer, /Прервано/);
  assert.equal(statSync(f).mode & 0o777, 0o600);
});
test('испорченный файл истории не мешает запуску', () => {
  for (const bad of ['{', '{}', '[null,{"id":1}]']) { const f = file(); writeFileSync(f, bad); assert.deepEqual(new History(f).list(), []); }
});
test('удаление не трогает задание в работе', () => {
  const f = file(), h = new History(f);
  h.start(entry('1')); h.start(entry('2', { status: 'running' })); h.start(entry('3', { changeId: 'c' }));
  h.remove((e) => e.changeId === 'c');
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')).map((e: HistoryEntry) => e.id), ['2', '3']);
  h.decide('c', 'accepted'); assert.equal(h.find('3')!.decision, 'accepted');
});
test('родное продолжение только из чтения в чтение', () => {
  const read = entry('1'), edited = entry('2', { edit: true });
  assert.equal(nativeSession([read], false), 's-1');
  assert.equal(nativeSession([read], true), undefined);
  assert.equal(nativeSession([read, edited], false), undefined);
  assert.equal(nativeSession([], false), undefined);
});
test('память текстом: порядок, судьба правок, ограничение длины', () => {
  assert.equal(withMemory([], 'привет'), 'привет');
  const text = withMemory([entry('1'), entry('2', { files: [{ path: 'a.txt', status: 'added', added: 1, removed: 0 }], decision: 'rejected' })], 'дальше');
  assert.match(text, /задание 1[\s\S]*ответ 1[\s\S]*задание 2[\s\S]*a\.txt; человек их отклонил[\s\S]*Новое сообщение человека:\nдальше$/);
  assert.ok(withMemory([entry('1', { answer: 'я'.repeat(200_000) })], 'x').length < 41_000);
});
test('сообщения настоящих программ о забытом разговоре', () => {
  for (const m of ['No conversation found with session ID: 0', 'thread/resume failed: no rollout found for thread id 0', 'conversation "0" not found']) assert.match(m, FORGOTTEN);
  assert.doesNotMatch('Лимит исчерпан', FORGOTTEN);
});
