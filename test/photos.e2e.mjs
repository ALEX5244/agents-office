// Проверка окна: ссылки, Enter, фото к заданию и картинки агентов. Агенты поддельные.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const data = mkdtempSync(join(tmpdir(), 'office-app-')), home = realpathSync(mkdtempSync(join(tmpdir(), 'office-home-')));
const work = join(realpathSync(mkdtempSync(join(tmpdir(), 'office-work-'))), 'сайт');
cpSync(resolve('test-project'), work, { recursive: true });
const fake = (name) => resolve('test/fake', name);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, theme: 'light', projectDir: work, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const start = async () => { const app = await launchOffice(data, { HOME: home }); return [app, await app.firstWindow()]; };
let [app, page] = await start();
const problems = []; const watch = () => { page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e))); }; watch();
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await page.locator(`[data-agent=${id}]`).getByText('Свободен').waitFor({ timeout: 25000 }); };
const shot = (name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const first = () => page.locator('#out li').first();
await free();

// Enter отправляет, Shift+Enter переносит строку
await page.fill('#t', ''); await page.locator('#t').pressSequentially('Claude: ССЫЛКА'); await page.keyboard.press('Shift+Enter'); await page.keyboard.type('строка');
assert.equal(await page.inputValue('#t'), 'Claude: ССЫЛКА\nстрока'); assert.equal(await page.locator('#out li').count(), 0);
await page.keyboard.press('Enter');
await first().locator('.answer a').first().waitFor({ timeout: 25000 }); assert.equal(await page.inputValue('#t'), '');
console.log('ок: Enter отправляет, Shift+Enter переносит строку');

await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (u) => { globalThis.opened.push(u); }; });
assert.deepEqual(await first().locator('.answer a').allInnerTexts(), ['https://example.com/a?b=1', 'shop.ru/x']);
await first().locator('.answer a').first().click();
await page.evaluate(() => window.office.openLink('file:///etc/passwd'));
assert.deepEqual(await app.evaluate(() => globalThis.opened), ['https://example.com/a?b=1']); assert.match(page.url(), /^file:.*index\.html$/);
console.log('ок: ссылки открываются в браузере, опасные адреса нет');
await free();

// Фото: файлом, вставкой, лишнее убирается
const photo = resolve('test/fake/photo.png'), heic = join(home, 'IMG.heic');
await page.setInputFiles('#photofile', [photo]); await page.locator('#photos .pic').waitFor();
await page.evaluate(async (b64) => { const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'x.png', { type: 'image/png' }), d = new DataTransfer(); d.items.add(file); document.getElementById('t').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, readFileSync(photo).toString('base64'));
await page.waitForFunction(() => document.querySelectorAll('#photos .pic').length === 2);
await page.locator('#photos .drop1').first().click(); assert.equal(await page.locator('#photos .pic').count(), 1);
writeFileSync(join(home, 'не-фото.png'), 'текст'); await page.setInputFiles('#photofile', [join(home, 'не-фото.png')]);
await page.locator('#hint').getByText('не получилось открыть как фото').waitFor(); assert.equal(await page.locator('#photos .pic').count(), 1);
const { execFileSync } = await import('node:child_process');
execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', photo, '--out', heic], { stdio: 'ignore' });
await page.setInputFiles('#photofile', [heic]); await page.waitForFunction(() => document.querySelectorAll('#photos .pic').length === 2);
await shot('70-photos.png');
await page.click('#modes button:nth-child(2)'); await page.fill('#t', 'что на фото? НАРИСУЙ'); await page.keyboard.press('Enter');
const col = (n) => first().locator('.cols section').nth(n);
await first().getByText('Продолжить разговор').nth(2).waitFor({ timeout: 25000 }); await free();
assert.equal(JSON.parse(await col(0).locator('.answer').innerText()).images, 2);
assert.equal(JSON.parse(await col(1).locator('.answer').innerText()).args.filter((a) => a.startsWith('--image=')).length, 2);
assert.equal(JSON.parse(await col(2).locator('.answer').innerText()).images, 2);
assert.equal(await page.isVisible('#photos'), false); assert.equal(await first().locator('.pics.small img').count(), 2);
console.log('ок: фото из файла, буфера и HEIC дошли до всех троих');

// Картинка агента видна сразу и открывается крупно
await col(1).locator('.pics img').waitFor(); assert.equal(await col(0).locator('.pics').count(), 0);
await page.waitForFunction(() => [...document.querySelectorAll('.pics img')].every((i) => i.naturalWidth > 0));
await col(1).locator('.pics button').click(); await page.locator('dialog.look img').waitFor(); await shot('71-picture.png');
const target = join(home, 'сохранено.png'); await app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }); }, target);
await page.getByRole('button', { name: 'Сохранить…' }).click(); for (let i = 0; i < 50 && !existsSync(target); i++) await page.waitForTimeout(20);
assert.deepEqual(readFileSync(target), readFileSync(join(home, '.codex/generated_images/cx-1/pic.png')));
await page.getByRole('button', { name: 'Закрыть' }).click(); await page.waitForFunction(() => !document.querySelector('dialog'));
console.log('ок: картинка агента показана и сохраняется');

// После перезапуска всё на месте, после удаления истории фото тоже удалены
await app.close(); [app, page] = await start(); watch(); await free();
await page.locator('#past summary').first().click();
await page.waitForFunction(() => { const all = [...document.querySelectorAll('#past .pics img')]; return all.length === 3 && all.every((i) => i.naturalWidth > 0); });
await page.click('#wipe'); await page.click('#wipeyes'); await page.waitForFunction(() => document.getElementById('history').hidden);
assert.deepEqual(readdirSync(join(data, 'photos')), []);
console.log('ок: фото переживают перезапуск и удаляются вместе с историей');
assert.deepEqual(problems, []);
await app.close();
