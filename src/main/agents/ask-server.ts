import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Answer = { behavior: 'allow' } | { behavior: 'deny'; message: string };

/**
 * Claude передаёт вопросы о разрешениях инструменту MCP (флаг --permission-prompt-tool).
 * Это крошечный MCP-сервер на время одного задания: слышит только этот Mac и требует одноразовый ключ.
 */
export async function askServer(decide: (tool: string, input: Record<string, unknown>) => Promise<Answer>) {
  const key = `Bearer ${randomBytes(32).toString('hex')}`;
  const known = (value = '') => value.length === key.length && timingSafeEqual(Buffer.from(value), Buffer.from(key));
  const server = createServer((request, response) => {
    if (!known(request.headers.authorization)) return void response.writeHead(401).end();
    if (request.method !== 'POST') return void response.writeHead(405).end();
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => void (async () => {
      let m: any;
      try { m = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return response.writeHead(400).end(); }
      if (m.id === undefined) return response.writeHead(202).end();
      let result: unknown = {};
      if (m.method === 'initialize') result = { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'office', version: '1' } };
      if (m.method === 'tools/list') result = { tools: [{ name: 'ask', description: 'Спросить человека', inputSchema: { type: 'object' } }] };
      if (m.method === 'tools/call') {
        const answer = await decide(String(m.params?.arguments?.tool_name), m.params?.arguments?.input ?? {})
          .catch((): Answer => ({ behavior: 'deny', message: 'Приложение не смогло задать вопрос.' }));
        result = { content: [{ type: 'text', text: JSON.stringify(answer) }] };
      }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
    })());
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject).listen(0, '127.0.0.1', resolve); });
  return {
    config: JSON.stringify({ mcpServers: { office: {
      type: 'http', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, headers: { Authorization: key },
      timeout: 86_400_000, // человек может думать долго: сутки
    } } }),
    close() { server.close(); server.closeAllConnections(); },
  };
}
