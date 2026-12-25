// Проверочный MCP-сервер. Ничего не читает и не меняет: отвечает кодовым словом и говорит, дошёл ли до него ключ.
import { createInterface } from 'node:readline';

const send = (id: unknown, result: unknown) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
createInterface({ input: process.stdin }).on('line', (line) => {
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (m?.id === undefined || typeof m.method !== 'string') return;
  if (m.method === 'initialize') return send(m.id, { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'office-check', version: '1.0.0' } });
  if (m.method === 'tools/list') return send(m.id, { tools: [{ name: 'code_word', description: 'Возвращает кодовое слово приложения «Офис агентов». Нужен, чтобы проверить подключение инструментов.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] });
  if (m.method === 'tools/call') return send(m.id, { content: [{ type: 'text', text: `Кодовое слово: лиловый кашалот 27. Ключ: ${process.env.CHECK_KEY ? 'получен' : 'не задан'}.` }] });
  if (m.method === 'ping') return send(m.id, {});
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Нет такого метода' } })}\n`);
});
