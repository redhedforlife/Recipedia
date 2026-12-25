# Data pipeline

data.json is built from the files in `data/source/`. Edit those files, rebuild, check UAT, then promote.
Never edit data.json by hand or patch it with a one-off script: the next build would overwrite the change.

## Source files (data/source/)

| File | What |
|---|---|
| dishes.csv | One row per dish, in map order. `cuisine_id` and `family_id` pick the dish's area on the map; `sub_group` is a name from that family's `sub_groups`; `also_cooked_in` is cuisine ids joined by "; " |
| recipes.csv | One row per recipe: dish_id, title, cook, source, url, note |
| cook-aliases.csv | Old spellings of a cook's name on one site and the one we use now. recipes.csv already has the new names; build_pages.py makes the old cook pages redirect. Use the `cook` spelling for new recipes |
| flavor-profiles.csv | One row per profiled dish. Words must be in profile-vocab.json; heat and richness 0-3, effort 1-3 |
| dish-links.csv | Related dishes. `kind` is cousin, origin, sibling, pairs, version, variant, shares or cook |
| tours.json | v49 guided tours: a list of `{tour_id, title, blurb, stops: [{dish_id, dish, text}]}` in order. Ids are lowercase with hyphens and not a cuisine id (the app's link is `#t-<tour_id>`). 5 to 8 stops, each an existing dish; text up to 280 characters. Becomes `T` in data.json |
| comparisons.jsonl | One line per dish: the axes, then one entry per recipe url (values, minutes, serves, pick, basis) |
| cookbooks.csv | Cookbooks. `cuisines` uses `general` for all-purpose books |
| worth-floors.csv | Worth it (v48, optional): one row per dish in the pilot. `floor` is the shortcut version's score (0-10), with its stove minutes, total minutes, money and a short description |
| upgrades.csv | Worth it: one row per option per choice (`axis`), the dish's rows together and in worth-floors order. Each axis starts with its shortcut row (is_shortcut yes, all zeros, no what_changes). Costs are extra over the shortcut; `skill` 0-2; `needs_plan` yes/no; `payoff` 0-4; `what_changes` up to 8 words. Numbers are written plainly (1, 1.5, never 1.0) |
| worth-recipes.csv | Worth it: per compared recipe, the non-shortcut options it takes, joined by "; " (left out = the shortcut) |
| regions.csv, courses.csv, families.csv, cuisines.csv | Small lookup tables |
| profile-vocab.json | Allowed profile words |
| geometry.json | Map shapes, keyed by id. Don't edit by hand: `pipeline/tiler.py` draws them |

Multi-value cells are joined with "; ". The `dish`, `dish_a`, `dish_b` and `cuisine` columns in recipes, links and profiles are only for reading; the build goes by the ids.

## Common jobs

- **Edit a dish**: change its row in dishes.csv (name, description, popularity, sub_group and so on). If you move it to another cuisine or family, run the tiler (below) to move its tile.
- **Add a dish** (Dec 10): add its row to dishes.csv, then `python3 pipeline/tiler.py` to see what it will re-tile and `python3 pipeline/tiler.py --write` to draw it. Then build UAT and the pages as usual and look at the area on the plate. The tiler only touches the dish's own sub-group (or family) and leaves the rest of the plate exactly as it was; a new cuisine/family pair, course or cuisine re-tiles one level up. Removing a dish, or moving it to another family, works the same way. Rules and options are at the top of `tiler.py`; `--test 100` checks it against the stored tiles. Popularity edits alone don't redraw anything (the tile keeps its size); `--rebalance` resizes the tiles it re-tiles to today's popularity.
- **Add recipes**: append rows to recipes.csv. From the old worker CSV (dish_id, cook, source, recipe_title, note, url), `recipe_title` goes in `title`. Keep the checks add_recipes.py did by hand: http(s) links only, no print pages (`/wprm_print/`, `/print/`), no social or aggregator sites, and its cook-name fixes.
- **Add profiles**: `python3 pipeline/add_profiles.py new.jsonl`. It skips dishes that already have one unless you add `--replace`. Try `--dry-run` first. Unknown words are rejected; `--add-vocab` accepts them.
- **Rebuild UAT**: `python3 pipeline/build_data.py --uat`. It also writes `data-core.json` and `data-more.json` beside data.json (v55, see `split_data.py`): the app loads those two, while data.json stays the full record for the dish pages, the MCP index and the daily game. Commit all three. It checks everything first and writes nothing if there is an error. It ends with the counts (dishes, recipes, dishes with a recipe, profiles, links, comparisons, cookbooks). `--check` validates without writing; `--out PATH` writes elsewhere.
- **Promote to prod**: once UAT is approved, `python3 pipeline/build_data.py --prod` (or copy docs/uat/data.json to docs/data.json), then commit and push.

If data.json is ever changed some other way, `python3 pipeline/export_sources.py` re-creates data/source/ from docs/uat/data.json. The export and build round-trip byte for byte.

- **Rebuild the crawlable pages**: `python3 pipeline/build_pages.py` (same as `--uat`) rewrites `docs/uat/dish/`, `docs/uat/cuisine/`, `docs/uat/dishes/`, `sitemap.xml`, `llms.txt`, `pages.css`, `pages.js` and `map/` from data/source/. It checks the data first, only rewrites files whose text changed, and deletes pages of dishes that no longer exist. About 1.5 seconds. UAT pages have `noindex`; their canonical tags already point at the prod URL. Run it after every data change you commit, so the pages match data.json. Pages are plain HTML that reads fine without JavaScript; the look is in the shared `pages.css`, and `pages.js` counts clicks and, on dish pages, loads the live map behind the text.
- **Promote the pages to prod**: `python3 pipeline/build_pages.py --prod` writes the same files under `docs/` without noindex, and adds `Sitemap: https://tryrecipedia.com/sitemap.xml` to docs/robots.txt (once). Commit `docs/dish/`, `docs/cuisine/`, `docs/dishes/`, `docs/sitemap.xml`, `docs/llms.txt`, `docs/pages.css`, `docs/pages.js`, `docs/map/` and `docs/robots.txt`. Then submit the sitemap in Google Search Console. The UAT copies can stay; robots.txt keeps `/uat/` blocked.
- **Dish page wording**: the "a Japanese noodle dish" phrase comes from the cuisine name and the profile's `form` (the `NOUN` table in build_pages.py). Heat, richness and effort words are the app's, with Richness "Some" shown as "Moderate".

## Superseded

`archive/pipeline/add_recipes.py` and `archive/pipeline/wave3/apply_to_uat.py` patched data.json in place. Don't use them any more: add rows to the source files and rebuild. The older CSVs (now in archive/data/) are history; data/source/ is the current data.
