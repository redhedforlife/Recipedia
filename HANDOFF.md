# Recipedia handoff for Claude Code

Written Dec 10 2026 by Claude (claude.ai project "Recipedia") for Andrew Bradley. Read this whole file before touching the repo. The repo README (changelog, "data.json format") and `pipeline/README.md` are the detailed record; this file is the context around them.

---

> Update Dec 10 evening: section 0 below is history now. The five branches were merged into `main` on Dec 10. The repo now works through branches and pull requests (see CLAUDE.md), not direct pushes to `main`.

## 0. Work that was in flight on Dec 10

A claude.ai session ("Backlog items for today") has five agents working on the repo **right now**, each on its own git worktree and branch in that session's sandbox:

| Branch | Item | Target |
|---|---|---|
| `history` | Family tree through time: fact-check the 266 low-confidence histories, add rice, breads, stews | UAT v47 |
| `worthit` | Worth it: cost vs happiness, 20-dish pilot in the dish panel | UAT v48 |
| `mcp` | Public MCP server in a new `mcp/` folder; may be deployed today as a Supabase Edge Function named `mcp` | live URL in `mcp/README.md` |
| `pages` | Crawlable dish pages: `pipeline/build_pages.py`, ~11,500 pages under `docs/uat/dish/`, cuisine pages, `sitemap.xml`, `llms.txt` | UAT only |
| `game` | Daily "where is this dish from?" game | `docs/uat/play/` |

A scheduled task merges all of it into `main`, rebuilds UAT data, and pushes at **3:05 PM Central (21:05 UTC) today**, and the claude.ai session ends at 4 PM.

**So:** do not push to `main` before about 4:15 PM Central Dec 10. After that, `git pull` first and read the newest README changelog entries and `mcp/README.md` to see what actually landed. Expect some branches to be partial.

---

## 1. What Recipedia is

A free web app: a zoomable "plate" (weighted Voronoi map) of 11,534 dishes from 66 cuisines in 9 regions. Hierarchy: Region > Cuisine > Course (7 fixed) > Dish family (42) > Sub-group > Dish > Recipe. Area = popularity. Dishes link out to recipes by real cooks; Recipedia never hosts recipe text.

