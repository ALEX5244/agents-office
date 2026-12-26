// Общие действия поддельных агентов.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
exports.edit = (text, name) => {
  const title = /ЗАГОЛОВОК=(\S+)/.exec(text)?.[1];
  if (title) fs.writeFileSync('index.html', fs.readFileSync('index.html', 'utf8').replace(/<h1>.*<\/h1>/, `<h1>${title}-${name}</h1>`));
  if (text.includes('ДОБАВЬ')) fs.appendFileSync('цепочка.txt', `${name}\n`);
};
exports.picture = (text, dir) => {
  if (!text.includes('НАРИСУЙ') || !process.env.HOME.includes('office')) return;
  const to = path.join(process.env.HOME, dir); fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(path.join(to, 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
};
/** Ответ с планом монтажа: ПЛАН={…} в задании. */
exports.plan = (text) => { const m = /ПЛАН=(\{.*\})/.exec(text); return m && `Сделаю так.\n<<<МОНТАЖ\n${m[1]}\nМОНТАЖ>>>`; };
/** Рисунок кодом: РИСУЙ=<svg…> в задании, до конца строки. */
exports.draw = (text) => { const m = /РИСУЙ=(.+)/.exec(text); return m && `Вот рисунок.\n${m[1].split('||').map((x) => `<<<РИСУНОК\n${x}\nРИСУНОК>>>`).join('\n')}`; };
exports.command = (text) => /КОМАНДА=(.+)/.exec(text)?.[1];
exports.shell = (command) => execFileSync('/bin/sh', ['-c', command], { encoding: 'utf8' });
exports.lines = (onValue) => {
  let rest = '';
  process.stdin.on('data', (chunk) => {
    const parts = (rest + chunk).split('\n'); rest = parts.pop();
    for (const part of parts) if (part.trim()) onValue(JSON.parse(part));
  });
};
// Настройки MCP. Настоящую домашнюю папку подделка не меняет никогда.
const path = require('node:path');
const { spawn } = require('node:child_process');
const read = (file) => { try { return JSON.parse(fs.readFileSync(path.join(process.env.HOME, file), 'utf8') || '{}'); } catch { return {}; } };
exports.servers = (file) => read(file).mcpServers ?? {};
exports.change = (file, work) => {
  if (!process.env.HOME.includes('office')) { console.error('подделка: чужая домашняя папка'); process.exit(9); }
  const all = read(file); all.mcpServers ??= {}; work(all.mcpServers);
  fs.mkdirSync(path.dirname(path.join(process.env.HOME, file)), { recursive: true }); fs.writeFileSync(path.join(process.env.HOME, file), JSON.stringify(all));
};
exports.wanted = (text) => { const m = /ИНСТРУМЕНТ=(\S+)\/(\S+)/.exec(text); return m && { server: m[1], tool: m[2] }; };
/** По-настоящему запускает сервер и вызывает инструмент. */
exports.callTool = ({ command, args }, tool, env) => new Promise((resolve) => {
  const p = spawn(command, args, { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; const line = out.split('\n').find((l) => l.includes('"id":2')); if (line) { p.kill(); resolve(JSON.parse(line).result.content[0].text); } });
  p.on('error', (e) => resolve(`сервер не запустился: ${e.message}`));
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool } })}\n`);
});
