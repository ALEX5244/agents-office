import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
const common = { bundle: true, legalComments: "none", minifySyntax: true, logLevel: 'warning' };
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts', 'src/main/preload.ts', 'src/main/check-server.ts'], outdir: 'dist', platform: 'node', format: 'cjs', external: ['electron'], target: 'node22' }),
  build({ ...common, entryPoints: ['src/renderer/app.ts', 'src/renderer/style.css'], outdir: 'dist', platform: 'browser', format: 'iife', target: 'chrome130', loader: { '.woff2': 'file', '.bin': 'binary' } }),
]);
await copyFile('src/renderer/index.html', 'dist/index.html');
// Монтажная программа на Swift. Пересобираем, только если изменился её текст.
const tool = 'node_modules/.cache/montage', source = 'src/montage/main.swift';
if (!existsSync(tool) || statSync(tool).mtimeMs < statSync(source).mtimeMs) {
  mkdirSync('node_modules/.cache', { recursive: true });
  try { execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-suppress-warnings', '-swift-version', '5', '-target', `${process.arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos13.0`, source, '-o', tool], { stdio: ['ignore', 'inherit', 'inherit'] }); }
  catch { throw new Error('Монтажная программа не собралась. Нужны инструменты Apple: xcode-select --install'); }
}
await copyFile(tool, 'dist/montage');
