import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claude, claudeDecision } from '../src/main/agents/claude.ts';
import { codex, codexArgs } from '../src/main/agents/codex.ts';
import { gemini, geminiDecision } from '../src/main/agents/gemini.ts';
import { agentEnv } from '../src/main/env.ts';
import { freshPictures, Photos } from '../src/main/photos.ts';
import { safeUrl, splitLinks } from '../src/shared/links.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), 'office-')));
const urls = (text: string) => splitLinks(text).flatMap((p) => (typeof p === 'string' ? [] : [p.url]));

test('ссылки: адреса находятся, знаки препинания и файлы ссылками не становятся', () => {
  assert.deepEqual(urls('Цена (https://a.ru/x_(1)). Ещё specodezhdapro.ru, склад; https://b.kz/p?q=1&r=2!'), ['https://a.ru/x_(1)', 'https://specodezhdapro.ru/', 'https://b.kz/p?q=1&r=2']);
  assert.deepEqual(urls('index.html cart.js почта@mail.ru v2.0.1 и т.д. README.md node.js'), []);
  assert.equal(splitLinks('до https://a.ru, после').map((p) => (typeof p === 'string' ? p : p.text)).join(''), 'до https://a.ru, после');
});
test('ссылки: открываются только обычные сайты', () => {
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'https://bank.ru@evil.com/', 'x-apple.systempreferences:', 'ssh://a', '', null, 5]) assert.equal(safeUrl(bad), null, String(bad));
  assert.equal(safeUrl('https://a.ru/x'), 'https://a.ru/x');
});
test('хранилище: только настоящие фото и только свои имена, лишнее удаляется', () => {
  const d = dir(), photos = new Photos(d), a = photos.save(PNG), b = photos.save(PNG);
  assert.deepEqual(readFileSync(photos.path(a)!), PNG);
  assert.throws(() => photos.save(Buffer.from('<svg onload=alert(1)>')));
  for (const bad of ['../settings.json', '/etc/passwd', `../${a}`, 5, undefined]) assert.equal(photos.path(bad), null);
  photos.keep([a]); assert.deepEqual(readdirSync(d), [a]); assert.equal(photos.path(b), null);
});
test('картинки агента: берём только новые файлы картинок, ссылки не открываем', () => {
  const d = dir(), put = (n: string) => writeFileSync(join(d, n), PNG);
  put('new.png'); put('old.png'); put('auth.json'); utimesSync(join(d, 'old.png'), 1, 1); symlinkSync('/etc/passwd', join(d, 'x.png')); mkdirSync(join(d, 'd.png'));
  assert.deepEqual(freshPictures(d, Date.now() - 5000), [join(d, 'new.png')]);
  assert.deepEqual(freshPictures(join(d, 'нет'), 0), []);
});
test('фото доходит до каждой программы своим способом', async () => {
  const cwd = dir(), photo = join(cwd, 'p.png'), env = agentEnv(process.env); writeFileSync(photo, PNG);
  const go = async (a: typeof claude, more = {}) => { let last: any; await a.start({ file: join(import.meta.dirname, 'fake', a.program), cwd, env: { ...env, HOME: cwd }, text: 'опиши', photos: [photo], ask: async () => false, ...more }, (e) => { last = e; }).done; assert.equal(last.type, 'done', last.message); return JSON.parse(last.text); };
  const c = await go(claude); assert.deepEqual([c.images, c.text], [1, 'опиши']);
  assert.ok((await go(codex)).args.includes(`--image=${photo}`));
  assert.equal((await go(gemini)).images, 1);
  assert.ok(codexArgs('/c', { photos: ['/a b.png'], sessionId: 's' }).indexOf('--image=/a b.png') > 1);
});
test('поиск: свободно при чтении, с вопросом при правках и с чужими инструментами', async () => {
  const asked: string[] = [], ask = async (q: { kind: string; text: string }) => { asked.push(`${q.kind}:${q.text}`); return true; };
  await claudeDecision(ask, 'WebSearch', { query: 'цена' }); await claudeDecision(ask, 'WebFetch', { url: 'https://a.ru' });
  assert.deepEqual(asked, ['search:цена', 'search:https://a.ru']);
  assert.equal((await claudeDecision(async () => false, 'WebSearch', { query: 'x' })).behavior, 'deny');
  const s = { name: 'search_web', args: {} };
  assert.deepEqual([geminiDecision(s, '/', {}), geminiDecision(s, '/', { edit: true }), geminiDecision(s, '/', { tools: [{ name: 'a', kind: 'stdio', keys: [] }] })], ['allow', 'ask', 'ask']);
});