Why it exists (Andrew's words, roughly): he kept cooking the same handful of things and wanted help finding something new, and getting better at techniques. Not trying to make money. Wants something interesting that people actually use. Goal set in the GTM plan: 500 returning users in 8 weeks, no paid traffic.

Started as "GitHub for recipes" (fork recipes); forking was dropped in favor of comparison.

---

## 2. Repo, hosting, domain

| Thing | Value |
|---|---|
| Repo | `github.com/redhedforlife/Recipedia` (GitHub user `redhedforlife`). Older work in `Recipedia-v2`. |
| Branch | `main`. Work on a branch and open a pull request (since Dec 10). |
| Hosting | GitHub Pages, serving `docs/` on `main`. |
| Prod | https://tryrecipedia.com (`docs/index.html`, `docs/data.json`) |
| UAT | https://tryrecipedia.com/uat/ (`docs/uat/`). noindex, no PostHog, orange "UAT build" badge. |
| Domain | `tryrecipedia.com`, registered at Namecheap, pointed at GitHub Pages. |
| HTTPS | Certificate issued Nov 24. As of Dec 2, plain http did not redirect, so "Enforce HTTPS" in repo Settings > Pages was probably still unticked. **Verify** (`curl -sI http://tryrecipedia.com`). |
| Review queue | https://tryrecipedia.com/review.html (unlinked, Andrew signs in). |

**Release flow (Andrew's rule): everything goes to UAT first, Andrew reviews it, and only he says when to promote.**

Promote UAT to prod:
```
cp docs/uat/index.html docs/index.html
cp docs/uat/data.json docs/data.json
# plus any new UAT-only folders being promoted (e.g. play/, dish/ rebuilt with --prod)
git commit -m "Promote vNN to prod" && git push
```
When promoting, flip the UAT-only bits back (noindex, PostHog off, badge) or check the page does this by path. Check the feature flags in section 4.

Commit trailer convention used so far:
```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---

## 3. Versions

- **Prod: v44** (promoted Dec 5). Flavor lenses (v40), Your plate fills in (v41), family glyphs (v42), first-ten-seconds hooks (v43), Your kitchen and taste quiz switched off (v44).
- **UAT: v46**, waiting for Andrew's review:
  - v45 Family tree through time pilot (441 dishes in 6 families, `data/source/dish-history.csv`, data.json key `H`). Try `/uat/#h-pizza-margherita`.
  - v46 Your kitchen, the Start view and the taste quiz back on (`KITCHEN_ON`, `QUIZ_ON` true in UAT only). Andrew chose Dec 6 to bring them back without waiting for accounts.
- Today's work (section 0) adds v47, v48, the game, pages and the MCP.

---

## 4. App architecture

- One page: `index.html` (inline JS and CSS), `d3.min.js`, `data.json` (~6.7 MB: plate geometry, galaxy, panel data), `globe.json` (fetched only for the tiled globe, which has been hidden since v20.1).
- Polygon points are stored as deltas. The page shows "Loading the map" and reports failures instead of going blank.
- Views (View menu): Infinite zoom (default), Flat plate, Night sky (spiral galaxy), Your kitchen / Start where you are, Family tree. All share one state, panel and search.
- Lenses: "Color the plate by" Region, Heat, Richness, Effort, Your kitchen.
- Flags near the top of the script: `KITCHEN_ON`, `QUIZ_ON`, `KIT_FORM` (email box hidden until set).
- Hash routes: `#d-<dish_id>` dish, `#h-<dish_id>` family tree, `#by-heat` lens, `#y-quiz` taste quiz, `#y-<type>` quiz result. `?intro` replays the first-visit opener. Old `~all` links still work.
- localStorage: `recipedia.kitchen` (dishes you cook), `recipedia.mine` (recipe links you added). Per device, no sync.
- "Today's dish": one per calendar day, same for everyone, deterministic from the date (`const TODAY` in the script). The game and MCP reuse this.
- PostHog events go through a `track(...)` helper.

### Data pipeline (rebuilt Dec 5)
- Editable sources in `data/source/`: dishes, recipes, cookbooks, flavor-profiles, dish-links, comparisons (`comparisons.jsonl`), dish-history, lookups, `geometry.json`, `profile-vocab.json`.
- `python3 pipeline/build_data.py --uat` (or `--prod`, `--out`, `--check`) rebuilds data.json. Round trip is byte-identical. `pipeline/add_profiles.py` folds in new profiles.
- `pipeline/add_recipes.py` and `pipeline/wave3/apply_to_uat.py` are superseded.
- New dishes can be added again (Dec 10): `pipeline/tiler.py` rebuilds the tiler lost in the Nov 2 workspace reset. It re-tiles only the dish's own sub-group or family and leaves the rest of the plate as it was. See pipeline/README.md.
- Briefs for model-written data live in the repo (e.g. `pipeline/history/BRIEF.md`).

### Data facts
- 11,534 dishes, all with flavor profiles (fixed vocabulary, `game` added Dec 5). Vocabulary gaps reported but not added: salt/cure, boil, custard, syrup, masa.
- ~1,955 dishes still have no recipe. 560 dishes have 3+ recipes and a comparison table (data key `X`).
- Dish links typed cousin, version, sibling, origin, pairs, shares. Only `version` is hidden from suggestions.
- popularity_1_100 is an editorial estimate, not measured.
- Flavor profiles, links and histories are model-written editorial claims. Spot-check before relying on them.

### Design system
Full spec in the claude.ai project doc `recipedia-design.md` (ask Andrew to drop it in the repo as `DESIGN.md` if it isn't there). The rules that matter most:
- Plate is still; only the camera moves (eased `cubic-bezier(.16,1,.3,1)`, crossfade under reduced motion).
- Region hues are washes (20% at rest, ~62% lit), never solid fills.
- Soy Ink `#1E1B16` is the only filled control color. No pills, no circular swatches, corners 4 to 8px.
- Fonts: Newsreader (structure), Schibsted Grotesk (dishes, UI), IBM Plex Mono (every count).
- No photos or cards on the plate. Shadows only on floating layers.
- Phone: panel becomes a bottom sheet (148px / 50% / 88%). Andrew mostly checks on an iPhone and wants it uncluttered.

---

## 5. Services and connections

No secret keys are recorded in any of Recipedia's docs, and none should go in this file or the repo. Public client keys already ship in `docs/index.html`. If you need a secret (Supabase service role, a GitHub token), ask Andrew and keep it in a gitignored `.env`.

### PostHog (analytics, heatmaps, session replay)
- Chosen over Google Analytics. Project id **764704** ("Default project"), US cloud, `api_host https://us.i.posthog.com`.
- Public project token (already in the page source): `phc_kuto2K4KFKg399SkqTB2GHyFBpuVDs7CChg8fChLqwpk`
- Session replay, heatmaps, autocapture, web vitals on. Toolbar authorized for `https://tryrecipedia.com`.
- Andrew's own visits: cohort **755735**, excluded by the default test-account filter. In SQL use `person_id NOT IN COHORT 755735`.
- UAT does not load PostHog. Keep it that way.
- Link tagging: outreach links carry `utm_source=email&utm_medium=outreach&utm_campaign=<batch>&utm_content=<site>` (second batch is `creator_outreach_2`). MCP links should carry `source=mcp`.
- The About text tells visitors visits are recorded anonymously.
- Optional, not done: opt-in consent for EU visitors; a billing limit (free tier covers 5,000 recordings a month).
- Early numbers (Dec 1, own visits excluded): ~70 visitors, ~7% clicked out to a recipe, ~4% came back another day.

### Supabase (visitor submissions + review queue)
- Project name `recipedia`, ref **`vfitqbrwpnwwlmhxhbox`**, free plan.
- Holds "Add your own tweak" and "Add a recipe link" submissions. Row level security: visitors can only insert pending items; only Andrew (admin) can read the queue or approve. Hidden-field bot trap and a 60 per 10 minutes cap.
- Approved tweaks show as "from {name}"; approved links as "Shared by visitors".
- **Free plan pauses after a week with no visits.** The site still works but submissions stop until it is restored.
- Testing warning: block Supabase and PostHog in Playwright with a predicate route (`page.route(lambda u: "supabase" in u or "posthog" in u, ...)`). A glob did not block them once and test items landed in the real queue.
- Possible today: an Edge Function `mcp` (public, read-only). Don't change other functions, tables or settings without asking.

### Google Search Console and Bing Webmaster Tools
- As of Dec 12 2026, the site was not verified in either. Andrew does this with his own accounts.
- Plan: Google as a Domain property for `tryrecipedia.com`, verified by a TXT record at Namecheap (Advanced DNS, host `@`). Nothing goes in the repo. Bing: "Import from Google Search Console" once Google is verified.
- Submit `sitemap.xml` only after the v62 trimmed sitemap is on prod (2,954 URLs, not 12,984). Grow it only while Search Console shows the last batch being indexed. Since v78 the dial is `SITEMAP_INTRO_MIN_POP` in `pipeline/build_pages.py` (30 now; lower it in steps).
- Since v77 (Dec 25 2026) it lists dishes with 2 or more recipes, plus dishes with 1 recipe and a written intro (from v78: popularity 30 and up). Indexed pages in Search Console had gone from about 200 to 576 before that change.
- If a meta tag or HTML file is ever used instead, it goes in `docs/` (prod) and `docs/uat/`, and it is fine for it to be public.

### Kit (weekly "One new dish a week" email)
- Andrew signed up (free plan). Form embed uid `f6000f9b41`, hosted at `recipedia.kit.com/f6000f9b41`.
- The box is built (v38) and hidden on prod until `KIT_FORM` is set. **Still needs the numeric Kit form ID** from Andrew's Kit dashboard, then a test signup in UAT.
- Kit's API/MCP needs a paid plan, which Andrew declined.

### Gmail: tryrecipedia@gmail.com
- Recipedia's own account. All outreach drafts and sends happen here. Never use Andrew's personal Gmail for Recipedia.
- F5Bot (free plan) sends Reddit-only alerts here for 5 keywords: cooking rut, dinner rut, same meals every week, tired of cooking the same, new recipes to try.

### claude.ai artifacts (Andrew's working docs)
| Doc | Link |
|---|---|
| Backlog sheet (the record, Andrew edits it too) | https://claude.ai/artifact/5PgqWL1PebSuY5uWQBhoJW |
| Ideas canvas (mockups) | https://claude.ai/artifact/LBiALHL6rnJFPNJEHhHJfM |
| Outreach tracker (tabs: Outreach, Short message, Dec 5 list, Email versions, Dec 9 list) | https://claude.ai/artifact/T7HJRwZht3M3QMN4Y4btfZ |
| Go-to-market plan | https://claude.ai/artifact/QAm5rotsbjo5ESqG6eBQ4y |

These live in claude.ai, not GitHub. Claude Code probably can't edit them; tell Andrew what to change, or mirror decisions into the repo.

### Scheduled tasks (claude.ai, not in the repo)
| Task | When | What |
|---|---|---|
| Recipedia merge before 4pm | Dec 10, 3:05 PM CT, once | Merges today's 5 branches, pushes UAT |
| Recipedia outreach send: Fri Dec 11 | Dec 11, 7:40 AM CT, once | Sends the last 20 drafted outreach emails (sends each draft itself, checks bounces first) |
| Recipedia Reddit reply drafts | 8:13 am, 1:13 pm, 7:13 pm ET daily | Reads F5Bot alerts, saves reply drafts (no links, no site name) to tryrecipedia@gmail.com for Andrew to post himself |

---

## 6. Decisions log (keep these unless Andrew changes them)

- Web, not a strict tree: dishes link across cuisines. Link out to recipes; never store or copy recipe text, steps or ingredient lists.
- Desktop first, but phone must be clean. Keep every existing view.
- Depth over breadth: well-known and mid-popularity dishes get 1 to 3 recipes; skip obscure ones.
- Recipe comparison: table on desktop, tags on phone, behind "Compare side by side".
- Plate stays the front door. Kitchen and Surprise me are the primary buttons, compact. Subtitle/promise line dropped.
- Adding a recipe link by pasting it: done by code (no AI, no page fetch), to keep it free.
- Built (Nov): ingredient + difficulty filter, Surprise me, Pick 3 favorites, suggested tweaks, add-your-own tweaks and recipes into a moderated queue. Skipped: learning paths, sub-regions.
- First-visit hooks (Dec 5): newcomers get one thing at a time. First visit only: plate sets itself, then flies to today's dish. Today's dish and Surprise me stay separate. Night sky is a View menu item, not the opener. Did-you-know captions only on the idle whole plate.
- Your kitchen: off on prod since Dec 5, back on in UAT (Dec 6 decision) without accounts. Saves per device.
- Daily game: GeoGuessr-style "where is this dish from?" (Andrew loves it). Today's v1 defaults: plate not globe, 5 rounds, clue button, Wordle-style share, own page at `/play/`.
- Shareable per-dish links with preview cards, opening on the full plate and flying in Google Earth style. Preview cards need real per-dish pages and image files (hashes are invisible to link scrapers). The crawlable pages job is the base for this.
- Logo: "tiled plate" (circle of nine region-colored tiles) next to a Newsreader wordmark, plus a circle-only mark.
- Model use: cheaper models (Haiku/Sonnet) for bulk data rows, Opus for complex builds. Bulk jobs get a brief, a fixed format, script checks and a random sample review before merge.

---

## 7. Backlog (from the sheet, Dec 10; the sheet wins if it differs)

| Item | Status | Notes |
|---|---|---|
| Flavor lenses | Live | |
| Flavor profiles for every dish | Live | Spot-check before trusting |
| A glyph per dish family | Live | Weakest drawings: taco, sausage, cone, skewer. Need a clean redraw. |
| Data pipeline | Live | Tiler rebuilt Dec 10: dishes can be added |
| Fly in to today's dish, Plate sets itself, Night sky, Did-you-know | Live | |
| Family tree through time | In UAT | v47 work today |
| Your kitchen / plate fills in / taste quiz | Backlog on sheet, back on in UAT v46 | Sheet rows are stale; update them |
| Weekly email signup | Building | Needs Kit form ID |
| Worth it: cost vs happiness | Backlog (pilot today) | Framework doc: `recipedia-worth-it.md` in the claude.ai project |
| Public MCP | Backlog (built today) | Discovery: Claude/ChatGPT directories. Rate limits. Keep in step with data.json on promote. |
| Crawlable dish pages | Backlog (built today) | Run on each promote; prod build drops noindex; add sitemap line to robots.txt |
| Daily game | Backlog (built today) | |
| Guided tours | Backlog | Who writes and fact-checks stories |
| Start from last night's dinner | Backlog | |
| Spin the plate | Backlog | Bends "only the camera moves" |

Not on the sheet yet but discussed: accounts and cross-device sync; a server-side recipe reader (fetch a pasted link's structured data), possibly via a move to Lovable (not decided); measured popularity (Wikipedia pageviews); preview card images for the top ~1,000 dishes.

---

## 8. Outreach status

This repo is public, so the outreach detail (contact lists, send schedule, email copy, replies) lives in the Outreach tracker artifact and the project notes, not here.

**Hard rules.** Never post to Reddit or any social account. Andrew sends or approves every message that goes out as him. Don't send email without his explicit OK. Outreach goes from Recipedia's own Gmail, never Andrew's personal one, at most 20 a day with a bounce check first. Outreach links carry the UTM tags in section 5.

## 9. Open questions for Andrew

1. UAT review: v45 family tree, v46 kitchen/quiz back on, and today's v47, v48, game, pages and MCP. What goes to prod?
2. Kit numeric form ID for `KIT_FORM`.
3. Batch 2 outreach: send 20 a day from Mon Dec 14? And the 17 unscheduled batch 1 drafts and 17 form-only contacts.
4. Reply to the first outreach reply (The Greek Foodie).
5. Enforce HTTPS ticked in GitHub Pages settings?
6. MCP: is it live on Supabase, and submit it to the Claude and ChatGPT directories?
7. Worth it: where it lives (panel, view, lens), how dishes' base scores are set, one payoff number or several.
8. Family tree: which families next; spot-check the low-confidence histories before prod.
9. Accounts and sync, needed for Your kitchen to follow people across devices. Static Pages plus Supabase auth, or a move (e.g. Lovable)?
10. Taste quiz: type names and blurbs are first drafts; share is a link, not an image card.
11. Tiler rebuilt (Dec 10). Which dishes to add first?
12. Daily game: should it become the front page later?

---

## 10. How to work with Andrew

- Plain, short language. No em dashes, no marketing words, nothing that sounds AI-written. Applies to UI copy, emails and replies.
- On build days he says don't stop for questions: make sensible calls, list them for his UAT review. Still ask before anything external or hard to undo (sending, posting, deleting, deploying to prod, creating accounts).
- Surface structural decisions explicitly; he prefers short iterations over long first drafts.
- He reviews on his iPhone. Test every change at a ~390x844 phone viewport and desktop, light and dark, with Playwright, and look at the screenshots.
- Update the README changelog with every version. Tell him what to change on the backlog sheet when status moves.
- Never copy recipe text from other sites. Facts in our own words, link out.
