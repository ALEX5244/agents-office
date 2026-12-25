// Твой стол: кофе, пока агенты работают; лампа и поворот головы при вопросе; печать; стопка ответов. Два агента из трёх.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-desk-'))), data = join(root, 'data'), work = join(root, 'сайт'), fake = (n) => resolve('test/fake', n);
cpSync(resolve('test-project'), work, { recursive: true }); mkdirSync(data);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, projectDir: work, skipped: ['gemini'], me: { name: 'Аня', hair: 'bun' }, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const app = await launchOffice(data), page = await app.firstWindow(), problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e)));
await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].isFocused = () => true; });
const shot = async (name) => { if (process.env.SHOTS) await page.locator('#stage').screenshot({ path: join(process.env.SHOTS, name) }); };
const card = (id) => page.locator(`.card[data-agent=${id}]`), mood = (m) => page.locator(`#boss .boss.${m}`).waitFor({ state: 'attached', timeout: 25000 });
const count = async () => Number(await page.textContent('#boss .count text')), free = async () => { for (const id of ['claude', 'codex']) await card(id).getByText('Свободен').waitFor({ timeout: 25000 }); };
const cup = () => page.evaluate(() => { const r = document.querySelector('#boss .cup rect').getBoundingClientRect(), h = document.querySelector('#boss .head').getBoundingClientRect(); return Math.round(r.left - h.right); });

await free(); await mood('rest');
const seats = await page.evaluate(() => [...document.querySelectorAll('#desks > g')].filter((g) => g.getBoundingClientRect().width).map((g) => [g.textContent, g.getAttribute('transform')]));
assert.deepEqual(seats, [['Claude', 'translate(330 232)'], ['Codex', 'translate(670 232)']]);
assert.ok(!/Gemini/.test(await page.inputValue('#t'))); // и в примере только те, кто в офисе
await page.getByText('Одно всем, сравнить').waitFor();
await shot('40-rest.png');
console.log('ок: двое стоят по центру, третьего нигде нет');

await page.fill('#t', 'Claude: ДОЛГО'); await mood('type'); await page.waitForTimeout(400); await shot('41-type.png'); await mood('rest');
await page.click('#go'); await mood('coffee');
const far = await cup(); let near = far, taken = false;
for (let i = 0; i < 40; i++) { await page.waitForTimeout(200); near = Math.min(near, await cup()); if (near < 8 && !taken) { taken = true; await page.waitForTimeout(400); await shot('42-coffee.png'); break; } }
assert.ok(far > 20 && near < 8, `кружка должна дойти до лица: ${far} → ${near}`);
assert.equal(await page.locator('#boss .bar').count(), 1);
await page.fill('#t', 'Codex: привет'); await mood('type'); await mood('coffee'); // дописали и снова пьём
console.log('ок: печатаем, а пока агент работает, пьём кофе');

const place = join(work, 'след.txt');
await page.fill('#t', `Codex: КОМАНДА=touch "${place}"`); await page.check('#edit'); await page.click('#go');
await Promise.race([page.getByText('Создать git').click().then(() => page.getByText('Понятно').click()).then(() => page.click('#go')), card('codex').locator('.perm').waitFor()]).catch(() => {});
await card('codex').locator('.perm').waitFor({ timeout: 25000 });
await mood('ask.to-right'); // Codex сидит справа, кофе отставлен, хотя Claude ещё работает
await page.waitForTimeout(600); assert.ok(await cup() > 20); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#boss .beam')).visibility), 'visible');
await shot('43-ask.png');
await card('codex').getByRole('button', { name: 'Разрешить' }).click(); await mood('coffee');
await card('claude').getByText('Стоп', { exact: true }).click(); await free(); await mood('rest');
assert.equal(await count(), 1); // остановленное задание ответом не считается
console.log('ок: вопрос зажигает лампу и важнее кофе, после ответа снова кофе');

await page.getByText('Одно всем, сравнить').click(); await page.fill('#t', 'сравни'); await page.click('#go');
await page.waitForFunction(() => document.querySelector('#boss .count text').textContent === '3', null, { timeout: 25000 }); await free(); await shot('44-pile.png');
await page.evaluate(() => scrollTo(0, 0)); await page.locator('#boss .pile').focus(); await page.keyboard.press('Enter'); await page.waitForFunction(() => scrollY > 50);
// Кому движение мешает, у того анимаций нет, а поза всё равно понятна
await page.emulateMedia({ reducedMotion: 'reduce' }); await page.evaluate(() => scrollTo(0, 0)); await page.fill('#t', 'Claude: ДОЛГО'); await page.click('#go'); await mood('coffee'); await page.waitForTimeout(300);
assert.ok(await cup() < 8); await card('claude').getByText('Стоп', { exact: true }).click(); await free();
assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
console.log('ок: стопка растёт и открывает ответы, без анимации поза сохраняется');
