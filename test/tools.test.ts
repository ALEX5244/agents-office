import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import type { AgentAdapter, Question, ToolServer } from '../src/main/agents/adapter.ts';
import { claude, claudeArgs, claudeDecision, claudeServer } from '../src/main/agents/claude.ts';
import { codex, serverArgs } from '../src/main/agents/codex.ts';
import { gemini, geminiDecision } from '../src/main/agents/gemini.ts';
import { liveCount, runProcess } from '../src/main/agents/process.ts';
import type { Vault } from '../src/main/setup.ts';
import { addCommand, joinLine, splitLine, Tools } from '../src/main/tools.ts';
import type { AgentEvent, AgentId, ToolDraft } from '../src/shared/types.ts';

const vault: Vault = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from([...t].reverse().join('')), decryptString: (b) => [...b.toString()].reverse().join('') };
const PROGRAMS: Record<AgentId, string> = { claude: 'claude', codex: 'codex', gemini: 'agy' };
const FILES: Record<AgentId, string> = { claude: '.claude.json', codex: '.codex/config.toml', gemini: '.gemini/config/mcp_config.json' };
const ALL: AgentId[] = ['claude', 'codex', 'gemini'];
function setup(missing: AgentId[] = []) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-tools-'))), home = join(root, 'дом'), dir = join(root, 'данные');
  mkdirSync(dir);
  for (const id of ALL) { mkdirSync(dirname(join(home, FILES[id])), { recursive: true }); writeFileSync(join(home, FILES[id]), JSON.stringify({ прочее: { a: [1] }, mcpServers: { мой: { type: 'stdio', command: '/bin/мой', args: ['--key', 'секрет'] } } })); }
  const env = { PATH: process.env.PATH!, HOME: home };
  const make = () => new Tools({ dir, home, vault, env: () => env, program: (id) => (missing.includes(id) ? null : resolve('test/fake', PROGRAMS[id])) });
  return { home, dir, env, make, tools: make(), text: (id: AgentId) => readFileSync(join(home, FILES[id]), 'utf8') };
}
const line = joinLine([process.execPath, '--no-warnings', resolve('src/main/check-server.ts')]);
const draft = (more: Partial<ToolDraft> = {}): ToolDraft => ({ name: 'office_check', kind: 'stdio', line, keys: [], agents: ALL, ...more });

