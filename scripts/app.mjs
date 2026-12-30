// Собирает «Офис агентов.app» в папку build. С ключом --install ещё и кладёт его в «Программы».
// Внутрь попадают только Electron, папка dist и короткий package.json: ни настроек, ни истории, ни программ агентов.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const ID = 'app.office-agents.desktop', NAME = pkg.productName, EXE = 'OfficeAgents';
const out = resolve('build', `${NAME}.app`), inside = (...path) => join(out, 'Contents', ...path);
const run = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const plist = (...commands) => run('/usr/libexec/PlistBuddy', ...commands.flatMap((c) => ['-c', c]), inside('Info.plist'));

rmSync(out, { recursive: true, force: true });
mkdirSync('build', { recursive: true });
run('cp', '-cR', 'node_modules/electron/dist/Electron.app', out);
rmSync(inside('Resources', 'default_app.asar'), { force: true });
rmSync(inside('Resources', 'electron.icns'), { force: true });
renameSync(inside('MacOS', 'Electron'), inside('MacOS', EXE));
cpSync('assets/icon.icns', inside('Resources', 'icon.icns'));
// Тексты лицензий того, что лежит внутри приложения.
mkdirSync(inside('Resources', 'Licenses'));
for (const [from, to] of [['LICENSE', 'Agents-Office.txt'], ['node_modules/electron/dist/LICENSE', 'Electron.txt'], ['node_modules/electron/dist/LICENSES.chromium.html', 'Chromium.html'], ['node_modules/@fontsource-variable/rubik/LICENSE', 'Rubik.txt'], ['node_modules/three/LICENSE', 'Three.js.txt']]) cpSync(from, inside('Resources', 'Licenses', to));
cpSync('dist', inside('Resources', 'app', 'dist'), { recursive: true });
writeFileSync(inside('Resources', 'app', 'package.json'), JSON.stringify({ name: pkg.name, productName: NAME, version: pkg.version, main: pkg.main }));
for (const [key, value] of Object.entries({
  CFBundleExecutable: EXE, CFBundleIdentifier: ID, CFBundleName: NAME, CFBundleDisplayName: NAME, CFBundleIconFile: 'icon.icns',
  CFBundleShortVersionString: pkg.version, CFBundleVersion: pkg.version, CFBundleDevelopmentRegion: 'ru', LSApplicationCategoryType: 'public.app-category.productivity',
})) {
  try { plist(`Set :${key} ${value}`); } catch { plist(`Add :${key} string ${value}`); }
}
// Приложению не нужны ни камера, ни микрофон, ни прочее из списка Electron.
for (const line of plist('Print').split('\n')) {
  const key = /^ {4}(NS\w+UsageDescription|ElectronAsarIntegrity|NSAppTransportSecurity) =/.exec(line)?.[1];
  if (key) plist(`Delete :${key}`);
}
// Подпись «для этого Mac»: без неё macOS на Apple Silicon не запускает программы. Настоящая подпись Apple включается переменной OFFICE_SIGN_ID, см. scripts/dmg.mjs.
run('xattr', '-cr', out); // никаких пометок с этого Mac
const signId = process.env.OFFICE_SIGN_ID;
if (signId) {
  // Подпись Developer ID: изнутри наружу, с защитой времени выполнения. Без неё Apple не примет приложение на проверку.
  const frameworks = inside('Frameworks');
  const nested = run('find', frameworks, '(', '-name', '*.dylib', '-o', '-name', 'chrome_crashpad_handler', '-o', '-name', 'ShipIt', '-o', '-name', '*.framework', '-o', '-name', '*.app', ')', '-not', '-type', 'l').trim().split('\n').sort((a, b) => b.length - a.length);
  nested.unshift(inside('Resources', 'app', 'dist', 'montage'));
  for (const item of [...nested, out]) run('codesign', '--force', '--sign', signId, '--timestamp', '--options', 'runtime', ...(item.endsWith('.app') ? ['--entitlements', 'assets/entitlements.plist'] : []), item);
} else run('codesign', '--force', '--deep', '--sign', '-', out);
run('codesign', '--verify', '--deep', '--strict', out);
console.log(`Собрано: ${out}`);

if (process.argv.includes('--install')) {
  const target = join('/Applications', `${NAME}.app`), fresh = `${target}.new`;
  if (existsSync(target)) {
    const id = run('/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleIdentifier', join(target, 'Contents/Info.plist')).trim();
    if (id !== ID) throw new Error(`В «Программах» уже есть другое приложение с таким именем (${id}). Не трогаю его.`);
    let busy = true;
    try { run('pgrep', '-f', join(target, 'Contents/MacOS')); } catch { busy = false; }
    if (busy) throw new Error('Приложение сейчас открыто. Закрой его и повтори.');
  }
  rmSync(fresh, { recursive: true, force: true });
  run('cp', '-cR', out, fresh);
  rmSync(target, { recursive: true, force: true });
  renameSync(fresh, target);
  console.log(`Установлено: ${target}`);
}
