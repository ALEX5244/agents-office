// Твой стол: кофе, пока агенты работают; лампа и поворот головы при вопросе; печать; стопка ответов. Два агента из трёх.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const cup = () => page.evaluate(() => { const r = document.querySelector('#boss .cup rect').getBoundingClientRect(), h = document.querySelector('#boss .head').getBoundingClientRect(); return Math.round((r.left - h.right) * 1000 / document.querySelector('#stage svg').clientWidth); });

await free(); await mood('rest');
const seats = await page.evaluate(() => [...document.querySelectorAll('#desks > g')].filter((g) => g.getBoundingClientRect().width).map((g) => [g.textContent, g.getAttribute('transform')]));
assert.deepEqual(seats, [['Claude', 'translate(330 232)'], ['Codex', 'translate(670 232)']]);
assert.ok(!/Gemini/.test(await page.inputValue('#t'))); // и в примере только те, кто в офисе
await page.getByText('Одно всем, сравнить').waitFor();
await shot('40-rest.png');
console.log('ок: двое стоят по центру, третьего нигде нет');

// Кнопка видна без прокрутки при любом размере окна
const size = async (width, height) => { await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]); await page.waitForFunction((w) => Math.abs(innerWidth - w) < 3, width, { timeout: 5000 }); await page.waitForTimeout(150); };
for (const [w, h] of [[1400, 800], [1180, 870], [1000, 700], [800, 600], [420, 500]]) {
  await size(w, h); await page.evaluate(() => scrollTo(0, 0));
  const seen = await page.evaluate(() => { const r = document.getElementById('go').getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { top: r.top, bottom: r.bottom, view: innerHeight, on: hit?.id, wide: document.documentElement.scrollWidth - innerWidth, field: document.getElementById('t').getBoundingClientRect().top }; });
  assert.ok(seen.top > 0 && seen.bottom <= seen.view && seen.on === 'go' && seen.wide <= 0, `${w}×${h}: ${JSON.stringify(seen)}`);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `50-${w}.png`) });
}
await size(1180, 800);
// Время суток берётся с часов Mac, закреплённая тема от них не зависит
const look = () => page.evaluate(() => { const c = getComputedStyle(document.documentElement); return [document.documentElement.dataset.phase, document.documentElement.dataset.theme, c.getPropertyValue('--sky'), c.getPropertyValue('--wall')].join(); });
const seenLooks = new Set();
for (const [hour, phase, theme] of [[8, 'morning', 'light'], [14, 'day', 'light'], [20, 'evening', 'dark'], [2, 'night', 'dark']]) {
  await page.clock.setFixedTime(new Date(2026, 11, 25, hour, 30)); await page.evaluate(() => dispatchEvent(new Event('focus')));
  const now = await look(); assert.ok(now.startsWith(`${phase},${theme}`), now); seenLooks.add(now); await page.evaluate(() => scrollTo(0, 0));
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `60-${phase}.png`) });
}
assert.equal(seenLooks.size, 4);
await page.selectOption('#theme', 'light'); assert.ok((await look()).startsWith('day,light')); // на часах всё ещё ночь
await page.waitForTimeout(200); assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'light');
await page.selectOption('#theme', 'dark'); assert.ok((await look()).startsWith('night,dark')); await page.waitForTimeout(200);
assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark'); assert.equal(JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8')).theme, 'dark');
await page.selectOption('#theme', 'time');
// Ёлка: только на праздники, и ничего не задевает
for (const [month, day, stands] of [[10, 30, false], [11, 1, true], [0, 14, true], [0, 15, false], [6, 1, false], [11, 31, true]]) {
  await page.clock.setFixedTime(new Date(2026, month, day, 12)); await page.evaluate(() => dispatchEvent(new Event('focus')));
  for (const s of ['#tree', '#snowman', '#garland', '.hat >> nth=0']) assert.equal(await page.locator(s).isVisible(), stands, `${s} ${day}.${month + 1}`);
}
const touching = await page.evaluate(() => { const t = document.getElementById('tree').getBoundingClientRect(); return [...document.querySelectorAll('#desks > g, #boss .boss')].filter((g) => { const r = g.getBoundingClientRect(); return r.width && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top; }).length; });
assert.equal(touching, 0);
await page.clock.setFixedTime(new Date());
console.log('ок: кнопка всегда на виду, офис живёт по часам, тему можно закрепить');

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
