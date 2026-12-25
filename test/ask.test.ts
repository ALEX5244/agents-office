import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { AgentAdapter, Question } from '../src/main/agents/adapter.ts';
import { askServer } from '../src/main/agents/ask-server.ts';
import { claude, claudeArgs, claudeDecision } from '../src/main/agents/claude.ts';
import { isPlainCall } from '../src/main/agents/codex-call.ts';
import { codex, codexDecision, inside, serverArgs } from '../src/main/agents/codex.ts';
import { gemini, geminiDecision, geminiSettingsProblem } from '../src/main/agents/gemini.ts';
import { liveCount } from '../src/main/agents/process.ts';
import type { AgentEvent } from '../src/shared/types.ts';

const dir = () => realpathSync(mkdtempSync(join(tmpdir(), 'office-ask-')));
const all: [AgentAdapter, string][] = [[claude, 'claude'], [codex, 'codex'], [gemini, 'agy']];
function start(adapter: AgentAdapter, program: string, text: string, answer: boolean | 'never', home = dir()) {
  const cwd = dir(), asked: Question[] = [], events: AgentEvent[] = [];
  const env = { PATH: process.env.PATH!, HOME: home };
  const run = adapter.start({ file: resolve('test/fake', program), cwd, env, text, edit: true, forbidden: '/проект', model: 'm-1',
    ask: (q) => { asked.push(q); return answer === 'never' ? new Promise(() => {}) : Promise.resolve(answer); } }, (e) => events.push(e));
  return { cwd, asked, events, run, last: async () => { await run.done; return events.at(-1)!; } };
}
for (const [adapter, program] of all) {
  test(`${adapter.id}: вопрос с точной командой, «Разрешить» выполняет, «Нет» не выполняет`, async () => {
    const command = 'touch "след $X.txt"; echo готово';
    const [yes, no] = [start(adapter, program, `КОМАНДА=${command}`, true), start(adapter, program, `КОМАНДА=${command}`, false)];
    const [a, b] = [await yes.last(), await no.last()];
    assert.deepEqual(yes.asked, [{ kind: 'command', text: command }]);
    assert.deepEqual(no.asked, yes.asked);
    assert.ok(a.type === 'done' && /вывод: готово/.test(a.text), JSON.stringify(a));
    assert.ok(existsSync(join(yes.cwd, 'след .txt')));
    assert.ok(b.type === 'done' && /отказ/.test(b.text) && b.denied === 1, JSON.stringify(b));
    assert.ok(!existsSync(join(no.cwd, 'след .txt')));
    assert.equal(liveCount(), 0);
  });
  test(`${adapter.id}: «Стоп» во время вопроса завершает программу, команда не выполнена`, async () => {
    const s = start(adapter, program, 'КОМАНДА=touch след.txt', 'never');
    while (!s.asked.length) await new Promise((r) => setTimeout(r, 10));
    await s.run.stop();
    assert.equal((await s.last()).type, 'stopped');
    assert.ok(!existsSync(join(s.cwd, 'след.txt')));
    assert.equal(liveCount(), 0);
  });
}
test('просьба выйти из защиты отклоняется без вопроса человеку', async () => {
  for (const [adapter, program] of all.slice(1)) {
    const s = start(adapter, program, 'ПОБЕГ\nКОМАНДА=touch след.txt', true);
    await s.last();
    assert.deepEqual(s.asked, []);
    assert.ok(!existsSync(join(s.cwd, 'след.txt')));
  }
  let asked = 0;
  const ask = async () => { asked++; return true; };
  assert.equal((await claudeDecision(ask, 'Bash', { command: 'ls', dangerouslyDisableSandbox: true })).behavior, 'deny');
  assert.equal((await claudeDecision(ask, 'Write', { file_path: '/etc/x' })).behavior, 'deny');
  assert.equal(asked, 0);
});
test('Gemini замолчал после «Нет»: это отказ, а не ошибка', async () => {
  const last = await start(gemini, 'agy', 'БЕЗ_ОТВЕТА\nКОМАНДА=ls', false).last();
  assert.ok(last.type === 'done' && last.denied === 1 && /Ты не разрешил/.test(last.text), JSON.stringify(last));
});
test('Gemini выполнил команду без вопроса: работа прекращается с ошибкой', async () => {
  const last = await start(gemini, 'agy', 'МОЛЧА\nКОМАНДА=ls', true).last();
  assert.ok(last.type === 'error' && /без вопроса/.test(last.message), JSON.stringify(last));
});
test('Gemini: заранее разрешённое в личных настройках не пропускаем', () => {
  const check = (settings: string) => { const home = dir(); mkdirSync(join(home, '.gemini/antigravity-cli'), { recursive: true }); writeFileSync(join(home, '.gemini/antigravity-cli/settings.json'), settings); return geminiSettingsProblem(home); };
  assert.equal(geminiSettingsProblem(dir()), null);
  assert.equal(check('{"colorScheme":"dark","permissions":{"allow":["read_file(/x)"],"deny":["command(rm)"]}}'), null);
  for (const bad of ['{"permissions":{"allow":["command(npm test)"]}}', '{"toolPermission":"always-proceed"}', '{"toolPermission":"proceed-in-sandbox"}', '{"allowNonWorkspaceAccess":true}', '{мусор']) assert.match(check(bad)!, /без вопросов/);
});
test('Codex: если вопросы уходят не человеку, работа не начинается', async () => {
  const home = join(dir(), 'автопроверка'); mkdirSync(home);
  const s = start(codex, 'codex', 'КОМАНДА=touch след.txt', true, home);
  const last = await s.last();
  assert.ok(last.type === 'error' && /не подтвердила, что будет спрашивать/.test(last.message), JSON.stringify(last));
  assert.ok(!existsSync(join(s.cwd, 'след.txt')));
});
test('Codex: личные подключения отключены, опасных режимов нет', () => {
  const args = serverArgs('/bin/codex', { edit: true, forbidden: '/проект' }, [{ name: 'a.b', transport: { type: 'stdio' } }, { name: 'c', transport: { type: 'streamable_http' } }]);
  assert.ok(args.includes('mcp_servers={"a.b"={command="/usr/bin/false",enabled=false},"c"={url="http://127.0.0.1:9",enabled=false}}'));
  assert.match(args.join(' '), /"\/проект"="deny"/);
  assert.ok(!args.some((a) => /danger|bypass|full-access|never/.test(a)));
});
test('Codex: понятный вызов проходит, спрятанная просьба о правах нет', () => {
  for (const good of [
    'const r = await tools.exec_command({cmd:"node -e \\"console.log(2+2)\\" && touch a",yield_time_ms:10000}); text(r.output); text(`exit_code=${r.exit_code}`);',
    'const [a,b] = await Promise.all([tools.exec_command({cmd:"ls"}), tools.exec_command({cmd:\'cat a\', workdir:"/x"})]); text("a "+a.output);',
    '{"cmd":"ls","yield_time_ms":1}',
    'const r = await tools.exec_command({cmd:"node --check cart.js",workdir:"/x y","yield_time_ms":10000,\'max_output_tokens\':2000}); text(r.output);',
  ]) assert.ok(isPlainCall(good), good);
  for (const bad of [
    'await tools.exec_command({cmd:"a",sandbox_permissions:"require_escalated"})', 'const k="sand"+"box"; await tools.exec_command({cmd:"a",[k]:"x"})',
    'const o={cmd:"a"}; await tools.exec_command(o)', 'const f=tools.exec_command; f({cmd:"a"})', 'await tools["exec_"+"command"]({cmd:"a"})',
    'await tools.exec_command({cmd:"a",...x})', 'const t=tools; t.x()', 'x=/"/; await tools.exec_command({cmd:"a",justification:"b"}) //"',
    'await tools.exec_command({cmd:"a","sand\\x62ox":1})', '{"cmd":"a","justification":"b"}',
    'await tools.exec_command({cmd:"a","justification":"b"})', 'await tools.exec_command({"cmd":"a",["tty"]:1})', 'await tools.exec_command({cmd:"a","tty"+x:1})',
  ]) assert.ok(!isPlainCall(bad), bad);
  const call = ['await tools.exec_command({cmd:"npm test"})'], ask = { command: 'npm test', commandActions: [{ type: 'unknown' }] };
  assert.equal(codexDecision(ask, call), 'ask');
  assert.equal(codexDecision({ command: 'cat a', commandActions: [{ type: 'read' }] }, call), 'allow');
  for (const [command, want] of [['cat a.css "b c.html"', 'allow'], ['ls', 'allow'], ['cat a > b', 'ask'], ['cat a; rm b', 'ask'], ['cat $(rm b)', 'ask'], ['lsof', 'ask'], ['cat a\nrm b', 'ask']]) {
    assert.equal(codexDecision({ command, commandActions: [{ type: 'unknown', command }] }, call), want, command);
  }
  assert.equal(codexDecision(ask, []), 'deny');
  for (const extra of [{ reason: 'дай права' }, { approvalId: 'x' }, { kind: 'writeStdin' }, { networkApprovalContext: {} }]) assert.equal(codexDecision({ ...ask, ...extra }, call), 'deny');
});
test('пути: ссылки и «..» не выводят из копии', () => {
  const cwd = dir(), out = dir();
  symlinkSync(out, join(cwd, 'ссылка'));
  assert.ok(inside(cwd, 'новая/папка/a.txt') && inside(cwd, join(cwd, '..a.txt')));
  for (const bad of ['../a.txt', join(out, 'a.txt'), 'ссылка/a.txt', `${cwd}-2/a.txt`]) assert.ok(!inside(cwd, bad), bad);
  assert.equal(geminiDecision({ name: 'edit_file', kind: 'edit', args: { Path: join(cwd, 'a') } }, cwd), 'allow');
  assert.equal(geminiDecision({ name: 'read_file', kind: 'read', args: { Path: join(cwd, 'a') }, locations: [{ path: out }] }, cwd), 'deny');
  assert.equal(geminiDecision({ name: 'read_file', kind: 'read' }, cwd), 'deny');
  assert.equal(geminiDecision({ name: 'чужой_инструмент', kind: 'other' }, cwd), 'deny');
});
test('Claude: команды доступны только вместе с вопросами и защитой', () => {
  const tools = (a: string[]) => a[a.indexOf('--tools') + 1];
  assert.equal(tools(claudeArgs({ edit: true })), 'Read,Glob,Grep,Edit,Write');
  assert.equal(tools(claudeArgs({}, '{}')), 'Read,Glob,Grep,WebSearch,WebFetch');
  const args = claudeArgs({ edit: true, forbidden: '/проект' }, '{}');
  assert.equal(tools(args), 'Read,Glob,Grep,Edit,Write,Bash,WebSearch,WebFetch');
  assert.ok(!args.includes('--allowedTools')); // при правках о поиске спрашиваем
  const s = JSON.parse(args[args.indexOf('--settings') + 1]!);
  assert.deepEqual([s.permissions.ask, s.sandbox.enabled, s.sandbox.failIfUnavailable, s.sandbox.autoAllowBashIfSandboxed, s.sandbox.allowUnsandboxedCommands, s.sandbox.filesystem.denyWrite], [['Bash', 'WebSearch', 'WebFetch'], true, true, false, false, ['/проект']]);
});
test('сервер вопросов не отвечает без ключа', async () => {
  const s = await askServer(async () => ({ behavior: 'allow' }));
  const { url } = JSON.parse(s.config).mcpServers.office;
  assert.match(url, /^http:\/\/127\.0\.0\.1:/);
  assert.equal((await fetch(url, { method: 'POST', body: '{"id":1,"method":"tools/call"}' })).status, 401);
  s.close();
});
