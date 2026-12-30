// Прогулка по объёмному офису: вход, ходьба, разговор, кот, выход. Агенты поддельные.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-walk-'))), data = join(root, 'data'), work = join(root, 'сайт'), fake = (n) => resolve('test/fake', n);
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
const full = await page.evaluate(() => { const r = document.querySelector('#walk').getBoundingClientRect(); return [document.documentElement.scrollWidth - innerWidth, Math.round(innerHeight - r.bottom)]; });
assert.ok(full[0] <= 0 && Math.abs(full[1]) <= 12, `комната занимает окно: ${full}`);
console.log('ок: вошли в офис, комната на всё окно');

const panel = page.locator('#walk .panel'), mugs = page.locator('#walk .mugs');
await walkTo('w', 'дать задание · Codex'); await page.waitForTimeout(400); await shot('101-desk.png');
await page.keyboard.press('e'); await panel.waitFor();
await page.keyboard.press('Enter'); await panel.getByText('Сначала напиши задание').waitFor();
await page.keyboard.type('привет wasd e'); await shot('101-panel.png'); await page.keyboard.press('Enter'); // буквы попадают в текст, а не водят человека
await panel.waitFor({ state: 'hidden' }); await said.getByText('Codex: Понял, беру!').waitFor();
await page.locator('#walk .talk', { hasText: 'взять ответ · Codex' }).waitFor({ timeout: 25000 }); await page.waitForTimeout(900); await shot('102-answer.png');
await page.keyboard.press('e'); await panel.locator('.answer').waitFor();
assert.match(await panel.locator('.answer').textContent(), /привет wasd e/); assert.match(await panel.locator('.foot').textContent(), /«сайт», только чтение/);
await shot('103-read.png');
// Продолжаем тот же разговор
assert.ok(await panel.locator('.keep input').isChecked()); await panel.locator('textarea').fill('а ещё?'); await page.keyboard.press('Enter');
await page.waitForFunction(() => [...document.querySelectorAll('#out li')].some((l) => l.textContent.includes('а ещё?') && l.textContent.includes('продолжение разговора')), null, { timeout: 25000 });
await page.locator('#walk .talk', { hasText: 'взять ответ · Codex' }).waitFor({ timeout: 25000 }); await page.keyboard.press('e'); await panel.waitFor(); await page.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' });
assert.ok(await canvas.isVisible()); // Esc сначала закрывает разговор, а не прогулку
await walkTo('ArrowLeft', 'что делает · Claude'); await page.keyboard.press('e'); await panel.getByText('ДОЛГО').waitFor(); await shot('104-busy.png');
await panel.getByRole('button', { name: 'Стоп' }).click(); await page.locator('.card[data-agent=claude]').getByText('Свободен').waitFor({ state: 'attached', timeout: 25000 });
await page.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' });
console.log('ок: задание у стола, агент приносит ответ, разговор продолжается, занятого можно остановить');

// Мышь: щелчок по полу ведёт, а протяжка только поворачивает камеру
const b = await canvas.boundingBox();
await page.mouse.click(b.x + b.width * 0.8, b.y + b.height * 0.93); await talk.waitFor({ state: 'hidden', timeout: 10000 });
await page.waitForTimeout(1500);
await page.mouse.move(b.x + 300, b.y + 300); await page.mouse.down(); await page.mouse.move(b.x + 620, b.y + 340, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(200); await shot('105-turn.png');
console.log('ок: щелчок ведёт по полу, протяжка крутит камеру');

// Снова войти: место и камера исходные. Кот справа.
await page.keyboard.press('Escape'); await page.locator('#t').waitFor(); assert.equal(await page.locator('#walk canvas').count(), 0);
await page.click('#enter'); await canvas.waitFor(); await walkTo('w', 'кота'); await talk.click(); await said.getByText('Мур').waitFor();
// Кот засыпает, а если погладить, просыпается
const cat = (state) => page.waitForFunction((v) => document.querySelector('#walk canvas').dataset.cat === v, state, { timeout: 10000 });
await cat('sit'); await page.evaluate(() => { document.documentElement.dataset.nap = 'on'; }); await cat('sleep'); await shot('140-nap.png');
await talk.click(); await said.getByText('Кот проснулся').waitFor(); await page.evaluate(() => { delete document.documentElement.dataset.nap; }); await cat('sit');
await page.keyboard.press('Space'); await page.waitForTimeout(250); await shot('108-cat.png');
// Все времена суток и лето без украшений
for (const [name, date] of [['evening', [2026, 11, 29, 20]], ['night', [2026, 11, 29, 2]], ['summer', [2026, 6, 1, 14]]]) {
  await page.clock.setFixedTime(new Date(...date)); await page.evaluate(() => dispatchEvent(new Event('focus'))); await page.waitForTimeout(300); await shot(`109-${name}.png`);
}
await page.getByRole('button', { name: 'Выйти (Esc)' }).click(); await page.locator('#stage').waitFor();
for (let i = 0; i < 5; i++) { await page.click('#enter'); await canvas.waitFor(); await page.keyboard.press('Escape'); await page.locator('#t').waitFor(); }
// Вопрос агента можно решить прямо в комнате
await page.fill('#t', 'Codex: ДОБАВЬ КОМАНДА=touch лишний.txt'); await page.check('#edit'); await page.click('#go');
await page.getByText('Создать git').click(); await page.getByText('Понятно').click(); await page.click('#go');
await page.locator('.card[data-agent=codex] .perm').waitFor({ timeout: 25000 });
await page.click('#enter'); await canvas.waitFor(); await walkTo('w', 'ответить на вопрос · Codex'); await page.waitForTimeout(300); await shot('106-alarm.png');
await page.keyboard.press('e'); await panel.locator('pre').getByText('touch').waitFor(); await shot('107-ask.png');
await panel.getByRole('button', { name: 'Разрешить' }).click(); await panel.locator('.perm').waitFor({ state: 'detached' });
await panel.getByText('Правки ждут твоего решения в обычном виде').waitFor({ timeout: 25000 });
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('#stage').waitFor();
assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
console.log('ок: кот мурчит, спит и просыпается, вход и выход повторяются, на вопрос можно ответить в комнате');
