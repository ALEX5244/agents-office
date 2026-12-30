// Свободное время агентов в объёмном офисе: занятия и возвращение к работе. Агенты поддельные.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-life-'))), data = join(root, 'data'), work = join(root, 'сайт'), fake = (n) => resolve('test/fake', n);
cpSync(resolve('test-project'), work, { recursive: true }); mkdirSync(data);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, projectDir: work, me: { name: 'Аня', hair: 'bun', shirt: 'green' }, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const app = await launchOffice(data), page = await app.firstWindow(), problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e)));
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name) }); };
const talk = page.locator('#walk .talk'), said = page.locator('#walk .said'), canvas = page.locator('#walk canvas');
/** Держим клавишу, пока не появится нужная кнопка. */
const walkTo = async (key, text) => { await page.keyboard.down(key); try { await page.waitForFunction((t) => { const b = document.querySelector('#walk .talk'); return !b.hidden && b.textContent.includes(t); }, text, { timeout: 15000 }); } finally { await page.keyboard.up(key); } };

await page.evaluate(() => { document.documentElement.dataset.rest = 'coffee'; });
for (const id of ['claude', 'codex', 'gemini']) await page.locator(`.card[data-agent=${id}]`).getByText('Свободен').waitFor({ timeout: 25000 });
await page.click('#enter'); await canvas.waitFor(); await page.waitForTimeout(900);
assert.equal(await page.locator('#t').isVisible(), false); assert.equal(await talk.isVisible(), false);
const mugs = page.locator('#walk .mugs');
/** Держим клавишу, пока координата не дойдёт до нужной: время зависит от нагрузки, а место нет. */
const go = async (key, axis, sign, value) => { await page.keyboard.down(key); try { await page.waitForFunction(([a, s, v]) => Math.sign(document.querySelector('#walk canvas').dataset[a] - v) === s, [axis, sign, value], { timeout: 15000 }); } finally { await page.keyboard.up(key); } };
const where = () => page.evaluate(() => { const c = document.querySelector('#walk canvas'), s = document.querySelector('#walk .said'); return `${c?.dataset.x} ${c?.dataset.z}, сказано: ${s?.hidden ? '' : s?.textContent}, кнопки: ${[...document.querySelectorAll('#walk button')].filter((b) => b.offsetParent).map((b) => b.textContent)}`; });
const wish = (id) => page.evaluate((id) => { document.documentElement.dataset.rest = id; }, id);
/** Ждём, пока кто-нибудь дойдёт до занятия, и возвращаем его имя. */
const doing = async (id) => (await page.waitForFunction((id) => document.querySelector('#walk canvas').dataset.team.split(',').find((a) => a.includes(`:stroll:${id}:0`)), id, { timeout: 60000 })).jsonValue().then((v) => v.split(':')[0]);
const again = async (id) => { await page.keyboard.press('Escape'); await page.locator('#t').waitFor(); await wish(id); await page.click('#enter'); await canvas.waitFor(); };
await go('w', 'z', -1, 4.5);
for (const id of ['coffee', 'cat', 'window', 'tree', 'dance']) { if (id !== 'coffee') { await again(id); await go('w', 'z', -1, 4.5); } await doing(id); await page.waitForTimeout(2200); await shot(`130-${id}.png`); }
console.log('ок: агенты пьют кофе, гладят кота, смотрят в окно, наряжают ёлку и танцуют');
assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
