// Проверка окна: видео к заданию, план монтажа, сборка и показ ролика. Агенты поддельные, ролик настоящий.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const data = mkdtempSync(join(tmpdir(), 'office-app-')), home = realpathSync(mkdtempSync(join(tmpdir(), 'office-home-')));
const work = join(realpathSync(mkdtempSync(join(tmpdir(), 'office-work-'))), 'сайт');
cpSync(resolve('test-project'), work, { recursive: true });
const fake = (name) => resolve('test/fake', name), film = join(home, 'Море.mp4'), song = join(home, 'Песня.m4a');
execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '/System/Library/Sounds/Submarine.aiff', song]);
execFileSync(resolve('dist/montage'), ['make'], { stdio: ['pipe', 'ignore', 'inherit'], input: JSON.stringify({ out: film, width: 1280, height: 720, crop: true, fade: false, titles: [{ text: 'Исходник', from: 0, to: 4, place: 'center' }], music: { path: song, volume: 1 }, clips: [{ path: fake('photo.png'), photo: true, from: 0, length: 4, speed: 1, mute: true }] }) });
const original = readFileSync(film);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ setupDone: true, theme: 'light', projectDir: work, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const start = async () => { const app = await launchOffice(data, { HOME: home }); return [app, await app.firstWindow()]; };
let [app, page] = await start();
const problems = []; const watch = () => { page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e))); }; watch();
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await page.locator(`[data-agent=${id}]`).getByText('Свободен').waitFor({ timeout: 25000 }); };
const shot = (name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const first = () => page.locator('#out li').first(), box = () => first().locator('.montage');
await free();

writeFileSync(join(home, 'битое.mp4'), 'x');
await page.setInputFiles('#photofile', [join(home, 'битое.mp4')]); await page.locator('#hint').getByText('не может открыть').waitFor();
await page.setInputFiles('#photofile', [film, song, fake('photo.png')]);
await page.waitForFunction(() => document.querySelectorAll('#photos .clip').length === 2 && document.querySelectorAll('#photos .pic').length === 1);
assert.match(await page.locator('#photos .clip').first().innerText(), /Видео: Море\.mp4, 0:04/); await page.waitForTimeout(150);
assert.ok(await page.evaluate(() => document.getElementById('photos').getBoundingClientRect().bottom <= document.querySelector('.send').getBoundingClientRect().top + 1), 'приложенное закрыто полосой с кнопкой');
if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, '80-attached.png') });
console.log('ок: видео, музыка и фото приложены, битый файл объяснён');

const plan = { format: 'vertical', fit: 'blur', fade: true, clips: [{ file: 'видео 1', from: 1, to: 3 }, { file: 'фото 1', seconds: 1 }], titles: [{ text: 'Зимний город', from: 0, to: 2, place: 'bottom' }], music: { file: 'музыка 1', volume: 0.4 } };
await page.fill('#t', `Claude: смонтируй ПЛАН=${JSON.stringify(plan)}`); await page.keyboard.press('Enter');
await box().waitFor({ timeout: 25000 });
assert.equal(await first().locator('.answer').innerText(), 'Сделаю так.');
assert.match(await box().innerText(), /вертикальный ролик 1080×1920, 0:03[\s\S]*«Море\.mp4»: с 0:01 до 0:03[\s\S]*Зимний город[\s\S]*Песня\.m4a/); assert.ok(await box().locator('.plan p').last().evaluate((p) => p.clientWidth > 500), 'строки плана сжаты'); await shot('81-plan.png');
assert.equal(readdirSync(join(data, 'media')).filter((n) => n.endsWith('.mp4')).length, 1); // без нажатия ничего не собрано
await box().getByRole('button', { name: 'Смонтировать' }).click();
await box().getByText('Ролик готов').waitFor({ timeout: 40000 });
await page.waitForFunction(() => { const v = document.querySelector('.montage video'); return v?.readyState >= 1 && v.videoWidth === 1080 && v.videoHeight === 1920 && Math.round(v.duration) === 3; });
await page.evaluate(() => new Promise((done) => { const v = document.querySelector('.montage video'); v.onseeked = done; v.currentTime = 1; })); await page.waitForTimeout(300); await shot('82-video.png');
assert.deepEqual(readFileSync(film), original);
console.log('ок: ролик собран по плану и играет в окне, исходник цел');

const target = join(home, 'сохранено.mp4'); await app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }); }, target);
await box().getByRole('button', { name: 'Сохранить ролик…' }).click(); for (let i = 0; i < 100 && !existsSync(target); i++) await page.waitForTimeout(20);
assert.equal(readFileSync(target).toString('latin1', 4, 8), 'ftyp');
await free();

// Продолжение разговора: файлы прикладывать заново не нужно
await first().getByRole('button', { name: 'Продолжить разговор' }).click();
await page.fill('#t', `сделай длиннее ПЛАН=${JSON.stringify({ format: 'horizontal', clips: Array(60).fill({ file: 'фото 1', seconds: 10 }) })}`); await page.keyboard.press('Enter');
await page.waitForFunction(() => document.querySelectorAll('#out .montage').length === 2, null, { timeout: 25000 });
await box().getByRole('button', { name: 'Смонтировать' }).click(); await box().getByText(/Собираю ролик: [1-9]/).waitFor({ timeout: 20000 });
await box().getByRole('button', { name: 'Отменить монтаж' }).click(); await box().getByText('Монтаж отменён').waitFor({ timeout: 8000 });
await free(); await first().getByRole('button', { name: 'Продолжить разговор' }).click();
await page.fill('#t', 'ещё раз ПЛАН={"clips":[{"file":"видео 7"}]}'); await page.keyboard.press('Enter');
await first().getByText('План монтажа не подошёл: нет файла «видео 7»').waitFor({ timeout: 25000 }); assert.equal(await box().count(), 0);
console.log('ок: разговор продолжается с теми же файлами, отмена работает, плохой план объяснён');
await free();

// Обычное задание о монтаже ничего не знает
await page.fill('#t', 'Claude: посмотри сайт'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('#out > li').length === 4, null, { timeout: 25000 });
assert.doesNotMatch(await first().locator('.answer').innerText(), /МОНТАЖ/); await free();

await app.close(); [app, page] = await start(); watch(); await free();
for (const s of await page.locator('#past > li > details > summary').all()) await s.click();
await page.waitForFunction(() => document.querySelector('#past .montage video')?.videoWidth === 1080);
await page.click('#wipe'); await page.click('#wipeyes'); await page.waitForFunction(() => document.getElementById('history').hidden);
assert.deepEqual(readdirSync(join(data, 'media')), []);
console.log('ок: ролик переживает перезапуск и удаляется вместе с историей');
assert.deepEqual(problems, []);
await app.close();
