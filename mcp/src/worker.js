// Cloudflare Workers adapter. Deploy with `npx wrangler deploy` from mcp/ (see README.md).
import * as data from '../dist/index-data.js';
import { createRecipedia } from './core.js';

// Built once per isolate at module load (start-up time, not request CPU).
const app = createRecipedia(data);

export default {
  async fetch(request, env) {
    const ip = request.headers.get('cf-connecting-ip') || 'anon';
    // Optional platform rate limit: add the [[ratelimits]] binding from wrangler.toml.
    if (env && env.RATE_LIMITER && request.method === 'POST') {
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Too many requests. Please slow down.' } }), { status: 429, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'retry-after': '60' } });
    }
    return app.handleRequest(request, { clientKey: ip });
  },
};
