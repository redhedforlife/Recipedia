# Recipedia MCP server

A small public server that lets anyone's Claude or ChatGPT use Recipedia when someone asks for something new to cook. It speaks MCP over Streamable HTTP (stateless, JSON-RPC over `POST /mcp`), has no dependencies, and reads a compact index built from `data.json`. GitHub Pages can't run a server, so this runs on a free Cloudflare Worker or a Supabase Edge Function. The same `src/core.js` runs on both, plus Node 22 for tests.

Every dish in an answer carries a link like `https://tryrecipedia.com/?source=mcp#d-jollof-rice`, so PostHog can count clicks that came from an AI chat (filter `$current_url` containing `source=mcp`). Recipe links go straight to the original cooks' pages, and the server instructions tell the model to credit the cook and site.

## Tools

| Tool | Use it for | Notes |
|---|---|---|
| `search_dishes` | Find dishes by name, ingredient, cuisine or region | Filters: `cuisine` (cuisine or region, "West Africa" works), `course`, `vegetarian`, `min_heat`, `max_heat`, `max_effort`, `only_with_recipes` (default true), `limit`. The words "vegetarian", "quick", "easy" in the query act as filters. |
| `get_dish` | Everything on one dish, including its recipes | Description, cuisine, region, family, flavor profile, history if known (when, story, came from, led to), up to 12 related dishes with why, recipe links with cook and site. This also covers "recipes for a dish". |
| `similar_dishes` | "Something like my chili" | Flavor-profile closeness (form, ingredients, flavors, techniques, heat, richness, effort) plus Recipedia's own dish links. `scope`: `same_cuisine` (close cousins), `other_cuisines` (a leap), `anywhere`. Each result says why. |
| `surprise_me` | "I don't know what to cook" | Random dish with a recipe, weighted like the site's Surprise me (sqrt of popularity). Filters as above, plus `exclude` (ids already shown) to avoid repeats. |
| `todays_dish` | "What should I cook today" | Same algorithm as the site's Today's dish (ported from `TODAY` in `docs/uat/index.html`), so the same dish on the same day. The site uses the visitor's local date; pass `timezone` (IANA) to match, default UTC. `date` looks up another day. |

All tools are read-only (`readOnlyHint`, `openWorldHint: false`), return a short text answer plus `structuredContent`, and report bad input as a tool error that lists the valid cuisines or courses.

Vegetarian means no meat, fish, shrimp paste or fish sauce in the dish profile (eggs and dairy allowed). It comes from the profile, not the recipe, and the instructions tell the model to say so.

## Files

```
mcp/
  build_index.py          data.json -> dist/index-data.js (+ index-stats.json)
  src/core.js             the server: tools, JSON-RPC, CORS, in-memory rate limit
  src/worker.js           Cloudflare adapter (thin)
  wrangler.toml           Cloudflare config
  supabase/functions/recipedia-mcp/index.ts   Supabase adapter (thin)
  scripts/package.mjs     copies core.js + index into the Supabase function folder
  scripts/dev-server.mjs  local server: node mcp/scripts/dev-server.mjs
  test/run.mjs            end-to-end test over real HTTP + JSON-RPC
  dist/                   generated, not committed
```

## Build and test

```
python3 mcp/build_index.py          # reads docs/uat/data.json; add --prod for docs/data.json
node mcp/scripts/package.mjs        # fills the Supabase function folder
node mcp/test/run.mjs               # 48 checks
```

