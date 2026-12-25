import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTask } from '../src/shared/parse.ts';
import { JobQueue } from '../src/shared/queue.ts';

test('каждому своё задание', () => {
  assert.deepEqual(parseTask('Claude: сделай экран\nКодекс, проверь\n@gemini найди примеры'), [
    { agent: 'claude', text: 'сделай экран' }, { agent: 'codex', text: 'проверь' }, { agent: 'gemini', text: 'найди примеры' }]);
});
test('без имени задание получают все, пустое не получает никто', () => {
  assert.deepEqual(parseTask(' привет ').map((j) => j.agent), ['claude', 'codex', 'gemini']);
  assert.deepEqual(parseTask('  \n '), []);
  assert.deepEqual(parseTask('Claude:'), []);
});
test('общий текст достаётся каждому, многострочное задание не рвётся', () => {
  assert.deepEqual(parseTask('Сайт кофейни\nClaude: раз\nдва\nCodex: три'), [
    { agent: 'claude', text: 'Сайт кофейни\nраз\nдва' }, { agent: 'codex', text: 'Сайт кофейни\nтри' }]);
});
test('имя внутри фразы не считается обращением', () => {
  assert.equal(parseTask('Расскажи, чем claude отличается').length, 3);
});
test('очередь: по одному, по порядку, ошибка не останавливает остальных', async () => {
  const log: string[] = [];
  let active = 0;
  const error = console.error; console.error = () => {};
  const queue = new JobQueue<string>(async (job) => {
    assert.equal(++active, 1);
    await new Promise((r) => setTimeout(r, 5));
    active--; log.push(job);
    if (job === 'б') throw new Error('сбой');
  });
  ['а', 'б', 'в'].forEach((j) => queue.add(j));
  assert.equal(queue.waiting, 2);
  await new Promise((r) => setTimeout(r, 60));
  console.error = error;
  assert.deepEqual(log, ['а', 'б', 'в']);
  assert.equal(queue.busy, false);
});
test('очередь: clear убирает только неначатое', async () => {
  const log: string[] = [];
  const queue = new JobQueue<string>(async (job) => { await new Promise((r) => setTimeout(r, 5)); log.push(job); });
  ['а', 'б', 'в'].forEach((j) => queue.add(j));
  assert.deepEqual(queue.clear(), ['б', 'в']);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(log, ['а']);
});
