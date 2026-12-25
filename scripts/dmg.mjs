// Делает установщик .dmg из уже собранного build/Офис агентов.app.
// Настоящая подпись Apple включается, только если заданы обе переменные:
//   OFFICE_SIGN_ID="Developer ID Application: …"  OFFICE_NOTARY_PROFILE="имя профиля notarytool"
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';

const run = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6 });
const { productName: NAME, version } = JSON.parse(readFileSync('package.json', 'utf8'));
const app = resolve('build', `${NAME}.app`);
const profile = process.env.OFFICE_NOTARY_PROFILE, sign = process.env.OFFICE_SIGN_ID;
if (!!profile !== !!sign) throw new Error('Для подписи Apple нужны обе переменные: OFFICE_SIGN_ID и OFFICE_NOTARY_PROFILE.');
const arch = run('/usr/bin/lipo', '-archs', join(app, 'Contents/MacOS/OfficeAgents')).trim() === 'x86_64' ? 'Intel' : 'Apple-Silicon';
const dmg = resolve('build', `Офис-агентов-${version}-${arch}.dmg`);
const notarize = (file) => { console.log(run('xcrun', 'notarytool', 'submit', file, '--keychain-profile', profile, '--wait')); };

if (sign) {
  const zip = resolve('build', 'notary.zip');
  run('ditto', '-c', '-k', '--keepParent', app, zip); notarize(zip); rmSync(zip);
  run('xcrun', 'stapler', 'staple', app);
}

const stage = mkdtempSync(join(tmpdir(), 'office-dmg-'));
run('ditto', app, join(stage, `${NAME}.app`));
symlinkSync('/Applications', join(stage, 'Программы'));
cpSync('assets/Как открыть.txt', join(stage, 'Как открыть.txt'));
rmSync(dmg, { force: true });
run('hdiutil', 'create', '-volname', NAME, '-srcfolder', stage, '-fs', 'APFS', '-format', 'ULFO', '-ov', dmg);
rmSync(stage, { recursive: true, force: true });
if (sign) { run('codesign', '--sign', sign, '--timestamp', dmg); notarize(dmg); run('xcrun', 'stapler', 'staple', dmg); }

// Проверяем не папку сборки, а готовый файл: именно его получит друг.
const mount = mkdtempSync(join(tmpdir(), 'office-mount-'));
run('hdiutil', 'attach', dmg, '-readonly', '-nobrowse', '-mountpoint', mount);
try {
  const inside = join(mount, `${NAME}.app`, 'Contents'), found = [];
  run('codesign', '--verify', '--deep', '--strict', join(mount, `${NAME}.app`));
  const top = readdirSync(mount).filter((n) => !n.startsWith('.')).map((n) => n.normalize('NFC')).sort();
  const want = ['Как открыть.txt', `${NAME}.app`, 'Программы'].map((n) => n.normalize('NFC')).sort();
  if (top.join() !== want.join()) found.push(`лишнее в образе: ${top.join(', ')}`);
  const ours = readdirSync(join(inside, 'Resources/app'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  for (const name of ours) if (!/^(package\.json|index\.html|montage|(main|preload|app|check-server)\.js|(app|style)\.css|rubik-.*\.woff2)$/.test(name)) found.push(`неожиданный файл: ${name}`);
  let mail = ''; try { mail = run('git', 'config', 'user.email').trim(); } catch { /* почта не задана */ }
  // Имя пользователя, домашняя папка, почта, ключи: по всем файлам, включая двоичные.
  const secrets = [userInfo().username, homedir(), mail].filter((s) => s.length > 3);
  const grep = (...args) => { try { return run('/usr/bin/grep', '-rlaE', ...args, mount); } catch (e) { if (e.status === 1) return ''; throw e; } };
  for (const s of secrets) { const hit = grep('-i', '-e', s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replaceAll('\\/', '/')); if (hit) found.push(`личные данные в: ${hit.trim()}`); }
  const app_ = join(inside, 'Resources/app');
  for (const [what, re] of [['ключ', 'sk-(ant|proj)-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|BEGIN [A-Z ]*PRIVATE KEY'], ['учебный проект', 'test-project|test-edits'], ['временный путь', '/private/tmp|scratch-workspaces']]) {
    let hit = ''; try { hit = run('/usr/bin/grep', '-rlaE', '-e', re, app_); } catch (e) { if (e.status !== 1) throw e; }
    if (hit) found.push(`${what}: ${hit.trim()}`);
  }
  if (found.length) { rmSync(dmg); throw new Error(`Установщик удалён, в нём есть лишнее:\n${found.join('\n')}`); }
} finally { run('hdiutil', 'detach', mount, '-force'); }
console.log(`Готово: ${dmg}\nЛичных данных, ключей, истории и учебных проектов внутри нет.${sign ? ' Подписан и нотаризован.' : ' Подписи Apple нет: другу нужна инструкция из образа.'}`);
if (!existsSync(dmg)) process.exit(1);
