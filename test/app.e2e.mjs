// Проверка настоящего окна с поддельным claude: npm run test:app
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const data = mkdtempSync(join(tmpdir(), 'office-app-'));
const project = resolve('test-project');
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, met: ['gemini'], programs: { claude: resolve('test/fake/claude'), codex: resolve('test/fake/codex'), gemini: '/нет/agy' } }));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const survivors = async (pids) => { for (let i = 0; i < 50 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 20)); return pids.filter(alive); };
const launch = () => launchOffice(data);
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });

let app = await launch();
let page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const card = (id = 'claude') => page.locator(`[data-agent=${id}]`);
const send = async (text) => { await page.fill('#t', text); await page.click('#go'); };
const answer = () => page.locator('#out li').first();

await card().getByText('Свободен').waitFor();
await card('codex').getByText('Свободен').waitFor();
await card('gemini').getByText('По указанному пути программы нет').waitFor();
assert.equal(await page.evaluate(() => typeof window.require + typeof window.process), 'undefinedundefined');
await send('Claude: привет');
assert.match(await page.innerText('#hint'), /Сначала выбери папку/);

const choose = (path) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path);
await choose(process.env.HOME); await page.click('#pick');
await page.locator('#hint').getByText('Эту папку выбрать нельзя').waitFor();
await choose(project); await page.click('#pick');
await page.getByText('Папка: test-project').waitFor();
await shot(page, '1-start.png');
console.log('ок: старт, запрет личной папки, выбор папки');

await send('Claude: HTML\nGemini: проверь');
assert.match(await page.innerText('#hint'), /Не отправлено: Gemini \(не установлен\)/);
await answer().getByText('<b>жирный</b>').waitFor({ timeout: 25000 });
assert.equal(await page.locator('#out img, #out .answer b').count(), 0);
console.log('ок: ответ пришёл и показан как текст, а не HTML');

// Чиним Gemini: указываем путь, не перезапуская приложение
await choose(resolve('test/fake/agy'));
await card('gemini').getByText('Указать путь…').click();
await card('gemini').getByText('Свободен').waitFor();
assert.deepEqual(await card('codex').locator('option').allInnerTexts(), ['По умолчанию', 'GPT-A', 'GPT-B']);
await card('codex').locator('select').selectOption('gpt-b');
await card('gemini').locator('select').selectOption('gemini-x-low');
await card().getByText('Программа', { exact: true }).click();
await card().locator('.models textarea').fill('opus\n--bad\nmy-model');
await card().getByText('Сохранить список').click();
await page.waitForFunction(() => document.querySelectorAll('[data-agent=claude] option').length === 3);
await card().locator('select').selectOption('my-model');
console.log('ок: путь исправлен на ходу, модели выбраны, список Claude изменён');

// Одно всем: один падает по лимиту, двое отвечают
await page.getByText('Одно всем, сравнить').click();
await send('ЛИМИТ');
const cols = answer().locator('section');
await cols.nth(1).getByText('Лимит Codex исчерпан').waitFor();
await cols.nth(2).getByText('Лимит Gemini исчерпан').waitFor();
await cols.nth(0).getByText('my-model').waitFor({ timeout: 25000 });
for (const id of ['claude', 'codex', 'gemini']) await card(id).getByText('Свободен').waitFor({ timeout: 15000 });
await send('сравни');
await cols.nth(1).getByText('gpt-b').first().waitFor({ timeout: 25000 });
await cols.nth(2).getByText('gemini-x-low').first().waitFor({ timeout: 25000 });
await shot(page, '4-compare.png');
for (const id of ['claude', 'codex', 'gemini']) await card(id).getByText('Свободен').waitFor({ timeout: 15000 });
await page.getByText('Каждому своё').click();
console.log('ок: сравнение, сбой одних не мешает другим');

await send('Claude: ДОЛГО УПРЯМО');
await send('Claude: второе');
await card().getByText('в очереди ещё 1').waitFor();
const pids = /pids-(\d+)-(\d+)/.exec(await card().getByText(/pids-/).innerText()).slice(1).map(Number);
assert.ok(pids.every(alive));
await page.waitForTimeout(5500); await shot(page, '2-work.png');
await card().getByText('Стоп', { exact: true }).click();
await answer().getByText('Остановлено').waitFor({ timeout: 6000 });
assert.deepEqual(await survivors(pids), []);
await card().getByText('Свободен').waitFor({ timeout: 15000 });
assert.equal(await page.getByText('Отменено').count(), 1);
console.log('ок: «Стоп» завершил процессы и отменил очередь');

