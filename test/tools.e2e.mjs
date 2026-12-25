// Экран «Инструменты» в окне: согласие, добавление двум агентам, вопрос о вызове, удаление. Программы поддельные, домашняя папка отдельная.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchOffice } from './launch.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-mcp-'))), home = join(root, 'дом'), data = join(root, 'data'), work = join(home, 'сайт');
for (const d of [data, home, join(home, '.codex')]) mkdirSync(d);
cpSync(resolve('test-project'), work, { recursive: true });
const FILES = { claude: join(home, '.claude.json'), codex: join(home, '.codex/config.toml') };
for (const f of Object.values(FILES)) writeFileSync(f, JSON.stringify({ моё: 1, mcpServers: { прежний: { type: 'stdio', command: '/bin/прежний', args: ['секрет-в-аргументе'] } } }));
const before = Object.values(FILES).map((f) => readFileSync(f, 'utf8'));
const fake = (name) => resolve('test/fake', name);
writeFileSync(join(data, 'settings.json'), JSON.stringify({ projectDir: work, programs: { claude: fake('claude'), codex: fake('codex'), gemini: fake('agy') } }));
const start = async () => { const app = await launchOffice(data, { HOME: home, CHECK_KEY: 'чужой-ключ' }); const page = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].isFocused = () => true; }); return [app, page]; };
let [app, page] = await start();
const problems = [];
const watch = () => { page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(String(e))); };
watch();
const shot = (name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, name), fullPage: true });
const say = (text) => page.locator('#toolsay').getByText(text).waitFor({ timeout: 25000 });
const card = (id) => page.locator(`[data-agent=${id}].card, article[data-agent=${id}]`).first();
const free = async () => { for (const id of ['claude', 'codex', 'gemini']) await card(id).getByText('Свободен').waitFor({ timeout: 25000 }); };
await free();

await page.click('#toolsopen');
await page.locator('#toolothers').getByText('прежний (программа прежний)').first().waitFor();
assert.ok(!(await page.innerText('body')).includes('секрет-в-аргументе'));
assert.equal(await page.isVisible('#scene'), false);
await page.click('#toolcheck'); await say('Проверочный инструмент лежит внутри');
assert.match(await page.inputValue('#toolline'), /check-server\.js/);
await page.click('#toolnext'); await say('Выбери хотя бы одного агента');
for (const id of ['claude', 'codex']) await page.locator(`#toolwho input[value=${id}]`).check();
await page.fill('.kname', 'PATH'); await page.fill('.kvalue', 'мимо'); await page.click('#toolnext'); await say('Имя ключа «PATH» не подходит');
await page.fill('.kname', 'CHECK_KEY'); await page.fill('.kvalue', 'my-secret-value');
await shot('30-tools-form.png');
await page.click('#toolnext'); await page.getByText('Она может читать и менять любые твои файлы').waitFor();
await shot('31-tools-consent.png');
assert.deepEqual(Object.values(FILES).map((f) => readFileSync(f, 'utf8')), before); // до согласия ничего не меняется
await page.getByRole('button', { name: 'Назад' }).click(); await page.click('#toolnext');
await page.getByRole('button', { name: 'Согласен, добавить' }).click(); await say('включён: Claude, Codex');
let tool = page.locator('[data-tool=office_check]');
await tool.getByRole('button', { name: 'Claude: включён' }).waitFor(); await tool.getByRole('button', { name: 'Gemini: выключен' }).waitFor();
for (const f of Object.values(FILES)) { const t = readFileSync(f, 'utf8'); assert.ok(t.includes('office_check') && t.includes('прежний') && !t.includes('my-secret-value')); }
assert.ok(!readFileSync(join(data, 'tool-keys.json'), 'utf8').includes('my-secret-value'));
await shot('32-tools-list.png');
await page.click('#toolsdone'); await page.locator('#scene').waitFor();
console.log('ок: план и согласие, запись двум агентам, чужое и ключ не раскрыты');

const send = async (text) => { const n = await page.locator('#out > li').count(); await page.fill('#t', text); await page.click('#go'); return async () => { await page.waitForFunction((k) => document.querySelectorAll('#out > li').length > k, n, { timeout: 25000 }); const a = await page.locator('#out .answer').first().innerText(); await free(); return a; }; };
for (const [name, id] of [['Claude', 'claude'], ['Codex', 'codex']]) {
  const done = await send(`${name}: ИНСТРУМЕНТ=office_check/code_word`);
  const perm = card(id).locator('.perm'); await perm.getByText('Можно вызвать этот инструмент?').waitFor({ timeout: 25000 });
  assert.match(await perm.locator('pre').innerText(), /^office_check: code_word/);
  if (id === 'claude') await shot('33-tool-ask.png');
  await perm.getByRole('button', { name: 'Разрешить' }).click();
  assert.match(await done(), /лиловый кашалот 27\. Ключ: получен/);
}
const refused = await send('Codex: ИНСТРУМЕНТ=office_check/code_word');
await card('codex').locator('.perm').getByRole('button', { name: 'Нет', exact: true }).click({ timeout: 25000 });
assert.match(await refused(), /отказ/);
console.log('ок: оба агента вызвали инструмент только после «Разрешить»');

await app.close(); [app, page] = await start(); watch(); await free();
tool = page.locator('[data-tool=office_check]');
await page.click('#toolsopen');
await tool.getByRole('button', { name: 'Codex: включён' }).click(); await say('инструмент office_check выключен');
assert.equal(readFileSync(FILES.codex, 'utf8'), before[1]);
await tool.getByRole('button', { name: 'Codex: выключен' }).click(); await say('инструмент office_check включён');
await tool.getByRole('button', { name: 'Удалить' }).click(); await tool.getByRole('button', { name: 'Точно удалить' }).click(); await say('Инструмент office_check удалён');
assert.deepEqual(Object.values(FILES).map((f) => readFileSync(f, 'utf8')), before);
assert.equal(readFileSync(join(data, 'tool-keys.json'), 'utf8'), '{}'); assert.ok(existsSync(join(data, 'backups')));
await page.click('#toolsdone');
assert.match(await (await send('Claude: обычное задание'))(), /обычное задание/);
assert.deepEqual(problems, []);
await app.close(); rmSync(root, { recursive: true, force: true });
console.log('ок: выключить, включить, удалить; прежние настройки совпали дословно');
