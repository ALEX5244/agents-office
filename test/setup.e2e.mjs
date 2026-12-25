// Мастер первого запуска у нового человека: пустая домашняя папка, программ нет. Установщики поддельные, вход не открывается.
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-new-'))), home = join(root, 'дом'), data = join(root, 'data'), fakes = join(root, 'установщики'), work = join(home, 'сайт');
for (const d of [home, data, fakes]) mkdirSync(d);
cpSync(resolve('test-project'), work, { recursive: true });
const put = (name) => `mkdir -p "$HOME/.local/bin"; printf '#!/bin/sh\\nexec node "%s" "$@"\\n' '${resolve('test/fake', name)}' > "$HOME/.local/bin/${name}"; chmod +x "$HOME/.local/bin/${name}"; echo "установщик: ${name} готов"\n`;
writeFileSync(join(fakes, 'claude.sh'), put('claude'));
writeFileSync(join(fakes, 'codex.sh'), 'echo "место на диске кончилось" >&2; exit 1\n');
writeFileSync(join(fakes, 'gemini.sh'), `echo "качаю долго"; sleep 60\n${put('agy')}`);
writeFileSync(join(home, 'нет-входа'), '');
const packaged = !!process.env.APP;
const start = () => launchOffice(data, { HOME: home, OFFICE_TEST_INSTALL: fakes, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ANTHROPIC_API_KEY: 'чужой-ключ-из-окружения' });
let app = await start(), page = await app.firstWindow();
const problems = [];
const watch = () => { page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e))); };
watch();
const shot = (name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const row = (id) => page.locator(`[data-member=${id}]`);
const state = (id, text) => row(id).locator('.state').getByText(text, { exact: true }).waitFor({ timeout: 25000 });
const press = (id, name) => row(id).getByRole('button', { name, exact: true }).click();

await page.getByText('Собери команду').waitFor();
assert.equal(await page.isVisible('#scene'), false);
for (const id of ['claude', 'codex', 'gemini']) await state(id, 'не установлен');
await shot('20-setup-empty.png');
await press('claude', 'Установить');
await row('claude').getByText('curl -fsSL https://claude.ai/install.sh | bash').waitFor();
await shot('21-consent.png');
assert.ok(!existsSync(join(home, '.local'))); // до согласия ничего не происходит
await press('claude', 'Отмена'); await row('claude').getByRole('button', { name: 'Установить', exact: true }).waitFor();
assert.ok(!existsSync(join(home, '.local')));
if (packaged) {
  // Готовое приложение подмену установщиков не признаёт, поэтому программы «ставим» сами.
  const { execFileSync } = await import('node:child_process');
  execFileSync('/bin/bash', [join(fakes, 'claude.sh')], { env: { ...process.env, HOME: home } });
  await page.evaluate(() => document.querySelector('[data-agent=claude] details button').click());
} else {
  await press('claude', 'Установить'); await press('claude', 'Согласен, установить');
}
await state('claude', 'нужно войти');
await shot('22-login.png');
rmSync(join(home, 'нет-входа')); await press('claude', 'Проверить снова'); await state('claude', 'готов');
await press('claude', 'Проверить'); await row('claude').getByText(/^Ответил: «/).waitFor({ timeout: 20000 });
if (!packaged) {
  await press('codex', 'Установить'); await press('codex', 'Согласен, установить');
  await row('codex').getByText('Установка не закончилась (код 1)').waitFor(); await state('codex', 'не установлен');
  await press('gemini', 'Установить'); await press('gemini', 'Согласен, установить');
  await row('gemini').getByText('качаю долго').waitFor(); await press('gemini', 'Отменить');
  await row('gemini').getByText('Установка отменена.').waitFor({ timeout: 20000 }); assert.ok(!existsSync(join(home, '.local/bin/agy')));
}
await press('codex', 'Пропустить'); await state('codex', 'пропущен');
console.log('ок: установка только после согласия, ошибка, отмена, вход, проверка, пропуск');

// Запасной ключ: получает только свой агент
await row('claude').getByText('Запасной способ: API-ключ').click();
await row('claude').locator('input').fill('sk-test-0123456789abcdef'); await press('claude', 'Сохранить ключ');
await row('claude').getByText('Ключ сохранён. Теперь').waitFor({ timeout: 20000 });
assert.ok(!readFileSync(join(data, 'keys.json'), 'utf8').includes('0123456789abcdef'));
await shot('23-key.png');
await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, work);
await page.click('#setuppick'); await page.getByText('Выбрана папка «сайт».').waitFor();
await page.getByText('Готовы: 1 из 3').waitFor(); await page.click('#setupdone');
await page.locator('#scene').waitFor();
const ask = async (text) => { const before = await page.locator('#out > li').count(); await page.fill('#t', text); await page.click('#go'); await page.waitForFunction((n) => document.querySelectorAll('#out > li').length > n, before, { timeout: 25000 }); await page.locator('[data-agent=claude]').getByText('Свободен').waitFor({ timeout: 25000 }); return page.locator('#out .answer').first().innerText(); };
assert.ok(JSON.parse(await ask('Claude: с ключом')).env.includes('ANTHROPIC_API_KEY'));
await page.click('#teamopen'); await row('claude').getByText('API-ключ сохранён').click(); await press('claude', 'Удалить ключ'); await row('claude').getByText('Ключ удалён.').waitFor({ timeout: 20000 });
await page.click('#setupdone');
assert.ok(!JSON.parse(await ask('Claude: без ключа')).env.includes('ANTHROPIC_API_KEY')); // ключ из окружения не просочился
// В офисе только Claude: ни чужих столов, ни карточек, ни упоминаний, и выбирать режим не из чего
await page.fill('#t', 'всем');
const names = () => page.evaluate(() => ({ desks: [...document.querySelectorAll('#desks > g')].filter((g) => g.getBoundingClientRect().width).map((g) => g.textContent), cards: [...document.querySelectorAll('.card')].filter((c) => c.offsetWidth).map((c) => c.dataset.agent), screen: document.querySelector('#boss .screen').textContent }));
assert.deepEqual(await names(), { desks: ['Claude'], cards: ['claude'], screen: 'Claude' });
assert.ok(!/Codex|Gemini/.test(await page.innerText('main form'))); assert.equal(await page.isVisible('#modes'), false);
await shot('24-one-agent.png');
await page.click('#toolsopen'); await page.locator('#toolothers').getByText('Claude').waitFor(); assert.ok(!/Codex|Gemini/.test(await page.innerText('#tools'))); await page.click('#toolsdone');
// Имя и внешность
await page.click('#teamopen'); await page.fill('#mename', '  <b>Капитан</b> Немо'); await page.fill('#mename', 'Капитан Немо'); await page.selectOption('#mehair', 'curly'); await page.getByRole('button', { name: 'Рыжий' }).click(); await page.getByRole('button', { name: 'Зелёная' }).click();
await shot('25-me.png'); await page.click('#setupdone');
assert.equal(await page.textContent('#boss .plate'), 'Капитан Немо');
await app.close();
app = await start(); page = await app.firstWindow(); watch();
await page.getByText('Папка: сайт').waitFor(); assert.equal(await page.isVisible('#setup'), false);
await page.locator('[data-agent=claude]').getByText('Свободен').waitFor({ timeout: 20000 });
assert.deepEqual(await names(), { desks: ['Claude'], cards: ['claude'], screen: 'Claude' });
assert.equal(await page.textContent('#boss .plate'), 'Капитан Немо'); assert.equal(await page.getAttribute('#boss .shirt', 'fill'), '#23854f');
await page.click('#teamopen'); await press('codex', 'Вернуть'); await state('codex', 'не установлен');
await press('claude', 'Пропустить'); await state('claude', 'пропущен'); await page.click('#setupdone');
await page.getByText('В офисе пока никого').waitFor(); assert.deepEqual((await names()).desks, []); await shot('26-nobody.png');
assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
console.log('ок: ключ виден только своему агенту, мастер второй раз сам не открывается');
