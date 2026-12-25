import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Changes, type Copy } from '../src/main/changes.ts';

const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PAGE = '<h1>Кофейня</h1>\n<p>1</p>\n<p>2</p>\n<p>3</p>\n<p>4</p>\n<p>Подвал</p>\n';
function setup(git = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-ch-')));
  const project = join(root, 'мой проект'), data = join(root, 'данные');
  mkdirSync(project);
  writeFileSync(join(project, 'index.html'), PAGE);
  if (git) { sh(project, 'init', '-q', '-b', 'main'); sh(project, 'add', '-A'); sh(project, 'commit', '-qm', 'начало'); }
  return { root, project, data, changes: new Changes(data), page: () => readFileSync(join(project, 'index.html'), 'utf8') };
}
const edit = (copy: Copy, from: string, to: string, file = 'index.html') => {
  const path = join(copy.cwd, file);
  writeFileSync(path, readFileSync(path, 'utf8').replace(from, to));
};
const clean = (s: ReturnType<typeof setup>) => {
  assert.equal(sh(s.project, 'branch', '--list', 'office/*'), '');
  assert.deepEqual(readdirSync(join(s.data, 'copies')), []);
  assert.equal(sh(s.project, 'worktree', 'list').split('\n').length, 1);
};

test('двое правят один файл: в проект попадает только принятое', async () => {
  const s = setup();
  const [a, b] = await Promise.all([s.changes.create('claude', 'заголовок', s.project), s.changes.create('codex', 'заголовок', s.project)]);
  assert.ok(!existsSync(join(a.cwd, '.git')), 'копия не ведёт к проекту');
  edit(a, 'Кофейня', 'Зерно'); edit(b, 'Кофейня', 'Чайная');
  const [ca, cb] = [await s.changes.finish(a, 'ок', 'm'), await s.changes.finish(b, 'ок', 'm')];
  assert.equal(s.page(), PAGE);
  assert.deepEqual(ca!.files.map((f) => [f.path, f.status, f.added, f.removed]), [['index.html', 'modified', 1, 1]]);
  assert.match(ca!.files[0]!.patch, /-<h1>Кофейня<\/h1>\n\+<h1>Зерно<\/h1>/);
  assert.equal((await s.changes.accept(ca!.id)).ok, true);
  assert.equal((await s.changes.reject(cb!.id)).ok, true);
  assert.equal(s.page(), PAGE.replace('Кофейня', 'Зерно'));
  assert.equal(sh(s.project, 'status', '--porcelain'), '');
  assert.equal((await s.changes.accept(cb!.id)).ok, false);
  clean(s);
});
test('конфликт: проект нетронут, причина названа', async () => {
  const s = setup();
  const a = await s.changes.create('claude', 'x', s.project), b = await s.changes.create('codex', 'x', s.project);
  edit(a, 'Кофейня', 'Зерно'); edit(b, 'Кофейня', 'Чайная');
  const ca = (await s.changes.finish(a, '', ''))!, cb = (await s.changes.finish(b, '', ''))!;
  await s.changes.accept(ca.id);
  const head = sh(s.project, 'rev-parse', 'HEAD'), page = s.page();
  const result = await s.changes.accept(cb.id);
  assert.equal(result.ok, false);
  assert.match(result.message, /Проект не изменён.*Конфликт.*index\.html/);
  assert.equal(sh(s.project, 'rev-parse', 'HEAD'), head);
  assert.equal(s.page(), page);
  assert.equal(sh(s.project, 'status', '--porcelain'), '');
  assert.equal((await s.changes.reject(cb.id)).ok, true);
  clean(s);
});
test('разные места одного файла: можно принять обоих', async () => {
  const s = setup();
  const a = await s.changes.create('claude', 'x', s.project), b = await s.changes.create('codex', 'x', s.project);
  edit(a, 'Кофейня', 'Зерно'); edit(b, 'Подвал', 'Контакты');
  const ca = (await s.changes.finish(a, '', ''))!, cb = (await s.changes.finish(b, '', ''))!;
  assert.ok((await s.changes.accept(ca.id)).ok && (await s.changes.accept(cb.id)).ok);
  assert.equal(s.page(), PAGE.replace('Кофейня', 'Зерно').replace('Подвал', 'Контакты'));
});
test('несохранённые изменения: предупреждаем, не затираем, чужие файлы не трогаем', async () => {
  const s = setup();
  writeFileSync(join(s.project, 'index.html'), 'моё'); writeFileSync(join(s.project, 'заметки.txt'), 'моё');
  const status = await s.changes.status(s.project);
  assert.deepEqual(status.state === 'ready' && status.dirty.sort(), ['index.html', 'заметки.txt']);
  const a = await s.changes.create('claude', 'x', s.project);
  assert.equal(readFileSync(join(a.cwd, 'index.html'), 'utf8'), PAGE);
  edit(a, 'Кофейня', 'Зерно');
  const ca = (await s.changes.finish(a, '', ''))!;
  const refused = await s.changes.accept(ca.id);
  assert.match(refused.message, /Проект не изменён.*несохранённые.*index\.html/);
  assert.equal(s.page(), 'моё');
  sh(s.project, 'checkout', '--', 'index.html');
  assert.ok((await s.changes.accept(ca.id)).ok);
  assert.equal(s.page(), PAGE.replace('Кофейня', 'Зерно'));
  assert.equal(readFileSync(join(s.project, 'заметки.txt'), 'utf8'), 'моё');
});
test('новый файл агента не затирает такой же несохранённый', async () => {
  const s = setup();
  const a = await s.changes.create('claude', 'x', s.project);
  writeFileSync(join(a.cwd, 'about.txt'), 'агент');
  const ca = (await s.changes.finish(a, '', ''))!;
  writeFileSync(join(s.project, 'about.txt'), 'моё');
  assert.equal((await s.changes.accept(ca.id)).ok, false);
  assert.equal(readFileSync(join(s.project, 'about.txt'), 'utf8'), 'моё');
});
test('нет git: сами не создаём; по кнопке создаём, секреты и файлы не трогаем', async () => {
  const s = setup(false);
  writeFileSync(join(s.project, '.env'), 'KEY=1');
  assert.deepEqual(await s.changes.status(s.project), { state: 'no-git' });
  await assert.rejects(s.changes.create('claude', 'x', s.project), /нет git/);
  assert.ok(!existsSync(join(s.project, '.git')));
  assert.equal((await s.changes.initGit(s.project)).ok, true);
  assert.deepEqual(await s.changes.status(s.project), { state: 'ready', dirty: [] });
  assert.equal(sh(s.project, 'ls-files'), 'index.html');
  assert.deepEqual(readdirSync(s.project).sort(), ['.env', '.git', 'index.html']);
});
test('папка внутри чужого git, который её не знает, считается папкой без git', async () => {
  const s = setup();
  mkdirSync(join(s.project, 'новая')); writeFileSync(join(s.project, 'новая/a.txt'), 'a');
  assert.deepEqual(await s.changes.status(join(s.project, 'новая')), { state: 'no-git' });
});
test('подпапка проекта: агент получает её копию, правки снаружи не попадают', async () => {
  const s = setup();
  mkdirSync(join(s.project, 'сайт')); writeFileSync(join(s.project, 'сайт/a.txt'), 'a\n');
  sh(s.project, 'add', '-A'); sh(s.project, 'commit', '-qm', '2');
  const a = await s.changes.create('gemini', 'x', join(s.project, 'сайт'));
  assert.deepEqual(readdirSync(a.cwd), ['a.txt']);
  writeFileSync(join(a.cwd, 'a.txt'), 'b\n'); writeFileSync(join(a.dir, 'index.html'), 'взлом');
  const ca = (await s.changes.finish(a, '', ''))!;
  assert.deepEqual(ca.files.map((f) => f.path), ['a.txt']);
  await s.changes.accept(ca.id);
  assert.equal(readFileSync(join(s.project, 'сайт/a.txt'), 'utf8'), 'b\n');
  assert.equal(s.page(), PAGE);
});
test('перезапуск: готовые правки ждут решения, брошенная копия убирается, чужие копии целы', async () => {
  const s = setup();
  sh(s.project, 'worktree', 'add', '-q', '-b', 'mine', join(s.root, 'чужая'));
  rmSync(join(s.root, 'чужая'), { recursive: true }); // например, отключённый диск
  const a = await s.changes.create('claude', 'x', s.project), b = await s.changes.create('codex', 'y', s.project);
  edit(a, 'Кофейня', 'Зерно'); await s.changes.finish(a, 'ответ', 'm');
  const again = new Changes(s.data);
  const pending = await again.pending();
  assert.deepEqual(pending.map((p) => [p.agent, p.task, p.answer, p.changes.files.length]), [['claude', 'x', 'ответ', 1]]);
  assert.ok(!existsSync(b.dir));
  assert.equal((await again.accept(pending[0]!.changes.id)).ok, true);
  assert.match(sh(s.project, 'worktree', 'list'), /\[mine\]/);
});
test('без изменений копия сразу убирается', async () => {
  const s = setup();
  assert.equal(await s.changes.finish(await s.changes.create('claude', 'x', s.project), '', ''), null);
  clean(s);
});
test('хуки проекта и подложенный агентом .git не выполняются', async () => {
  const s = setup();
  const trap = join(s.root, 'СРАБОТАЛО');
  for (const hook of ['post-checkout', 'pre-commit', 'post-merge', 'reference-transaction']) {
    const path = join(s.project, '.git/hooks', hook);
    writeFileSync(path, `#!/bin/sh\ntouch "${trap}"\n`); chmodSync(path, 0o755);
  }
  const a = await s.changes.create('codex', 'x', s.project);
  sh(a.cwd, 'init', '-q'); sh(a.cwd, 'config', 'core.fsmonitor', `touch "${trap}"; false`);
  edit(a, 'Кофейня', 'Зерно');
  const ca = (await s.changes.finish(a, '', ''))!;
  assert.deepEqual(ca.files.map((f) => f.path), ['index.html']);
  assert.ok((await s.changes.accept(ca.id)).ok);
  assert.ok(!existsSync(trap));
  clean(s);
});
test('другая ветка: переносятся только правки агента, а не вся прежняя ветка', async () => {
  const s = setup();
  sh(s.project, 'switch', '-qc', 'опыт'); writeFileSync(join(s.project, 'опыт.txt'), '1'); sh(s.project, 'add', '-A'); sh(s.project, 'commit', '-qm', 'о');
  const a = await s.changes.create('claude', 'x', s.project);
  edit(a, 'Кофейня', 'Зерно');
  const ca = (await s.changes.finish(a, '', ''))!;
  sh(s.project, 'switch', '-q', 'main');
  assert.ok((await s.changes.accept(ca.id)).ok);
  assert.ok(!existsSync(join(s.project, 'опыт.txt')));
  assert.equal(s.page(), PAGE.replace('Кофейня', 'Зерно'));
});
test('новые, удалённые, двоичные и пропущенные файлы описаны верно', async () => {
  const s = setup();
  writeFileSync(join(s.project, '.gitignore'), '*.log\n'); sh(s.project, 'add', '-A'); sh(s.project, 'commit', '-qm', '2');
  const a = await s.changes.create('claude', 'x', s.project);
  rmSync(join(a.cwd, 'index.html')); writeFileSync(join(a.cwd, 'новый «файл» [1].txt'), 'привет\n');
  writeFileSync(join(a.cwd, 'pic.bin'), Buffer.from([0, 1, 2, 0])); writeFileSync(join(a.cwd, 'x.log'), '1');
  const ca = (await s.changes.finish(a, '', ''))!;
  assert.deepEqual(Object.fromEntries(ca.files.map((f) => [f.path, f.status])), { 'index.html': 'deleted', 'pic.bin': 'added', 'новый «файл» [1].txt': 'added' });
  assert.match(ca.files.find((f) => f.path === 'pic.bin')!.patch, /Двоичный/);
  assert.match(ca.files.find((f) => f.path.startsWith('новый'))!.patch, /\+привет/);
  assert.deepEqual(ca.skipped, ['x.log']);
});
test('цепочка: второй видит правки первого, итог один и включает обоих', async () => {
  const s = setup();
  const a = await s.changes.create('claude', '1', s.project); edit(a, 'Кофейня', 'Зерно');
  const ca = (await s.changes.finish(a, '', ''))!;
  const b = await s.changes.create('codex', '2', s.project, ca.id);
  assert.match(readFileSync(join(b.cwd, 'index.html'), 'utf8'), /Зерно/);
  edit(b, 'Подвал', 'Контакты');
  const cb = (await s.changes.finish(b, '', '', ca.id))!;
  assert.deepEqual(cb.files.map((f) => [f.path, f.added]), [['index.html', 2]]);
  assert.deepEqual((await s.changes.pending()).map((p) => p.changes.id), [cb.id]);
  await assert.rejects(s.changes.create('gemini', '3', s.project, ca.id), /предыдущего агента/);
  assert.ok((await s.changes.accept(cb.id)).ok);
  assert.equal(s.page(), PAGE.replace('Кофейня', 'Зерно').replace('Подвал', 'Контакты'));
  clean(s);
});
test('цепочка: второй не справился, правки первого остались', async () => {
  const s = setup();
  const a = await s.changes.create('claude', '1', s.project); edit(a, 'Кофейня', 'Зерно');
  const ca = (await s.changes.finish(a, '', ''))!;
  const b = await s.changes.create('codex', '2', s.project, ca.id); edit(b, 'Подвал', 'Мусор');
  await s.changes.discard(b);
  assert.ok((await s.changes.accept(ca.id)).ok);
  assert.equal(s.page(), PAGE.replace('Кофейня', 'Зерно'));
  clean(s);
});
