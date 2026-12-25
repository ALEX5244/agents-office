// Делает assets/icon.icns из assets/icon.svg. Нужен, только если рисунок изменился.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
const dir = mkdtempSync(join(tmpdir(), 'office-icon-')), set = join(dir, 'icon.iconset');
mkdirSync(set);
writeFileSync(join(dir, 'main.js'), "const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({show:false}).loadURL('data:text/html,<p>'))");
writeFileSync(join(dir, 'package.json'), '{"name":"icon","main":"main.js"}');
const app = await _electron.launch({ args: [dir, `--user-data-dir=${join(dir, 'data')}`] });
const page = await app.firstWindow();
const svg = readFileSync('assets/icon.svg', 'utf8');
for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
  const url = await page.evaluate(async ([text, px]) => {
    const image = new Image(); image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = px;
    const c = canvas.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(image, 0, 0, px, px);
    return canvas.toDataURL('image/png');
  }, [svg, size * scale]);
  writeFileSync(join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), Buffer.from(url.split(',')[1], 'base64'));
}
await app.close();
execFileSync('iconutil', ['-c', 'icns', set, '-o', 'assets/icon.icns']);
rmSync(dir, { recursive: true, force: true });