`build_index.py` flags: `--prod` (read docs/data.json), `--src PATH`, `--site URL` (link base, default https://tryrecipedia.com/).

### Size and CPU

Measured on the Dec 2026 UAT data (11,534 dishes, 12,498 recipes, 2,601 links, 441 histories):

- Index module: 5.7 MB raw, 1.6 MB gzip (Workers free plan allows 3 MB gzip; the bundle wrangler builds is 5.3 MB / 1.6 MB gzip).
- The 6.7 MB data.json is not used at run time. The index drops map geometry, and recipes are split into 91 shards that are only parsed when a tool shows recipes (about 0.1 ms each).
- Start-up (once per isolate, before the first request): parse 2.7 MB core about 25 ms, build search text and flavor bitmasks about 40 ms, warm-up calls about 40 ms. Roughly 110 ms in Node on a cold process. Cloudflare counts script start-up against a separate 1 second limit, not the 10 ms per-request CPU limit, so this should not count against free-plan CPU.
- Per request, warm: search 3 ms, similar_dishes 1 to 3 ms, surprise_me under 1 ms, get_dish and todays_dish well under 1 ms. The first call after start-up is similar thanks to the warm-up.
- Tested in real `workerd` (`wrangler dev --local`): requests answered in 12 to 24 ms wall time including the HTTP layer.

If Cloudflare ever reports error 1102 (CPU exceeded) on the free plan, use Supabase (2 s CPU limit) or the $5 Workers paid plan.

## Keeping in step with data.json

The index is a snapshot, so rebuild and redeploy after every promote. Build from the data that is live on prod (`--prod`), so links never point at dishes the site doesn't have yet.

Add one line to the promote steps in the main README, after the commit and push:

```
python3 mcp/build_index.py --prod && node mcp/test/run.mjs && (cd mcp && npx wrangler deploy)   # or: node mcp/scripts/package.mjs && (cd mcp && supabase functions deploy recipedia-mcp --no-verify-jwt)
```

`index.built` and the dish count show in `GET /health`, so you can check what is live.

## Deploy: Supabase (no new account)

1. Install the Supabase CLI and log in (`supabase login`). The project is "recipedia"; you need its project ref.
2. `python3 mcp/build_index.py --prod && node mcp/scripts/package.mjs` (the built files are committed, so a fresh clone can skip this step until the next promote)
3. `cd mcp && supabase functions deploy recipedia-mcp --no-verify-jwt --use-api --project-ref <ref>` (`--use-api` bundles on Supabase's side, so Docker is not needed) (the CLI finds `mcp/supabase/`)
   `--no-verify-jwt` matters: without it Supabase demands a login token and Claude and ChatGPT get 401.
4. The server is at `https://<ref>.supabase.co/functions/v1/recipedia-mcp` (it answers on that path and on `/mcp` under it). Check `GET` on that URL returns the health JSON, then add it to Claude as a custom connector (below).

Free tier: 500,000 invocations a month, 2 s CPU per call. Custom domains on Supabase are a paid add-on.

## Deploy: Cloudflare Workers (new account)

1. Make a free Cloudflare account. `cd mcp && npx wrangler login`.
2. `npm run build` (builds the index) then `npx wrangler deploy`.
3. The server is at `https://recipedia-mcp.<your-subdomain>.workers.dev/mcp`.
4. Optional: a custom domain such as `mcp.tryrecipedia.com`. The domain's DNS has to be on Cloudflare, so this means moving tryrecipedia.com's nameservers; uncomment the `routes` line in `wrangler.toml` afterwards.

Free tier: 100,000 requests a day, 10 ms CPU per request, 3 MB gzip bundle.

### Recommendation

Start on Supabase: the account exists, the CPU limit is generous, and it is one command. Move to Cloudflare if traffic grows or when you want a clean `mcp.tryrecipedia.com` address for the directory listings. Both run the same code.

## Rate limits

Two layers, both optional to tune:

- In the core: a per-IP counter, 60 requests a minute per isolate or instance (`createRecipedia(data, { rateLimit: { max, windowMs } })`, or `false` to turn off). It is per instance, so it stops a runaway client but not a spread-out flood. Over the limit returns HTTP 429 with `Retry-After`.
- Cloudflare only: the `[[ratelimits]]` binding in `wrangler.toml` (60 per 60 seconds per IP, shared across the edge location). Remove the block to skip it. If wrangler rejects the `namespace_id` as already used on your account, pick another number.
- Hard cap if needed: Cloudflare dashboard, WAF rate limiting rule on the hostname; or watch the free tier's daily request count.

The server stores nothing and logs nothing itself. The platforms keep their own request logs (including IPs), which matters for the privacy policy page that the directories ask for.

## Test it in Claude and ChatGPT before listing

- Claude: Settings, Connectors, Add custom connector, paste the server URL (no auth). Then ask "something new to cook that's like chili" and check the tool calls. Anthropic's checklist also suggests the MCP Inspector (`npx @modelcontextprotocol/inspector`).
- ChatGPT (web only): Plugins, the plus button, Add custom MCP server, name and public HTTPS URL, authentication none, tick the risk acknowledgment, create, then start a new chat and type `@` to pick it. The Help Center says developer mode no longer has to be turned on first. On Business, only admins and owners can add servers; Pro can connect read-only servers.

## Directory listing (researched Dec 10 2026)

Listing is optional. Anyone can already use the server by pasting its URL as a custom connector, which also works for the dishes' link tracking.

### Claude connectors directory

Source: Anthropic's [Submit a connector](https://claude.com/docs/connectors/building/submission) and [pre-submission checklist](https://claude.com/docs/connectors/building/review-criteria) pages.

- Submit at claude.ai/directory/manage, "Submit new", "MCP connector". Needs any paid Claude plan.
- Server must be remote over `https://`. No authentication is fine for public data (OAuth is only required if tools act on a user's account).
- Every tool needs a `title` and a `readOnlyHint` or `destructiveHint` annotation (done), names under 65 characters, narrow accurate descriptions, no instructions aimed at Claude beyond what the tool does (done; the "credit the cook" guidance lives in the server instructions and result text, which reviewers may still look at, so keep it plain).
- Tool errors must be actionable, not "Internal Server Error" (done for bad input), and responses reasonably sized.
- The MCP server domain should match your service. A `*.supabase.co` or `*.workers.dev` address may draw a question; a `mcp.tryrecipedia.com` address avoids it.
- Portal steps: connect the URL, review synced tools, listing (name, one-liner under 200 characters, description under 2,000, categories, documentation URL, privacy policy URL, support contact, icon, permanent URL slug), use cases, company, authentication (none), data handling, test and launch (confirm you ran every tool; test account instructions, here just "no login needed"), seven compliance acknowledgments.
- After submission Anthropic scans automatically and, by default, lists it as a Community connector; some get human review, with times that vary. Escalations: mcp-review@anthropic.com.
- Still to prepare: a public documentation page and a privacy policy page on tryrecipedia.com, a support email, an icon.

### ChatGPT (apps and connectors)

Sources: OpenAI's [app submission guidelines](https://developers.openai.com/apps-sdk/app-submission-guidelines) and the Help Center article on [developer mode and MCP connectors](https://help-lb.openai.com/en/articles/12584461). The newer submission page (developers.openai.com/plugins/deploy/submission) could not be opened during research, so the portal steps and review times for ChatGPT are unconfirmed; read it before submitting.

- Submission must come from a verified individual or organization (identity and business verification in the OpenAI Platform dashboard) with accurate customer support contact details.
- Tool annotations: set `readOnlyHint`, `destructiveHint` and `openWorldHint` explicitly to true or false on every tool. Ours set all three.
- Unique, descriptive tool names; non-empty descriptions that match the schema and real behavior.
- A published privacy policy covering data categories, purposes, recipients, retention and user controls.
- Test credentials are only needed for authenticated servers. Trial or demo apps are not accepted, and the app must work in ChatGPT on desktop and mobile.
- CSP and iframe rules only apply if you ship a UI widget; a text-only server has none.

### Text only, or the plate in chat?

Version 1 is text only. It works everywhere with no review burden and the `?source=mcp` link sends people to the real plate. Showing the plate inside the chat means an MCP App (an interactive UI resource), which Anthropic lists as a separate path with carousel screenshots (3 to 5 PNGs, 1000 px wide or more) and OpenAI treats with CSP review. That is a later project; the `similar_dishes` and `get_dish` structured results are already shaped to feed a small widget.

## Open items for Andrew

- Pick the host (recommendation above) and deploy; send the URL to add it as a custom connector in Claude and ChatGPT.
- Decide whether to list in the directories: needs documentation and privacy policy pages, a support email, an icon, and ideally `mcp.tryrecipedia.com`.
- Check in PostHog that visits with `source=mcp` appear (the site does not read that parameter itself; PostHog records it in `$current_url`).
