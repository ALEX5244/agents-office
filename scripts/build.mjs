import { build } from 'esbuild';
import { copyFile, rm } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
const common = { bundle: true, legalComments: "none", minifySyntax: true, logLevel: 'warning' };
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts', 'src/main/preload.ts', 'src/main/check-server.ts'], outdir: 'dist', platform: 'node', format: 'cjs', external: ['electron'], target: 'node22' }),
  build({ ...common, entryPoints: ['src/renderer/app.ts', 'src/renderer/style.css'], outdir: 'dist', platform: 'browser', format: 'iife', target: 'chrome130', loader: { '.woff2': 'file' } }),
]);
await copyFile('src/renderer/index.html', 'dist/index.html');
