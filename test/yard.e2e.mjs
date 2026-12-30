// Улица в объёмном офисе: дверь, снежки, снеговик, мишени, окна. Агенты поддельные.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-yard-'))), data = join(root, 'data'), work = join(root, 'сайт'), fake = (n) => resolve('test/fake', n);
cpSync(resolve('test-project'), work, { recursive: true }); mkdirSync(data);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, projectDir: work, me: { name: 'Аня', hair: 'bun', shirt: 'green' }, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const app = await launchOffice(data), page = await app.firstWindow(), problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e)));
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name) }); };
const talk = page.locator('#walk .talk'), said = page.locator('#walk .said'), canvas = page.locator('#walk canvas');
/** Держим клавишу, пока не появится нужная кнопка. */
const walkTo = async (key, text) => { await page.keyboard.down(key); try { await page.waitForFunction((t) => { const b = document.querySelector('#walk .talk'); return !b.hidden && b.textContent.includes(t); }, text, { timeout: 15000 }); } finally { await page.keyboard.up(key); } };

await page.evaluate(() => { document.documentElement.dataset.rest = 'off'; }); // отдых агентов проверяет life.e2e.mjs
for (const id of ['claude', 'codex', 'gemini']) await page.locator(`.card[data-agent=${id}]`).getByText('Свободен').waitFor({ timeout: 25000 });
await page.click('#enter'); await canvas.waitFor(); await page.waitForTimeout(900);
assert.equal(await page.locator('#t').isVisible(), false); assert.equal(await talk.isVisible(), false);
const mugs = page.locator('#walk .mugs');
/** Держим клавишу, пока координата не дойдёт до нужной: время зависит от нагрузки, а место нет. */
const go = async (key, axis, sign, value) => { await page.keyboard.down(key); try { await page.waitForFunction(([a, s, v]) => Math.sign(document.querySelector('#walk canvas').dataset[a] - v) === s, [axis, sign, value], { timeout: 15000 }); } catch (e) { console.log(`не дошли: ${key} ${axis} ${value}; ${await where()}`); throw e; } finally { await page.keyboard.up(key); } };
const where = () => page.evaluate(() => { const c = document.querySelector('#walk canvas'), s = document.querySelector('#walk .said'); return `${c?.dataset.x} ${c?.dataset.z}, сказано: ${s?.hidden ? '' : s?.textContent}, кнопки: ${[...document.querySelectorAll('#walk button')].filter((b) => b.offsetParent).map((b) => b.textContent)}`; });
/** Кидаем, пока не услышим нужное. */
const until = async (text, tries = 12) => { for (let i = 0; i < tries; i++) { await page.keyboard.press('r'); try { await said.getByText(text).waitFor({ timeout: 1500 }); return; } catch {} } assert.fail(`не дождались: ${text}; ${await where()}`); };
/** Встаём напротив двери. На занятом Mac клавиша отпускается позже, и человек проскакивает дальше: тогда возвращаемся. */
const atDoor = async () => { await go('w', 'z', -1, 3.6); for (let i = 0; i < 4 && Number(await canvas.getAttribute('data-z')) < 2.9; i++) await go('s', 'z', 1, 3.1); };
const goOut = async () => { await atDoor(); assert.equal(await mugs.getByText('R:').isVisible(), false); await go('d', 'x', 1, 11);  await mugs.getByText('R:').waitFor(); };
await goOut(); await said.getByText('Кидай снежки').waitFor(); await page.waitForTimeout(500); await shot('120-door.png');
console.log('ок: вышли на улицу через дверь');
await go('w', 'z', -1, -10); await page.waitForTimeout(300); await shot('121-corner.png');
await go('a', 'x', -1, 8.5); await until('Снеговик: Ой!'); await shot('122-hit.png');
await said.getByText('Снеговик попал!').waitFor({ timeout: 8000 }); await shot('123-revenge.png');
console.log('ок: снеговик ловит снежок и кидает в ответ');
await go('d', 'x', 1, 9.5); await until('В мишень!'); await page.waitForTimeout(300); await shot('124-target.png');
await go('a', 'x', -1, 5); await go('s', 'z', 1, -9); await until('кто там кидается'); await page.waitForTimeout(300); await shot('125-window.png');
const b = await canvas.boundingBox(); await page.mouse.move(b.x + 200, b.y + 300); await page.mouse.down(); await page.mouse.move(b.x + 650, b.y + 300, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(500); await shot('126-facade.png');
console.log('ок: мишень падает, в окно ворчат');
for (const [name, date] of [['night', [2026, 11, 29, 2]], ['summer', [2026, 6, 1, 14]]]) { await page.clock.setFixedTime(new Date(...date)); await page.evaluate(() => dispatchEvent(new Event('focus'))); await page.waitForTimeout(500); await shot(`127-${name}.png`); }
await mugs.getByText('R: бросить мячик').waitFor();
// Ответ приносят и на улицу
await page.keyboard.press('Escape'); await page.locator('#t').waitFor(); await page.fill('#t', 'Codex: на улицу'); await page.click('#go');
await page.click('#enter'); await canvas.waitFor();
const taken = page.locator('#walk .talk', { hasText: 'взять ответ · Codex' }); await taken.waitFor({ timeout: 25000 }); await goOut(); await taken.waitFor({ timeout: 25000 }).catch(async (e) => { console.log('где:', await where()); throw e; }); // подошёл в кабинете, а человек ушёл: идёт следом
await shot('128-delivery.png');
await page.keyboard.press('Escape'); await page.locator('#t').waitFor();
console.log('ок: летом мячик, ответ приносят и на улицу');
assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
