import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent } from '../src/shared/types.ts';
import type { AgentAdapter } from '../src/main/agents/adapter.ts';
import { claude, claudeArgs } from '../src/main/agents/claude.ts';
import { codex, codexArgs } from '../src/main/agents/codex.ts';
import { gemini, geminiArgs } from '../src/main/agents/gemini.ts';
import { agentEnv } from '../src/main/env.ts';
import { SettingsStore } from '../src/main/settings.ts';

const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'office-')));
const env = agentEnv({ ...process.env, OPENAI_API_KEY: 'x', CODEX_API_KEY: 'x', GEMINI_API_KEY: 'x', GOOGLE_API_KEY: 'x' });
const file = (a: AgentAdapter) => join(import.meta.dirname, 'fake', a.program);
type Last = { type: string; text: string; message: string; denied: number; sessionId: string; model?: string };
async function run(a: AgentAdapter, text: string, model?: string) {
  const events: AgentEvent[] = [];
  await a.start({ file: file(a), cwd, env, text, model }, (e) => events.push(e)).done;
  assert.equal(events.filter((e) => ['done', 'error', 'stopped'].includes(e.type)).length, 1);
  return { events, last: events.at(-1) as unknown as Last };
}

test('Codex и Gemini: текст доходит буквально, ключей нет, модель передана', async () => {
  const text = '--help "$(id)" `x` \' ёж';
  for (const [agent, session] of [[codex, 'cx-1'], [gemini, 'ag-1']] as const) {
    const { last } = await run(agent, text, 'some-model');
    assert.equal(last.type, 'done');
    const got = JSON.parse(last.text);
    assert.ok(got.text.endsWith(text));
    assert.deepEqual(got.env.filter((k: string) => /API_KEY/.test(k)), []);
    assert.equal(got.args[got.args.indexOf('--model') + 1], 'some-model');
    assert.equal(last.sessionId, session);
    assert.equal(last.model, 'some-model');
  }
});
test('Codex: берётся итоговый ответ, а не промежуточный, отказ посчитан', async () => {
  const { last } = await run(codex, 'x');
  assert.ok(!last.text.includes('Сейчас посмотрю'));
  assert.equal(last.denied, 1);
});
test('Codex: читать можно только папку, опасных флагов нет', () => {
  const args = codexArgs('/bin/codex', {});
  assert.ok(args.includes('permissions.office-read.filesystem={":minimal"="read","/System/Library/OpenSSL"="read",":workspace_roots"={"."="read"},"/bin/codex"="read"}'));
  assert.ok(args.includes('--ignore-user-config'));
  assert.ok(!args.some((a) => /danger|bypass|full-access|"write"|--trust|^--sandbox/.test(a)));
});
test('Gemini: запись и команды запрещены, опасных флагов нет', () => {
  const args = geminiArgs({});
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]!);
  assert.deepEqual(settings.permissions.deny, ['write_file(*)', 'command(*)', 'execute_url(*)', 'mcp(*)']);
  assert.equal(settings.allowNonWorkspaceAccess, false);
  assert.equal(settings.agentMode, '');
  assert.ok(args.includes('--sandbox') && !args.some((a) => /dangerously/.test(a)));
});
test('режим правок: команды и основной проект по-прежнему закрыты', () => {
  const cx = codexArgs('/bin/codex', { edit: true, forbidden: '/проект' }).join(' ');
  assert.match(cx, /"\."="write","\.git"="read"/);
  assert.match(cx, /"\/проект"="deny"/);
  const ag = geminiArgs({ edit: true, forbidden: '/проект' });
  assert.deepEqual(JSON.parse(ag[ag.indexOf('--settings') + 1]!).permissions.deny, ['read_file(/проект)', 'command(*)', 'execute_url(*)', 'mcp(*)']);
  const cl = claudeArgs({ edit: true });
  assert.equal(cl[cl.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write');
  assert.equal(cl[cl.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.ok(![cx, ...ag, ...cl].some((a) => /dangerously|bypass|full-access/.test(a)));
});
test('Gemini: пустой ответ после отказа не выдаётся за успех', async () => {
  const { last } = await run(gemini, 'ОТКАЗ');
  assert.equal(last.type, 'error');
  assert.match(last.message, /получил отказ/);
});
test('лимит и вход: понятные сообщения', async () => {
  assert.match((await run(codex, 'ЛИМИТ')).last.message, /Лимит Codex исчерпан/);
  assert.match((await run(gemini, 'ЛИМИТ')).last.message, /Лимит Gemini исчерпан/);
  const quota = (await run(gemini, 'КВОТА')).last; assert.equal(quota.type, 'error'); assert.match(quota.message, /^Лимит Gemini исчерпан\. Обновится \d+ [а-я]+.*\d\d:\d\d\.$/);
  assert.match((await run(codex, 'НЕТ_ВХОДА')).last.message, /codex login/);
});
test('проверка и списки моделей: скрытые модели и почта не показываются', async () => {
  for (const agent of [codex, gemini, claude]) {
    const info = await agent.check(file(agent), env, cwd);
    assert.equal(info.state, 'ready');
    assert.ok(!JSON.stringify(info).includes('@'));
  }
  assert.deepEqual(await codex.listModels(file(codex), env, cwd), [{ id: 'gpt-a', name: 'GPT-A' }, { id: 'gpt-b', name: 'GPT-B' }]);
  assert.deepEqual((await gemini.listModels(file(gemini), env, cwd))!.map((m) => m.id), ['gemini-x-high', 'gemini-x-low']);
  assert.equal(await claude.listModels(file(claude), env, cwd), null);
});
test('настройки: модель сохраняется, опасные имена отбрасываются, битый файл не мешает', () => {
  const path = join(cwd, 'settings.json');
  const store = new SettingsStore(path);
  store.data.models.codex = 'gpt-a';
  store.data.modelLists.claude = ['opus', '--dangerous', 'sonnet[1m]'];
  store.save();
  const again = new SettingsStore(path).data;
  assert.equal(again.models.codex, 'gpt-a');
  assert.deepEqual(again.modelLists.claude, ['opus', 'sonnet[1m]']);
  writeFileSync(path, '{oops');
  assert.deepEqual(new SettingsStore(path).data.models, {});
});
