// Supabase Edge Function (Deno) adapter. core.js and index-data.js sit next to this file
// (copied by `node mcp/scripts/package.mjs`). Deploy with --no-verify-jwt so the connector can call it anonymously.
// @ts-nocheck
import * as data from './index-data.js';
import { createRecipedia } from './core.js';

const app = createRecipedia(data);

Deno.serve((req: Request) => {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon';
  return app.handleRequest(req, { clientKey: ip });
});
