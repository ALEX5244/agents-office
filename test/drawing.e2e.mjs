// Проверка окна: Claude рисует кодом, приложение показывает картинку. Агенты поддельные.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const data = mkdtempSync(join(tmpdir(), 'office-app-')), home = realpathSync(mkdtempSync(join(tmpdir(), 'office-home-')));
const work = join(realpathSync(mkdtempSync(join(tmpdir(), 'office-work-'))), 'сайт');
cpSync(resolve('test-project'), work, { recursive: true });
const fake = (name) => resolve('test/fake', name);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, theme: 'light', projectDir: work, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const app = await launchOffice(data, { HOME: home }), page = await app.firstWindow(), problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e)));
const shot = (name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await page.locator(`[data-agent=${id}]`).getByText('Свободен').waitFor({ timeout: 25000 }); };
const square = join(home, 'квадрат.png'); execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', '512', '512', resolve('assets/icon.icns'), '--out', square], { stdio: 'ignore' });
await free();
const first = () => page.locator('#out li').first();
let count = 0;
const ask = async (text) => { await page.fill('#t', text); await page.keyboard.press('Enter'); count++; await page.waitForFunction((n) => document.querySelectorAll('#out li').length >= n && document.querySelector('#out li').textContent.includes('Продолжить разговор'), count, { timeout: 40000 }); await free(); };
/** Цвет точки готовой картинки в долях её размера. */
const dot = (n, x, y) => first().locator('.pics img').nth(n).evaluate(async (img, [x, y]) => { await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return { size: [c.width, c.height], color: [...g.getImageData(c.width * x | 0, c.height * y | 0, 1, 1).data] }; }, [x, y]);

// Простой рисунок и второй вариант; сеть и скрипты внутри рисунка не работают
let hits = 0; const spy = createServer((_q, a) => { hits++; a.end(); }); await new Promise((r) => spy.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${spy.address().port}/x.png`;
await page.click('#modes button:nth-child(1)');
await ask(`Claude: РИСУЙ=<svg viewBox="0 0 200 100"><rect width="200" height="100" fill="#ff0000"/><script>fetch("${url}")</script><image href="${url}" width="9" height="9"/></svg>||<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#0000ff"/></svg>`);
assert.equal(await first().locator('.pics img').count(), 2);
assert.deepEqual(await dot(0, 0.5, 0.5), { size: [1600, 800], color: [255, 0, 0, 255] }); assert.deepEqual((await dot(1, 0.5, 0.5)).color, [0, 0, 255, 255]);
assert.equal(await first().locator('.answer').innerText(), 'Вот рисунок.'); assert.equal(hits, 0); spy.close();
console.log('ок: рисунок виден картинкой, кода в ответе нет, в сеть рисунок не ходит');
const frame = await first().locator('.pics button').first().boundingBox(); assert.ok(Math.abs((frame.width - 4) / (frame.height - 4) - 2) < 0.05, `рамка ${frame.width}×${frame.height}`);
await shot('90-drawing.png');

// Поверх фото: фото снизу, рисунок сверху
await page.setInputFiles('#photofile', [square]); await page.locator('#photos .pic').waitFor();
await ask('Claude: РИСУЙ=<svg viewBox="0 0 1000 1000"><image href="фото 1" width="1000" height="1000"/><rect width="1000" height="200" fill="#00ff00"/></svg>');
const bare = await page.evaluate(async () => { const img = document.querySelector('#out li .pics.small img'); await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return [...g.getImageData(c.width / 2 | 0, c.height * 0.6 | 0, 1, 1).data]; });
const last = await first().locator('.pics img').count() - 1, below = await dot(last, 0.5, 0.6);
assert.deepEqual((await dot(last, 0.5, 0.1)).color, [0, 255, 0, 255]); assert.ok(bare[3] > 0 && bare.every((v, i) => Math.abs(v - below.color[i]) <= 3), `${bare} и ${below.color}`);
console.log('ок: дорисовка ложится поверх приложенного фото');
await shot('91-over-photo.png');

// Агент знает номер и размер фото
await page.setInputFiles('#photofile', [square]); await page.locator('#photos .pic').waitFor(); await ask('Claude: что тут');
assert.match(await first().innerText(), /фото 1: 1000×1000, приложено к этому заданию/);

// Ошибки: причина словами, приложение живо
await ask('Claude: РИСУЙ=<svg viewBox="0 0 10 10"><rect></svg>'); await first().getByText('Рисунок не получился: он записан с ошибкой').waitFor();
await ask('Claude: РИСУЙ=<svg viewBox="0 0 10 10"><image href="фото 7"/></svg>'); await first().getByText('указано фото 7, а такого нет').waitFor();
// Рисунок-бомба: приложение ждёт недолго и продолжает работать
const bomb = `<svg viewBox="0 0 10 10"><defs><rect id="a0" width="9" height="9" opacity=".5"/>${Array.from({ length: 9 }, (_, i) => `<g id="a${i + 1}" opacity=".9">${`<use href="#a${i}"/>`.repeat(10)}</g>`).join('')}</defs><use href="#a9"/></svg>`;
await ask(`Claude: РИСУЙ=${bomb}`); await first().getByText(/Рисунок не получился: он (слишком сложный|записан с ошибкой)/).waitFor();
await page.fill('#t', 'Gemini: КВОТА'); await page.keyboard.press('Enter'); await first().getByText(/Лимит Gemini исчерпан\. Обновится/).waitFor({ timeout: 25000 });
console.log('ок: о неудачном рисунке и лимите сказано по-русски');
await shot('92-errors.png');
assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
assert.equal(readdirSync(join(data, 'photos')).filter((n) => !n.includes('small')).length, 5);
assert.deepEqual(problems, []);
await app.close();
