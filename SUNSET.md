# Sunset features

Features that were built, worked, and were switched off on purpose. They are kept so they can come back without being rebuilt. Like the backlog, but for things we turned off.

Why (Dec 18 2026, Andrew): the first users should spend their time on the core of the app, the map. These were neat, but they pulled attention away from finding a dish and cooking it. Usage backed this up: from the Dec 10 prod release to Dec 12, about 14 visitors made zero uses of the game, tours, spin, share or Last night.

How they are kept: the code stays in `docs/uat/app.js` and `docs/uat/app.css` (and the prod copies), switched off by one flag each near the top of app.js, next to `KITCHEN_ON`:

```
const NIGHTSKY_ON = false, GAME_ON = false, TABBAR_ON = false, TOURS_ON = false, WEEK_ON = false, SPIN_ON = false, INTRO_FLY_ON = false, INTRO_EVERY = true, SHAREPLATE_ON = false;
const KITCHEN_ON = true, QUIZ_ON = false;
```

To bring one back: set its flag to `true` in `docs/uat/app.js`, do the extra steps listed for it below, bump `app.js?v=` in `docs/uat/index.html`, test, ship to UAT, and promote as usual. Move its row here to "Brought back" with the date.

## Switched off

| Feature | Built | Off since | Flag |
|---|---|---|---|
| Night sky | v43 (Dec 5) | Dec 18 2026 | `NIGHTSKY_ON` |
| Daily game | Dec 10, v59 line | Dec 18 2026 | `GAME_ON` |
| Phone bottom bar | v62 (Dec 12) | Dec 18 2026 | `TABBAR_ON` |
| Guided tours | v49, 25 tours by Dec 12 | Dec 18 2026 | `TOURS_ON` |
| Your week | v67 (Dec 12) | Dec 18 2026 | `WEEK_ON` |
| Spin the plate | v51 | Dec 18 2026 | `SPIN_ON` |
| Taste type quiz | v43, v53 card | Dec 18 2026 (also off Dec 5 to 6) | `QUIZ_ON` |
| Opener flight to today's dish | v43, v58 line | Dec 18 2026 | `INTRO_FLY_ON` |
| Share my plate | v65 | Dec 18 2026 | `SHAREPLATE_ON` |

### Night sky
- What it was: a View menu item that redrew every dish as a star in a spiral galaxy, one arm per region. Scroll or pinch to fly in, tap a star to open the dish. Shared the plate's state, panel and search.
- Code: app.js, the block starting `/* ---------------- the spiral galaxy` (`galEnter`, `galTarget` and the star drawing), `GALAXY` checks in paint and setView, `body.isgal` styles near the top of app.css. Menu item `data-v="galaxy"` in index.html.
- What the flag does: leaves `galaxy` out of `ON_VIEWS` (so a saved `recipedia.view2=galaxy` or `?view=galaxy` lands on the plate), hides the menu item, drops the Night sky sentence from About.
- Events: Switched view (view: galaxy).
- To bring back: set the flag. Nothing else.

### Daily game
- What it was: "Where is this dish from?", five dishes a day, the same for everyone, placed on the plate, with a clue button and a Wordle-style share. Its own page at `play/`. On the plate: a View menu item, and (v59) a line under today's dish, "Daily game: Where are these 5 dishes from?", until the day's game was done.
- Code: the game page is kept whole at `sunset/play/index.html` (it reads `../data.json` and `../d3.min.js`, so it only works once moved back under `docs/uat/play/`). `docs/play/` and `docs/uat/play/` now hold a short page that sends people to the plate, so old shared game links do not 404. In app.js: the `v59` block (`gmSync`) and the `[data-play]` menu handler. The game picks its dishes from the same `TODAY` walk as Today's dish; the MCP uses that too.
- What the flag does: hides the menu item and the line under the wordmark.
- Also changed: `pipeline/build_pages.py` no longer lists `/play/` in the prod sitemap.
- localStorage: `recipedia.play` (d: date, r: rounds). Left alone in people's browsers.
- Events: Opened daily game (via: menu, line, tab, week), plus the game page's own events.
- To bring back: `git mv sunset/play/index.html docs/uat/play/index.html` (replacing the redirect), set the flag, add `'/play/'` back to the prod sitemap list in build_pages.py, and on promote copy `docs/uat/play/index.html` to `docs/play/`. If the bottom bar or Your week come back too, their Play parts work again on their own.

### Phone bottom bar
- What it was: on a phone, a bar along the bottom with Plate, Play (with "2/5" until the game was done), Tours (a short list of tours) and Your kitchen. Showed on the whole plate and in Your kitchen when no sheet, tour or family tree was open. While it showed, the Your kitchen button, the game line and the "Tap to go one level in" hint were hidden. Desktop never had it.
- Code: the `v62` block in app.js (`tbOn`, `tbHeight`, `tbSync`), `tbHeight()` in `applyInsets`, `#tabbar` and `#tbmenu` in index.html, the v62 block at the end of app.css (`body.tabon`).
- What the flag does: `tbOn()` returns false and `#tabbar` is hidden, so the phone goes back to the v61 layout (Your kitchen, Surprise me and Filter in one row above the hint).
- Events: Tapped tab (tab).
- To bring back: set the flag. With the game and tours off, two of its four doors are empty: hide `[data-tab="play"]` and `[data-tab="tours"]` and change the grid in `body.tabon .tabbar` to the number left, or bring those back first.

