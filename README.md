# Recipedia

A free web app: a zoomable map (the "plate") of 11,534 dishes from 66 cuisines in 9 regions. Tile size is popularity. Each dish links out to recipes by real cooks. Recipedia never hosts recipe text.

- Prod: https://tryrecipedia.com (served by GitHub Pages from `docs/` on `main`)
- UAT: https://tryrecipedia.com/uat/ (from `docs/uat/`; noindex, no PostHog, orange "UAT build" badge)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Rules for coding agents: [CLAUDE.md](CLAUDE.md)
- Features switched off on purpose, and how to bring them back: [SUNSET.md](SUNSET.md)

## Layout

| Path | What |
|---|---|
| `docs/` | Prod site: `index.html` (from UAT v56 the app's code is in `app.js` and `app.css` beside it), `data.json` (from UAT v55 the app loads `data-core.json` and `data-more.json`, split from it), `d3.min.js`, `globe.json`, `tweaks.json`, `review.html` (moderation queue), `preview.png` |
| `docs/uat/` | UAT site. Same files, plus the generated dish pages (`dish/`, `cuisine/`, `dishes/`, `sitemap.xml`, `llms.txt`, `pages.css`, `pages.js`, `map/`) |
| `data/source/` | The editable data. data.json and the dish pages are built from here |
| `pipeline/` | Build scripts (`build_data.py`, `build_pages.py`, `export_sources.py`, `add_profiles.py`), worker briefs for bulk data jobs. See [pipeline/README.md](pipeline/README.md) |
| `mcp/` | Public MCP server (read-only dish search for Claude and ChatGPT). Built, not deployed yet. See [mcp/README.md](mcp/README.md) |
| `heat/` | Builds the private heatmap overlay from PostHog data |
| `tests/` | Playwright smoke test run by CI |
| `sunset/` | Features switched off on purpose, kept to bring back (the daily game page). See [SUNSET.md](SUNSET.md) |
| `archive/` | Old one-off data waves and scripts. Kept for history, not used |

## Common jobs

```
python3 pipeline/build_data.py --check      # validate data/source/
python3 pipeline/build_data.py --uat        # rebuild docs/uat/data.json
python3 pipeline/build_pages.py             # rebuild the UAT dish pages
node mcp/test/run.mjs                       # MCP tests (after python3 mcp/build_index.py)
node tests/smoke.mjs                        # phone and desktop smoke test of UAT
```

## Release flow

1. Work on a branch, open a pull request. CI runs the data check, MCP tests and smoke test.
2. Changes land in `docs/uat/` first. Andrew reviews UAT on his phone.
3. Only Andrew decides when to promote. Promote: `cp docs/uat/index.html docs/uat/app.js docs/uat/app.css docs/` (from v56), rebuild data with `build_data.py --prod` (it writes data.json and the two split files) (and pages with `build_pages.py --prod` once dish pages go live), add a CHANGELOG entry, merge.

## data.json format

Keys: `D` dishes, `Rc` recipes, `B` cookbooks, `P` flavor profiles, `X` recipe comparisons, `H` dish histories (v45), `W` Worth it (v48), `T` guided tours (v49), `L` dish links, `F` families, `C` cuisines, `R` regions, `K` courses, plus map geometry (`Rg`, `KC`, `G`).

- A recipe row is `[dish_index, title, cook, source, url, note]`, where dish_index points into `D`.
- A tour is `[tour_id, title, blurb, [[dish_index, text], ...]]`.
- Serialize with `json.dump(d, f, separators=(',', ':'), ensure_ascii=False)`. Never edit data.json by hand: change `data/source/` and rebuild.

## Services

- PostHog (analytics, replay, heatmaps): project 764704, US cloud. Prod only.
- Supabase (visitor tweaks and recipe links, review queue): project `vfitqbrwpnwwlmhxhbox`. Row level security: visitors insert pending rows only; the admin reads and approves. UAT forms write to the same queue, so reject test entries in review.html.
- Kit (weekly email): built, hidden until `KIT_FORM` is set.

Only public client keys are in the page. Secrets never go in this repo (it is public).
