// Кабинет в объёмном офисе: свой компьютер, кофе, подглядывание, доставка ответа. Агенты поддельные.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-study-'))), data = join(root, 'data'), work = join(root, 'сайт'), fake = (n) => resolve('test/fake', n);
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
await page.fill('#t', 'Claude: ДОЛГО'); await page.click('#go'); await page.locator('.card[data-agent=claude]').getByText('Стоп', { exact: true }).waitFor();
await page.click('#enter'); await canvas.waitFor(); await page.waitForTimeout(900);
assert.equal(await page.locator('#t').isVisible(), false); assert.equal(await talk.isVisible(), false);
await shot('100-walk.png');
/** Держим клавишу, пока координата не дойдёт до нужной: время зависит от нагрузки, а место нет. */
const go = async (key, axis, sign, value) => { await page.keyboard.down(key); try { await page.waitForFunction(([a, s, v]) => Math.sign(document.querySelector('#walk canvas').dataset[a] - v) === s, [axis, sign, value], { timeout: 15000 }); } finally { await page.keyboard.up(key); } };
const where = () => page.evaluate(() => { const c = document.querySelector('#walk canvas'), s = document.querySelector('#walk .said'); return `${c?.dataset.x} ${c?.dataset.z}, сказано: ${s?.hidden ? '' : s?.textContent}, кнопки: ${[...document.querySelectorAll('#walk button')].filter((b) => b.offsetParent).map((b) => b.textContent)}`; });
const panel = page.locator('#walk .panel'), mugs = page.locator('#walk .mugs');
// Кабинет: компьютер показывает, кто чем занят; кофе можно взять, выпить и поставить
await walkTo('a', 'сесть за компьютер'); await page.waitForTimeout(400); await shot('100-study.png');
await page.keyboard.press('e'); await talk.getByText('открыть задания и ответы').waitFor(); await page.waitForTimeout(900); await shot('100-pc.png');
await page.keyboard.press('Escape'); await talk.getByText('сесть за компьютер').waitFor(); assert.ok(await canvas.isVisible());
await page.keyboard.press('q'); await mugs.getByText('Q: поставить кофе').waitFor(); await page.waitForTimeout(700); await shot('100-mug.png');
await page.keyboard.press('f'); await said.getByText('Вкусно!').waitFor();
await page.keyboard.press('q'); await mugs.getByText('Q: взять кофе').waitFor(); assert.equal(await mugs.getByText('глоток').isVisible(), false);
await page.keyboard.press('e'); await talk.getByText('открыть задания и ответы').waitFor(); await page.keyboard.press('e'); await page.locator('#t').waitFor(); // со своего компьютера попадаем в обычный вид
await page.click('#enter'); await canvas.waitFor(); await walkTo('a', 'сесть за компьютер'); await page.keyboard.press('q');
await page.keyboard.press('Escape'); await page.locator('#t').waitFor(); await page.click('#enter'); await canvas.waitFor();
console.log('ок: кабинет, компьютер и кофе');

// Подглядываем из-за спины, потом возвращаемся к столу
await walkTo('w', 'подглядеть · Codex'); await page.waitForTimeout(400); await shot('101-behind.png');
await page.keyboard.press('e'); await said.getByText('Codex: Ой').waitFor(); await page.waitForTimeout(900); await shot('101-peek.png');
await page.keyboard.press('e'); await walkTo('ArrowLeft', 'подглядеть · Claude'); await page.keyboard.press('e'); await page.waitForTimeout(900); await shot('101-peek-work.png');
await page.keyboard.press('Escape'); assert.ok(await canvas.isVisible()); await page.keyboard.press('Escape'); await page.locator('#t').waitFor();
await page.click('#enter'); await canvas.waitFor();
// С кофе к агентам: поставить на стол, забрать, выпить до дна, долить
await walkTo('a', 'сесть за компьютер'); await page.keyboard.press('q'); await mugs.getByText('Q: поставить кофе').waitFor();
await go('d', 'x', 1, 1.8); await walkTo('w', 'дать задание · Codex');
await page.keyboard.press('q'); await said.getByText('Codex: Ого, кофе!').waitFor({ timeout: 8000 }).catch(async (e) => { console.log('где:', await where()); throw e; }); await page.waitForTimeout(300); await shot('101-gift.png');
await page.keyboard.press('q'); await mugs.getByText('Q: поставить кофе').waitFor();
for (let i = 0; i < 4; i++) { await page.keyboard.press('f'); await page.waitForTimeout(1400); }
await said.getByText('Кофе закончился').waitFor();
await walkTo('d', 'налить кофе'); await page.waitForTimeout(300); await shot('101-machine.png'); await page.keyboard.press('e'); await said.getByText('Свежий кофе готов!').waitFor();
await page.keyboard.press('Escape'); await page.locator('#t').waitFor();
// Пока человек в кабинете, агент приносит ответ туда
await page.fill('#t', 'Codex: в кабинет'); await page.click('#go'); await page.click('#enter'); await canvas.waitFor();
await page.locator('#walk .talk', { hasText: 'взять ответ · Codex' }).waitFor({ timeout: 25000 }); await page.waitForTimeout(700); await shot('101-delivery.png');
await page.keyboard.press('e'); await panel.getByText('в кабинет').first().waitFor(); await page.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' });
// Щелчок по полу за стеклом ведёт через дверь: в кабинете кнопки кота быть не может
const c = await canvas.boundingBox(); await page.waitForTimeout(6000); await page.mouse.click(c.x + c.width * 0.555, c.y + c.height * 0.445);
await talk.getByText('погладить кота').waitFor({ timeout: 15000 }); await shot('101-click.png');
await page.keyboard.press('Escape'); await page.locator('#t').waitFor(); await page.click('#enter'); await canvas.waitFor();
console.log('ок: экраны агентов видно из-за спины, кофе можно носить и доливать, ответ приносят в кабинет');

assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