### Guided tours
- What it was: 25 story walks across the plate (5 to 8 stops each, one to three sentences a stop, every stop a dish with a recipe). A tour opened on the whole plate with its route dotted in, flew stop to stop with an ink line, and ended with the next three tours. Links: `#t-<tour>`, `#t-<tour>.<n>`, `#t-<tour>.end`. Listed under "Guided tours" in the View menu and in the bottom bar.
- Code: the `v49: Guided tours` block in app.js (`tourGo`, `tourRender`, `tourPaint`, `tourMarks`, `tourInsets`), `#tour` in index.html, the v49 block in app.css.
- Data: `data/source/tours.json`, still built into `data-core.json` as `T` (about 41 KB before gzip). If page weight matters, build_data.py can leave it out while tours are off.
- What the flag does: no tours in the View menu, and tour links open the plate (a `#t-<cuisine>.<style>` tag link still works).
- Events: Started tour, Moved in tour, Finished tour, Closed tour.
- To bring back: set the flag. Before that, a look at whether the stories still match the current dish names and recipes is worth it (stops are matched by dish index at build time).

### Your week
- What it was: a line under the wordmark with seven small squares, one per day you played the game, opened a dish or added one to Your kitchen. Tapping it opened a card with the week in three rows (Played, Opened, Cooked), a day streak, a Play button and one line of totals. On this device only.
- Why it went with the others: its first row and its button were the daily game. Without the game it is mostly a count of dishes opened.
- Code: the `v67` block in app.js (`wkSync`, `wkNote`), the v67 block in app.css.
- What the flag does: the line never shows. `wkNote` still logs to `recipedia.week` (14 days, a few bytes), so if it comes back it has data at once.
- Events: Opened your week (streak), Opened daily game (via: week).
- To bring back: set the flag, and drop the Played row and Play button if the game stays off.

### Spin the plate
- What it was: the last item in the Surprise me menu, and a circular flick on the whole plate. The plate turned like a lazy Susan, slowed, and a pointer at the top landed on a dish. The one deliberate exception to "only the camera moves".
- Code: the `v51` block in app.js (`spinStart`, `spinMenuItem`, the flick handler, `SPIN` state). Both ways in go through `spinStart`, which returns at once while the flag is off; `spinMenuItem` adds nothing.
- Events: Spun the plate.
- To bring back: set the flag.

### Taste type quiz
- What it was: in Your kitchen, three this-or-that picks between well-known dishes (spicy or mild, rich or light, a project or quick) gave a taste type with a name, a blurb, dishes to try and a shareable picture card (v53). Links: `#y-quiz`, `#y-<type>`.
- Code: the `v43: taste type` block and `v53: taste type card` in app.js (`TASTE_TYPES`, `openQuiz`, `tasteBlob`). Share my plate (v65) is separate (see below).
- What the flag does: the quiz entry in Your kitchen is gone, `#y-` links open the plate, About drops its sentence.
- To bring back: set `QUIZ_ON = true`. Type names and blurbs were first drafts.

### Opener flight to today's dish
- What it was: on a first visit, after the plate set itself, the camera flew down to today's dish and opened its panel (half open on a phone) with a "New here? Recipedia maps..." line and a Cook it button (v58).
- What stays: the plate setting itself (tiles drop in cuisine by cuisine, names fade in), about 1.5 seconds. With `INTRO_EVERY = true` it now plays on every visit to the whole plate, not only the first. Never from a dish or cuisine link, never under reduced motion; any touch, scroll or key skips it. The zoom hint ("Pinch to zoom in, or tap a cuisine") follows it for the first two visits.
- Code: `startIntro()` and the boot block (`v43: a first visit opens with...`) in app.js. The `v58` line in the dish panel checks `INTRO_FLY_ON`.
- Events: Saw opener (now with `fly: false` and no dish), Skipped opener.
- To bring back: set `INTRO_FLY_ON = true`. Set `INTRO_EVERY = false` to go back to first visit only.

### Share my plate
- What it was: in Your kitchen, once it held a dish, "Share my plate" and "Save image". A story-sized picture (1080 x 1920) of the whole plate with the cuisines you cook washed in, "I cook N dishes from M cuisines." and the biggest region not cooked from yet. Shared through the phone's share sheet where it takes files, else the site link.
- Why off: Andrew, Dec 18: wait until there are real users to share it.
- Code: the `v65` block in app.js (drawing and share), and the buttons line in `kitchenPanel`, which checks the flag.
- Events: Shared my plate, Saved my plate image.
- To bring back: set the flag.

## Brought back

None yet.
