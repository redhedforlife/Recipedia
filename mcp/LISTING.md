# Directory listing copy for Recipedia

Paste from here into the two submission forms. Researched Dec 10 2026 from Anthropic's [submission page](https://claude.com/docs/connectors/building/submission) and OpenAI's [app review page](https://developers.openai.com/plugins/deploy/app-review).

## Basics

| Field | Value |
|---|---|
| Name | Recipedia |
| One-liner (under 200 chars) | Find something new to cook from 11,500 dishes in 66 cuisines, with flavor matches and links to the original cooks' recipes. |
| Category (Claude allows 1 to 5) | Food and cooking. If not offered: Lifestyle, then Search and reference. |
| Authentication | None. Public data. |
| Documentation URL | https://tryrecipedia.com/mcp/ |
| Privacy policy URL | https://tryrecipedia.com/privacy/ |
| Support URL / email | https://tryrecipedia.com/support/ and tryrecipedia@gmail.com |
| Company | Recipedia (Andrew Bradley), https://tryrecipedia.com |
| Suggested slug | recipedia |
| Server URL | The deployed `https://.../mcp` (see checklist). Claude may question a `*.supabase.co` or `*.workers.dev` domain; `mcp.tryrecipedia.com` avoids that. |

## Short description (under 2,000 chars, Claude)

Recipedia is a free map of 11,534 dishes from 66 world cuisines. Each dish has a flavor profile (heat, richness, effort, key flavors, ingredients, techniques), a short history where it is known, related dishes, and links to recipes on the original cooks' own sites.

Use the connector when you want something new to cook. Ask for a dish by name, ingredient, cuisine or region. Ask for something that tastes like a dish you already love, in the same cuisine or a different one. Ask for a surprise, or for the dish of the day.

Recipedia does not copy recipes. Every answer links to the cook's page and names the cook and site, so the credit and the traffic go to them. It is free, read-only, needs no account and stores nothing about you.

## Tools (all read-only)

All five set `readOnlyHint: true` and `openWorldHint: false`, and each has a title. None can change or delete anything. `surprise_me` is marked not idempotent because it is random. (ChatGPT also wants `destructiveHint` set explicitly; the server sets all three.)

| Tool | Title | Description for the form |
|---|---|---|
| `search_dishes` | Search dishes | Find dishes by name, ingredient, cuisine or region, with filters for course, heat, effort and vegetarian. Returns ranked dishes with a one-line summary and a link. |
| `get_dish` | Get a dish with recipes | Full entry for one dish: description, flavor profile, history, related dishes and recipe links with the cook and site. |
| `similar_dishes` | Similar dishes by flavor | Dishes with a similar flavor profile, in the same cuisine, another cuisine, or anywhere. Each result says why it matches. |
| `surprise_me` | Surprise me | A random well-liked dish that has recipes, optionally narrowed by cuisine, course, heat or effort. |
| `todays_dish` | Today's dish | The dish of the day, the same as on tryrecipedia.com, in the person's time zone if given. |

## Example prompts

1. "I love chili. What is something like it from another cuisine that I can make this week?"
2. "Find a quick vegetarian dish from West Africa and link me to a good recipe."
3. "Surprise me with a mild weeknight dinner I have probably never cooked."
4. "What should I cook today?"
5. "Tell me about the history of ramen and where to find a recipe."

## Test and launch notes (Claude portal step 8, ChatGPT test info)

No account or login. Add the server URL with no authentication. Run each tool with the example prompts above. Expected: dish names with tryrecipedia.com links and recipe links that name the cook and site. Invalid input returns an error that lists the valid cuisines or courses.

## Icon

No standalone icon file exists in the repo. The site's logo is the tiled plate: a cream circle with four colored wedges (rose, yellow, green, lavender). It lives only as the inline SVG favicon in the `<link rel="icon" href="data:image/svg+xml,...">` tag of `docs/index.html` (line 15), viewBox 0 0 32 32.
- Use that SVG: decode it into a file `recipedia-icon.svg` and export a PNG at 512x512 (square; check each form's exact size).
- `docs/preview.png` (1200x630 social image) is the only PNG. It is wide, so do not use it as the icon.
- Work to do: make the icon file (small), since the forms need an upload.

## Checklist for Andrew

1. Deploy the server (Supabase or Cloudflare, steps in `mcp/README.md`). Check `GET` on the URL returns the health JSON. Prefer `mcp.tryrecipedia.com` if you can.
2. Replace `https://SERVER-URL/mcp` in `docs/mcp/index.html` (3 places and one HTML comment) with the real URL, then push so tryrecipedia.com/mcp/ is live.
3. Promote the site build so the sitemap includes the three new pages: `python3 pipeline/build_pages.py --prod` (the three URLs are added to the prod sitemap).
4. Confirm /mcp/, /privacy/ and /support/ load on tryrecipedia.com.
5. Test in Claude as a custom connector and run every tool (the portal asks you to confirm this). Optionally run `npx @modelcontextprotocol/inspector`.
6. Make the icon (see above).
7. Claude: sign in on a paid plan, go to claude.ai/directory/manage, Submit new, MCP connector. Steps: connection, tools, listing, use cases, company, authentication (none), data handling, test and launch, seven compliance boxes, review. Paste from this file. After scans it is listed as a Community connector by default. Escalations: mcp-review@anthropic.com.
8. ChatGPT: verify your identity (individual) in the OpenAI Platform dashboard first; unverified publisher names are rejected. You need the `api.apps.write` permission, and a project with global (not EU) data residency. In the dashboard, scan tools, fill in name, description, logo, company and privacy URLs, test prompts with expected results, tick the confirmations, Submit for review, then Publish after approval. Only one version can be in review at a time.

## What is new or worth knowing

- Claude: local servers are no longer accepted. Missing or incomplete privacy policies mean immediate rejection (the rule is written for local connectors, but have one anyway). Plugins and servers are separate; this is the connector path. MCP Apps (UI) need 3 to 5 PNG screenshots 1000 px wide; we are text only, so none.
- ChatGPT: the submission flow now lives under developers.openai.com/plugins/deploy/app-review and calls apps "plugins". It requires a publicly accessible domain, not a test endpoint, and says tool responses should return only data needed. Our responses do not include personal data.
- ChatGPT custom server for testing: chatgpt.com/plugins, plus button, Add custom MCP server, name and URL, authentication No authentication, accept the risk note, Create. Developer mode and plan details were not on the page I could open, so check the help article ("Developer mode and MCP connectors") before you write user-facing steps beyond what /mcp/ says.
- OpenAI says not to ask for expedited review, and to email press@openai.com before announcing.
- Not confirmed: ChatGPT review times, screenshot rules, and exact logo size (the page lists none).
