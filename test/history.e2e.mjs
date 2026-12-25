// Проверка окна: история и продолжение разговора. Агенты поддельные.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const data = mkdtempSync(join(tmpdir(), 'office-app-'));
const work = join(realpathSync(mkdtempSync(join(tmpdir(), 'office-work-'))), 'сайт');
cpSync(resolve('test-project'), work, { recursive: true });
for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', '1']]) execFileSync('git', args, { cwd: work });
writeFileSync(join(work, 'заметка.txt'), 'моё');
const fake = (name) => resolve('test/fake', name);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ projectDir: work, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
let app = await launchOffice(data);
let page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const shot = (_page, name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const card = (id = 'claude') => page.locator(`[data-agent=${id}]`);
const send = async (text) => { await page.fill('#t', text); await page.click('#go'); };
const answer = () => page.locator('#out li').first();
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await card(id).getByText('Свободен').waitFor({ timeout: 25000 }); };
await free();


const got = async (text) => { const p = answer().locator('.answer').filter({ hasText: text }); await p.waitFor({ timeout: 25000 }); await free(); return p.innerText(); };
const go = () => answer().getByRole('button', { name: 'Продолжить разговор' }).click();

await send('Claude: первое слово'); await got('первое слово');
await go();
await page.getByText('Продолжаешь разговор: Claude, «первое слово»').waitFor();
assert.equal(await page.isVisible('#modes'), false);
await send('второе.\nCodex: это не имя, а часть ответа');
let reply = JSON.parse(await got('второе'));
assert.deepEqual(reply.args.slice(-2), ['--resume', 'fake-session']);
assert.equal(reply.text, 'второе.\nCodex: это не имя, а часть ответа');
assert.equal(await page.locator('#out li').count(), 2); // Codex ничего не получил
await answer().getByText('продолжение разговора').waitFor();
assert.equal(await page.isVisible('#talk'), false);
await shot(page, '13-talk.png');
await go(); await send('ЗАБЫЛ третье');
reply = JSON.parse(await got('третье'));
assert.ok(!reply.args.includes('--resume') && /Человек: первое слово[\s\S]*Человек: второе/.test(reply.text), reply.text);
console.log('ок: разговор продолжается, а если программа его забыла, приложение напоминает');

// Продолжение с правками: вторые правки включают первые
const editing = async (text) => { await page.fill('#t', text); await page.check('#edit'); await page.click('#go'); await page.getByText('Всё равно отправить').click(); };
await go(); await editing('ДОБАВЬ раз'); await got('ДОБАВЬ раз');
const first = page.locator('#out li').filter({ hasText: 'ДОБАВЬ раз' }).last();
await go(); await editing('ДОБАВЬ два');
reply = JSON.parse(await got('ДОБАВЬ два'));
assert.ok(!reply.args.includes('--resume') && /Ты менял файлы: цепочка.txt; человек ещё не решил/.test(reply.text), reply.text);
await first.getByText('Эти правки вошли в новый ответ').waitFor();
assert.equal(await first.getByRole('button', { name: 'Принять' }).count(), 0);
await answer().getByRole('button', { name: 'Принять' }).click(); await answer().getByText('Принято:').waitFor();
assert.equal(readFileSync(join(work, 'цепочка.txt'), 'utf8'), 'claude\nclaude\n');
await go(); await send('после правок');
reply = JSON.parse(await got('после правок'));
assert.ok(!reply.args.includes('--resume') && /человек их принял/.test(reply.text) && reply.cwd === work);
console.log('ок: продолжение с правками видит прежнюю работу');

await page.getByText('Одно всем, сравнить').click(); await send('общий вопрос'); await free();
await page.getByText('По цепочке', { exact: true }).click(); await send('Codex: шаг один\nClaude: шаг два');
await answer().getByText('Цепочка закончена.').waitFor({ timeout: 40000 }); await free();
await page.getByText('Каждому своё').click(); await editing('Gemini: ДОБАВЬ ждёт'); await got('ждёт');
await app.close();

// После перезапуска
app = await launchOffice(data); page = await app.firstWindow(); await free();
assert.equal(await page.locator('#out li').count(), 1);
await answer().getByText('ждёт решения с прошлого раза').waitFor();
const past = page.locator('#past > li');
assert.equal(await past.count(), 8);
await past.filter({ hasText: 'Цепочка: Codex → Claude' }).waitFor();
const compare = past.filter({ hasText: 'Сравнение' }); await compare.locator('summary').click();
await compare.locator('section').first().waitFor();
assert.equal(await compare.locator('section').count(), 3);
const old = past.filter({ hasText: 'первое слово' }).last(); await old.locator('summary').first().click();
await shot(page, '14-history.png');
await page.fill('#search', 'шаг ДВА'); assert.equal(await past.count(), 1);
await page.fill('#search', 'такого нет'); await page.getByText('Ничего не нашлось.').waitFor();
await page.fill('#search', '');
// Разговор о другой папке: сначала предложить вернуться
const settings = () => JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8'));
const other = realpathSync(mkdtempSync(join(tmpdir(), 'office-other-')));
await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, other);
await page.click('#pick'); await page.getByText('Папка: office-other').waitFor();
const talked = past.filter({ hasText: 'после правок' }); await talked.locator('summary').click();
await talked.getByRole('button', { name: 'Продолжить разговор' }).click();
await page.getByText('Этот разговор был о папке «сайт»').waitFor(); await page.getByRole('button', { name: 'Перейти' }).click();
await page.getByText('Продолжаешь разговор: Claude, «после правок»').waitFor();
assert.equal(settings().projectDir, work);
await send('спустя перезапуск'); reply = JSON.parse(await got('спустя перезапуск'));
assert.ok(reply.args.includes('--resume'));
console.log('ок: история пережила перезапуск, поиск и возврат в папку работают');

await talked.getByRole('button', { name: 'Удалить из истории' }).click(); await talked.getByRole('button', { name: 'Точно удалить' }).click();
await page.waitForFunction(() => document.querySelectorAll('#past > li').length === 7);
const stored = () => JSON.parse(readFileSync(join(data, 'history.json'), 'utf8')).map((e) => e.task);
assert.ok(!stored().includes('после правок'));
await page.click('#wipe'); await page.click('#wipeyes'); await page.locator('#history').waitFor({ state: 'hidden' });
assert.deepEqual(stored(), ['ДОБАВЬ ждёт', 'спустя перезапуск']); // нерешённые правки и сегодняшнее на месте
assert.deepEqual(problems, []);
await app.close();
console.log('ок: удаление одной записи и всей истории');