// Правки: папка без git, затем двое меняют один файл
const work = join(mkdtempSync(join(tmpdir(), 'office-work-')), 'сайт');
cpSync(project, work, { recursive: true });
const title = () => /<h1>(.*)<\/h1>/.exec(readFileSync(join(work, 'index.html'), 'utf8'))[1];
const before = title();
await choose(work); await page.click('#pick'); await page.getByText('Папка: сайт').waitFor();
await page.getByText('Одно всем, сравнить').click();
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await card(id).getByText('Свободен').waitFor({ timeout: 25000 }); };
await page.check('#edit'); await send('ЗАГОЛОВОК=Новый');
await page.locator('#notice').getByText('нет git').waitFor();
assert.ok(!existsSync(join(work, '.git')));
await page.getByText('Создать git', { exact: true }).click();
await page.getByText('Git создан').waitFor();
writeFileSync(join(work, 'заметка.txt'), 'моё');
await page.click('#go');
await page.locator('#notice').getByText('заметка.txt').waitFor();
await shot(page, '7-dirty.png');
await page.getByText('Всё равно отправить').click();
assert.equal(await page.isChecked('#edit'), false);
await cols.nth(0).getByRole('button', { name: 'Принять' }).waitFor({ timeout: 25000 });
await cols.nth(1).getByRole('button', { name: 'Принять' }).waitFor({ timeout: 25000 });
await free();
assert.equal(await cols.nth(2).getByRole('button', { name: 'Принять' }).count(), 0); // Gemini ничего не менял
assert.equal(title(), before);
await cols.nth(0).locator('summary').click();
await cols.nth(0).getByText('+  <h1>Новый-claude</h1>').waitFor();
await shot(page, '8-changes.png');
await cols.nth(1).getByRole('button', { name: 'Принять' }).click();
await cols.nth(1).getByText('Принято:').waitFor();
assert.equal(title(), 'Новый-codex');
await cols.nth(0).getByRole('button', { name: 'Принять' }).click();
await cols.nth(0).getByText('Конфликт').waitFor();
assert.equal(title(), 'Новый-codex');
await shot(page, '9-conflict.png');
await cols.nth(0).getByRole('button', { name: 'Отклонить' }).click();
await cols.nth(0).getByText('Отклонено:').waitFor();
assert.equal(title(), 'Новый-codex');
assert.equal(execFileSync('git', ['branch', '--list', 'office/*'], { cwd: work }).toString(), '');
await page.getByText('Каждому своё').click();
await send('Claude: ЗАГОЛОВОК=Тайком');
await page.waitForFunction(() => /ЗАГОЛОВОК=Тайком/.test(document.querySelector('#out li .q').textContent), null, { timeout: 25000 });
assert.equal(title(), 'Новый-codex'); // без галочки правок нет
await free();
await page.check('#edit'); await send('Claude: ЗАГОЛОВОК=Потом'); await page.getByText('Всё равно отправить').click();
await answer().getByRole('button', { name: 'Принять' }).waitFor({ timeout: 25000 }); await free();
console.log('ок: git по кнопке, предупреждение, принять, конфликт, отклонить');


await send('Claude: ДОЛГО');
const last = /pids-(\d+)-(\d+)/.exec(await card().getByText(/pids-/).innerText()).slice(1).map(Number);
assert.ok(last.every(alive));
const closed = app.waitForEvent('close');
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); }).catch(() => {});
await closed;
assert.deepEqual(await survivors(last), []);
console.log('ок: закрытие окна не оставило процессов');

app = await launch(); page = await app.firstWindow();
await page.getByText('Папка: сайт').waitFor();
const saved = page.locator('#out li').filter({ hasText: 'ЗАГОЛОВОК=Потом' });
await saved.getByText('ждёт решения с прошлого раза').waitFor();
await saved.getByRole('button', { name: 'Принять' }).click();
await saved.getByText('Принято:').waitFor();
assert.equal(title(), 'Потом-claude');
await card('codex').getByText('Свободен').waitFor();
assert.equal(await card('codex').locator('select').inputValue(), 'gpt-b');
assert.equal(await card('gemini').locator('select').inputValue(), 'gemini-x-low');
assert.equal(await card().locator('select').inputValue(), 'my-model');
await app.close();
assert.deepEqual(problems, []);
console.log('ок: папка и модели запомнились, ошибок в окне нет');
