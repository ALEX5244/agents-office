// Проверка окна: вопросы о разрешениях и цепочки. Агенты поддельные.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
const app = await launchOffice(data);
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
const shot = (_page, name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const card = (id = 'claude') => page.locator(`[data-agent=${id}]`);
const send = async (text) => { await page.fill('#t', text); await page.click('#go'); };
const answer = () => page.locator('#out li').first();
const cols = answer().locator('section');
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await card(id).getByText('Свободен').waitFor({ timeout: 25000 }); };
await free();

// Вопросы о командах и уведомление
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].isFocused = () => true; }); // в тесте настоящих уведомлений не показываем
const sure = async () => { await page.click('#go'); await page.getByText('Всё равно отправить').click(); };
const outside = join(work, '..', 'след.txt');
await page.fill('#t', `Claude: КОМАНДА=touch "${outside}"`); await page.check('#edit'); await sure();
const perm = card().locator('.perm');
await perm.waitFor();
assert.equal(await perm.locator('pre').innerText(), `touch "${outside}"`);
await card().getByText('Ждёт твоего решения').waitFor();
await page.locator('.bub.ask').getByText('Нужно твоё решение').waitFor();
await page.waitForTimeout(4500); // персонаж уже за столом, вопрос всё ещё на месте
await page.locator('.bub.ask').getByText('Нужно твоё решение').waitFor();
assert.ok(!existsSync(outside));
const badge = () => app.evaluate(({ app }) => app.dock.getBadge());
assert.equal(await badge(), '1');
await shot(page, '10-ask.png');
await perm.getByRole('button', { name: 'Нет', exact: true }).click();
await answer().getByText('ты не разрешил: 1').waitFor({ timeout: 25000 });
assert.ok(!existsSync(outside));
assert.equal(await badge(), '');
await free();
await page.fill('#t', `Gemini: КОМАНДА=touch "${outside}"`); await page.check('#edit'); await sure();
await card('gemini').locator('.perm').getByRole('button', { name: 'Разрешить' }).click();
await answer().getByText('вывод:').waitFor({ timeout: 25000 });
assert.ok(existsSync(outside)); // подделка работает без защиты, поэтому видно, что «Разрешить» выполняет команду
await free();
console.log('ок: точная команда, «Нет» не выполняет, «Разрешить» выполняет');

// Цепочка: порядок, передача результата, общие правки, остановка
await page.getByText('По цепочке', { exact: true }).click();
await page.fill('#t', 'просто текст'); await page.click('#go');
assert.match(await page.innerText('#hint'), /с имени агента/);
await page.fill('#t', 'Gemini: ДОБАВЬ первое\nClaude: ДОБАВЬ второе\nCodex: ДОБАВЬ третье'); await page.check('#edit'); await sure();
await cols.nth(1).getByText('Ждёт предыдущего').waitFor();
assert.equal(await page.isDisabled('#pick'), true);
await answer().getByText('Цепочка закончена.').waitFor({ timeout: 50000 });
assert.match(await cols.nth(1).locator('.answer').innerText(), /Результат предыдущего агента \(Gemini\)/);
assert.match(await cols.nth(2).locator('.answer').innerText(), /Результат предыдущего агента \(Claude\)/);
assert.equal(await answer().getByRole('button', { name: 'Принять' }).count(), 1);
await shot(page, '11-chain.png');
await answer().getByRole('button', { name: 'Принять' }).click();
await answer().getByText('Принято:').waitFor();
assert.equal(readFileSync(join(work, 'цепочка.txt'), 'utf8'), 'gemini\nclaude\ncodex\n');
await free();
await page.fill('#t', 'Codex: ДОБАВЬ КОМАНДА=touch лишний.txt\nClaude: ДОБАВЬ второе'); await page.check('#edit'); await sure();
await card('codex').locator('.perm').getByRole('button', { name: 'Нет', exact: true }).click();
await answer().getByText('Цепочка остановлена: ты не разрешил действие для Codex').waitFor({ timeout: 25000 });
await cols.nth(1).getByText('Не начиналось').waitFor();
await shot(page, '12-chain-stop.png');
await answer().getByRole('button', { name: 'Отклонить' }).click(); await answer().getByText('Отклонено:').waitFor();
await free();
await send('Codex: ЛИМИТ\nClaude: второе');
await answer().getByText('Цепочка остановлена: у Codex не получилось').waitFor({ timeout: 25000 });
await free();
assert.equal(await page.isDisabled('#pick'), false);
console.log('ок: цепочка передаёт результат и правки, отказ и ошибка её останавливают');
assert.deepEqual(problems, []);
await app.close();