test('добавить, выключить, включить, удалить: чужое и прежнее на месте', async () => {
  const s = setup(), before = ALL.map(s.text);
  const r = await s.tools.add(draft({ keys: [{ name: 'CHECK_KEY', value: 'тайна'.replace(/./g, 'k') + '-123' }] }));
  assert.ok(r.ok, r.message);
  let view = await s.tools.view();
  assert.deepEqual(view.tools[0]!.agents, { claude: 'on', codex: 'on', gemini: 'on' });
  assert.ok(view.others.claude.some((o) => o.name === 'мой') && !JSON.stringify(view.others).includes('секрет')); // чужие ключи не показываем
  for (const id of ALL) assert.ok(!s.text(id).includes('kkkkk-123'), id); // ключа в настройках нет
  assert.ok(!readFileSync(join(s.dir, 'tool-keys.json'), 'utf8').includes('kkkkk-123'));
  assert.ok((await s.tools.set('office_check', 'codex', false)).ok);
  assert.equal(s.text('codex'), before[1]);
  assert.deepEqual(await s.tools.active('codex'), []);
  assert.ok((await s.tools.set('office_check', 'codex', true)).ok);
  assert.equal((await s.make().active('codex'))[0]!.name, 'office_check'); // пережило перезапуск
  assert.deepEqual(s.tools.keyEnv(await s.tools.active('claude')), { CHECK_KEY: 'kkkkk-123' });
  assert.ok((await s.tools.remove('office_check')).ok);
  assert.deepEqual(ALL.map(s.text), before);
  assert.deepEqual((await s.tools.view()).tools, []);
  assert.equal(readFileSync(join(s.dir, 'tool-keys.json'), 'utf8'), '{}');
  const copies = readdirSync(join(s.dir, 'backups'));
  assert.ok(ALL.every((id) => copies.some((f) => f.startsWith(id))));
  for (const f of copies) assert.equal(statSync(join(s.dir, 'backups', f)).mode & 0o777, 0o600);
  assert.ok(!readFileSync(join(s.dir, 'backups', copies.find((f) => f.startsWith('claude'))!), 'utf8').includes('прочее'));
  assert.equal(readFileSync(join(s.dir, 'backups', copies.find((f) => f.startsWith('codex'))!), 'utf8'), before[1]);
});
test('чужая запись с тем же именем и изменённая запись не трогаются', async () => {
  const s = setup(), change = (id: AgentId, name: string, value: unknown) => { const all = JSON.parse(s.text(id)); all.mcpServers[name] = value; writeFileSync(join(s.home, FILES[id]), JSON.stringify(all)); };
  change('claude', 'office_check', { type: 'stdio', command: '/bin/чужой' });
  const mine = s.text('claude'), r = await s.tools.add(draft({ agents: ['claude', 'gemini'] }));
  assert.match(r.message, /уже есть другой/); assert.equal(s.text('claude'), mine);
  assert.deepEqual((await s.tools.view()).tools[0]!.agents, { claude: 'off', codex: 'off', gemini: 'on' });
  change('gemini', 'office_check', { command: '/bin/подмена' });
  assert.equal((await s.tools.view()).tools[0]!.agents.gemini, 'changed');
  assert.deepEqual(await s.tools.active('gemini'), []); // подменённое в офисе не запускаем
  const other = s.text('gemini');
  assert.match((await s.tools.remove('office_check')).message, /изменена вне приложения/);
  assert.equal(s.text('gemini'), other);
});
test('испорченные настройки и отсутствие программы: ничего не меняем', async () => {
  const s = setup(['codex']); writeFileSync(join(s.home, FILES.gemini), '{не json');
  assert.match((await s.tools.view()).problems.gemini!, /Не удалось прочитать/);
  const r = await s.tools.add(draft({ agents: ['codex', 'gemini'] }));
  assert.ok(!r.ok); assert.match(r.message, /Codex не установлена.*Не удалось прочитать/); assert.equal(s.text('gemini'), '{не json');
  assert.deepEqual((await s.tools.view()).tools, []);
});
test('проверка полей и честный план', () => {
  const { tools } = setup(), bad = (more: Partial<ToolDraft>, why: RegExp) => assert.throws(() => tools.plan(draft(more)), why);
  for (const name of ['', 'a__b', 'имя', 'a b', 'office', '-x']) bad({ name }, /Имя/);
  bad({ line: 'нет-такой-программы' }, /не найдена/); bad({ line: './x' }, /не найдена/); bad({ line: 'node "a' }, /кавычка/); bad({ line: 'node ${HOME}' }, /Подстановки/); bad({ line: 'node a\nb' }, /одной строкой/);
  bad({ agents: [] }, /агента/); bad({ keys: [{ name: 'A_KEY', value: '' }] }, /значение/);
  for (const name of ['PATH', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'NODE_OPTIONS', 'DYLD_INSERT_LIBRARIES', 'https_proxy', 'a-b']) bad({ keys: [{ name, value: 'x' }] }, /Имя ключа/);
  bad({ kind: 'http', line: 'http://example.com/mcp' }, /https/); bad({ kind: 'http', line: 'https://u:p@example.com' }, /пароль/); bad({ kind: 'http', line: 'file:///etc' }, /https/);
  const p = tools.plan(draft({ line: 'npx -y пакет --token=abc; rm -rf /' }));
  assert.match(p.run, /\/npx -y .*'--token=abc;' rm -rf \/$/); assert.match(p.access.join(), /скачать/); assert.match(p.warnings.join(), /прямо в строке/); assert.equal(p.changes.length, 3);
  assert.deepEqual(splitLine(`a "b c" 'd $X' e\\ f ""`), ['a', 'b c', 'd $X', 'e f', '']);
  for (const parts of [['a', "b'c", 'd e', '$X', '']]) assert.deepEqual(splitLine(joinLine(parts)), parts);
});
test('сетевой сервер: ключ проверяется и не попадает в файлы, у Gemini только в офисе', async () => {
  const server = createServer((q, a) => { a.writeHead(q.url === '/нет' ? 404 : q.headers.authorization === 'Bearer верный' || q.headers.authorization === 'Bearer good' ? 200 : 401).end('{}'); });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, s = setup(), http = (value?: string) => draft({ name: 'web-1', kind: 'http', line: url, keys: value ? [{ name: '', value }] : [] });
  await assert.rejects(s.tools.add(http()), /требует ключ/); await assert.rejects(s.tools.add(http('bad')), /не принял/);
  assert.deepEqual((await s.tools.view()).tools, []);
  const before = s.text('gemini');
  assert.ok((await s.tools.add(http('good'))).ok); server.close();
  assert.equal(s.text('gemini'), before);
  assert.match(s.text('claude'), /Bearer \$\{OFFICE_KEY_WEB_1\}/); assert.match(s.text('codex'), /OFFICE_KEY_WEB_1/);
  assert.equal((await s.tools.active('gemini')).length, 1);
  await assert.rejects(s.make().add(draft({ name: 'x', kind: 'http', line: url })), /не отвечает/);
});
test('MCP-сервер в своей группе не переживает агента, даже если не хочет завершаться', async () => {
  const mark = `stubborn-${Date.now()}`, stubborn = `process.on("SIGTERM",()=>{});setInterval(()=>{},1000);"${mark}"`;
  const alive = () => execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' }).includes(mark);
  const agent = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(stubborn)}],{detached:true,stdio:'ignore'}).unref();setTimeout(()=>process.exit(0),Number(process.argv[1]))`;
  const go = (ms: string) => runProcess({ file: process.execPath, args: ['-e', agent, ms], cwd: '/', env: {}, track: true });
  await go('1500').done; assert.ok(!alive());
  const long = go('60000'); await new Promise((r) => setTimeout(r, 1500)); assert.ok(alive()); await long.stop(); assert.ok(!alive()); assert.equal(liveCount(), 0);
});
test('команды программ', () => {
  const t: ToolServer = { name: 'a', kind: 'stdio', command: '/x y', args: ['--z', '"'], keys: ['K'] };
  assert.deepEqual(claudeServer(t), { type: 'stdio', command: '/x y', args: ['--z', '"'], env: { K: '${K}' } });
  assert.deepEqual(addCommand('gemini', t).args, ['mcp', 'add', 'a', '--', '/x y', '--z', '"']);
  assert.deepEqual(addCommand('codex', { name: 'w', kind: 'http', url: 'https://e', keys: ['K'] }).args, ['mcp', 'add', 'w', '--url', 'https://e', '--bearer-token-env-var', 'K']);
  const args = serverArgs('/bin/codex', { tools: [t] }, [{ name: 'a', transport: { type: 'stdio' } }, { name: 'чужой', transport: { type: 'stdio' } }]).join(' ');
  assert.match(args, /"чужой"=\{command="\/usr\/bin\/false",enabled=false\}/); assert.match(args, /"a"=\{command="\/x y",args=\["--z","\\""\],env_vars=\["K"\],enabled=true,default_tools_approval_mode="prompt"/); assert.match(args, /default_permissions="office-read"/);
  const read = claudeArgs({ tools: [t] }, '{}'); assert.ok(read.includes('Read,Glob,Grep,WebSearch,WebFetch') && !read.includes('--allowedTools') && read.includes('default')); assert.ok(read.some((a) => a.includes('"mcp__a"')));
});
test('чтение с инструментами: разрешены только вопросы о включённом сервере', async () => {
  const o = { tools: [{ name: 'a', kind: 'stdio' as const, keys: [] }] }, yes = async () => true;
  assert.equal((await claudeDecision(yes, 'mcp__a__x', {}, o)).behavior, 'allow');
  for (const tool of ['mcp__b__x', 'mcp__aa__x', 'Bash', 'Write']) assert.equal((await claudeDecision(yes, tool, { command: 'ls' }, o)).behavior, 'deny', tool);
  const ge = (name: string, args: object, kind = 'execute') => geminiDecision({ name, args: args as Record<string, unknown>, kind }, '/', { ...o, home: '/нет' });
  assert.equal(ge('call_mcp_tool', { ServerName: 'a', ToolName: 'x' }), 'ask'); assert.equal(ge('call_mcp_tool', { ServerName: 'b', ToolName: 'x' }), 'deny');
  assert.equal(ge('run_command', { CommandLine: 'ls' }), 'deny'); assert.equal(ge('edit_file', { Path: '/x' }, 'edit'), 'deny');
});
for (const [adapter, id] of [[claude, 'claude'], [codex, 'codex'], [gemini, 'gemini']] as [AgentAdapter, AgentId][]) {
  test(`${id}: спрашивает о вызове, ключ доходит, «Нет» останавливает`, async () => {
    const s = setup(); assert.ok((await s.tools.add(draft({ agents: [id], keys: [{ name: 'CHECK_KEY', value: 'k' }] }))).ok);
    const tools = await s.tools.active(id), go = async (text: string, answer: boolean, edit = false) => {
      const asked: Question[] = [], events: AgentEvent[] = [];
      await adapter.start({ file: resolve('test/fake', PROGRAMS[id]), cwd: s.dir, env: { ...s.env, ...s.tools.keyEnv(tools) }, text, edit, tools, ask: async (q) => { asked.push(q); return answer; } }, (e) => events.push(e)).done;
      return { asked, last: events.at(-1)! };
    };
    for (const edit of [false, true]) {
      const yes = await go('ИНСТРУМЕНТ=office_check/code_word', true, edit);
      assert.deepEqual(yes.asked, [{ kind: 'tool', text: 'office_check: code_word\n{\n  "а": 1\n}' }]);
      assert.ok(yes.last.type === 'done' && /лиловый кашалот 27. Ключ: получен/.test(yes.last.text), JSON.stringify(yes.last));
    }
    const no = await go('ИНСТРУМЕНТ=office_check/code_word', false); assert.ok(no.last.type === 'done' && /отказ/.test(no.last.text));
    const foreign = await go('ИНСТРУМЕНТ=мой/x', true); assert.equal(foreign.asked.length, 0); assert.ok(foreign.last.type === 'done' && /отказ/.test(foreign.last.text));
    if (id !== 'claude') { const silent = await go('МОЛЧА ИНСТРУМЕНТ=office_check/code_word', true); assert.ok(silent.last.type === 'error' && /без вопроса/.test(silent.last.message), JSON.stringify(silent.last)); }
    if (id === 'codex') assert.equal((await go('ФОРМА ИНСТРУМЕНТ=office_check/code_word', true)).asked.length, 0);
    assert.equal(liveCount(), 0);
  });
}
