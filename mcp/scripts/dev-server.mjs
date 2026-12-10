// Local server for manual tests: node mcp/scripts/dev-server.mjs [port]
import { createServer } from 'node:http';
import * as data from '../dist/index-data.js';
import { createRecipedia } from '../src/core.js';

const app = createRecipedia(data);
const port = Number(process.argv[2] || 8787);
createServer(async (req, res) => {
  const chunks = []; for await (const ch of req) chunks.push(ch);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await app.handleRequest(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body }), { clientKey: req.socket.remoteAddress });
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`Recipedia MCP on http://localhost:${port}/mcp`));
