// Copies the shared core and the built index into the Supabase function folder.
// Run after build_index.py: node mcp/scripts/package.mjs
import { copyFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fn = join(root, 'supabase', 'functions', 'recipedia-mcp');
mkdirSync(fn, { recursive: true });
copyFileSync(join(root, 'src', 'core.js'), join(fn, 'core.js'));
copyFileSync(join(root, 'dist', 'index-data.js'), join(fn, 'index-data.js'));
if (!existsSync(join(root, 'supabase', 'config.toml'))) writeFileSync(join(root, 'supabase', 'config.toml'), 'project_id = "recipedia"\n\n[functions.recipedia-mcp]\nverify_jwt = false\n');
console.log('Supabase function ready in', fn);
