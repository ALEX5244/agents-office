import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent } from '../src/shared/types.ts';
import { claude, claudeArgs, ClaudeReader } from '../src/main/agents/claude.ts';
import { liveCount, stopAll } from '../src/main/agents/process.ts';
import { agentEnv } from '../src/main/env.ts';
import { checkFolder } from '../src/main/folder.ts';
import { jsonLines } from '../src/main/ndjson.ts';

const file = join(import.meta.dirname, 'fake/claude');
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'office-')));
const env = agentEnv({ ...process.env, ANTHROPIC_API_KEY: 'x', CODEX_API_KEY: 'x', ANTHROPIC_BASE_URL: 'x', CLAUDECODE: '1' });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Кто остался. Системе нужно мгновение, чтобы убрать завершённый процесс из списка; даём ей не больше секунды. */
async function survivors(pids: number[]) {
  for (let i = 0; i < 50 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 20));
  return pids.filter(alive);
}

async function run(text: string) {
  const events: AgentEvent[] = [];
  await claude.start({ file, cwd, env, text }, (e) => events.push(e)).done;
  return events;
}
async function startLong(text: string) {
  const events: AgentEvent[] = [];
  let ready!: (pids: number[]) => void;
  const pids = new Promise<number[]>((r) => { ready = r; });
  const job = claude.start({ file, cwd, env, text }, (e) => {
    events.push(e);
    const m = e.type === 'status' && /pids-(\d+)-(\d+)/.exec(e.text);
    if (m) ready([Number(m[1]), Number(m[2])]);
  });
  return { job, events, pids: await pids };
}

test('спецсимволы доходят буквально, папка верная, ключей в окружении нет', async () => {
  const text = '--help "$(touch hacked)" `id` ; rm -rf / \' ёж 🦔';
  const last = (await run(text)).at(-1)!;
  assert.equal(last.type, 'done');
  const got = JSON.parse((last as { text: string }).text);
  assert.equal(got.text, text);
  assert.equal(got.cwd, cwd);
  assert.deepEqual(got.env.filter((k: string) => /API_KEY|ANTHROPIC|CLAUDE/.test(k)), []);
  assert.ok(!got.args.includes(text));
});
test('только чтение: нет опасных флагов и лишних инструментов', () => {
  const args = claudeArgs({ sessionId: 's', model: 'm' });
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep,WebSearch,WebFetch');
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'WebSearch,WebFetch'); // только поиск, больше ничего без вопросов
  assert.ok(args.includes('--restricted'));
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.ok(!args.some((a) => /dangerously|bypass/i.test(a)));
  assert.equal(args[args.indexOf('--resume') + 1], 's');
});
test('нет входа, падение и отсутствие программы: понятные сообщения', async () => {
  const last = async (text: string) => (await run(text)).at(-1) as { type: string; message: string };
  assert.match((await last('НЕТ_ВХОДА')).message, /claude auth login/);
  assert.match((await last('ПАДЕНИЕ')).message, /код 3.*boom/);
  const events: AgentEvent[] = [];
  await claude.start({ file: '/нет/claude', cwd, env, text: 'x' }, (e) => events.push(e)).done;
  assert.equal(events.length, 1);
  assert.match((events[0] as { message: string }).message, /не найдена/);
});
test('лимит подписки: сообщение со временем обновления', () => {
  const reader = new ClaudeReader();
  reader.read({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1798186800 } });
  reader.read({ type: 'result', subtype: 'success', is_error: true, result: 'limit' });
  const end = reader.finish({ code: 1, stderr: '' });
  assert.match((end as { message: string }).message, /Лимит подписки Claude исчерпан\. Обновится/);
});
test('модель за отдельную плату: предупреждение, и её нет в исходном списке', () => {
  const reader = new ClaudeReader();
  reader.read({ type: 'result', subtype: 'success', is_error: true, result: 'Fable 5.2 requires usage credits. Switch to another model' });
  assert.match((reader.finish({ code: 1, stderr: '' }) as { message: string }).message, /платных кредитов/);
  assert.ok(!claude.defaultModels!.includes('fable'));
});
test('«Стоп» завершает агента и его помощника, даже если агент сопротивляется', async () => {
  for (const text of ['ДОЛГО', 'ДОЛГО УПРЯМО']) {
    const { job, events, pids } = await startLong(text);
    assert.ok(pids.every(alive));
    await job.stop(); await job.done;
    assert.deepEqual(await survivors(pids), []);
    assert.equal(events.at(-1)!.type, 'stopped');
    assert.equal(events.filter((e) => ['done', 'error', 'stopped'].includes(e.type)).length, 1);
  }
});
test('stopAll не оставляет процессов', async () => {
  const jobs = [await startLong('ДОЛГО'), await startLong('ДОЛГО')];
  await stopAll();
  assert.equal(liveCount(), 0);
  assert.deepEqual(await survivors(jobs.flatMap((j) => j.pids)), []);
});
test('приложение убито принудительно: агент и помощник тоже завершаются', async () => {
  const module = JSON.stringify(join(import.meta.dirname, '../src/main/agents/claude.ts'));
  const code = `import(${module}).then(({ claude }) => claude.start(${JSON.stringify({ file, cwd, env, text: 'ДОЛГО' })}, (e) => console.log(JSON.stringify(e))))`;
  const parent = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const pids = await new Promise<number[]>((resolve) => {
    let out = '';
    parent.stdout.on('data', (chunk) => { const m = /pids-(\d+)-(\d+)/.exec(out += chunk); if (m) resolve([Number(m[1]), Number(m[2])]); });
  });
  assert.ok(pids.every(alive));
  parent.kill('SIGKILL');
  for (let i = 0; i < 80 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(pids.filter(alive), []);
});
test('поток JSON режется где угодно', () => {
  const got: unknown[] = [];
  const lines = jsonLines((v) => got.push(v));
  const bytes = Buffer.from('{"a":"ёж"}\nмусор\n{"b":2}');
  for (const byte of bytes) lines.push(Buffer.from([byte]));
  lines.end();
  assert.deepEqual(got, [{ a: 'ёж' }, { b: 2 }]);
});
test('личные папки выбрать нельзя, проект можно, ссылка раскрывается', () => {
  const home = join(cwd, 'home');
  mkdirSync(join(home, '.codex/x'), { recursive: true }); mkdirSync(join(home, 'site')); mkdirSync(join(home, 'data'));
  symlinkSync(join(home, '.codex'), join(home, 'link'));
  const check = (dir: string) => checkFolder(dir, home, join(home, 'data'));
  for (const dir of ['/', home, cwd, join(home, '.codex'), join(home, '.codex/x'), join(home, 'link'), join(home, 'data')]) assert.ok('error' in check(dir), dir);
  assert.deepEqual(check(join(home, 'site')), { dir: join(home, 'site') });
  assert.ok('error' in check(join(home, 'нет')));
});
