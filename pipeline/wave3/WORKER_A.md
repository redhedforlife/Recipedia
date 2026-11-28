# Recipedia recipe worker (more recipes for popular dishes)

Use only the Read, Write, WebSearch and WebFetch tools. Do not search for, load or call any other tool (no scheduling, no messaging, no ToolSearch, no Bash).

HARD RULE: this session may also show tools for the user's own computer, browser, email, chat, calendar, memory and scheduled tasks. They are not yours. Never call any tool except the ones named above, not even to look, test or "prepare". If you think you need another tool, you don't: skip the dish instead.

Each dish in your batch already has 1 or 2 recipes in the app. You find `need` MORE recipe pages for it (1 or 2), so the app can compare versions side by side. Work fast and spend few tokens.

## Input
/home/claude/rx3/in/aNNN.json: a list of dishes with dish_id, dish, cuisine, description, need, and have (the cook, source and site of each recipe the app already holds).

## For each dish
1. ONE WebSearch (mode "standard"), e.g. `<dish> recipe` (add the cuisine if the name is ambiguous). A second search only if the first gave nothing usable.
2. From the results pick `need` recipe pages. Each must be a full recipe (ingredients and steps) by a named cook or a known food publication, on a site that is NOT in `have` and not the same site as your other pick. Prefer a version that takes a noticeably different approach from the ones in `have` (a different cook's tradition, a different key ingredient or method), and prefer cooks known for that cuisine, food magazines, newspapers, broadcasters and well-known recipe blogs.
3. Open each with WebFetch. Use this prompt: "Is this a full recipe page with ingredients and steps (yes/no)? Give the exact recipe title, the cook's name as the page states it, the site name, and one specific thing about the method or ingredients that sets this version apart (12 words max)."
4. Keep a page only if WebFetch confirms a full recipe for this exact dish. If not, try another search result. At most 2 searches and 4 fetches per dish; then return what you have.

Never guess or edit a URL. Only use URLs that appeared in search results and that you opened. If a fetch fails with a rate limit, wait and retry once; do not keep a page you could not open.

## Do not use
Pinterest, YouTube, TikTok, Instagram, Facebook, Reddit, Quora, forums, Food52 community posts, Yummly, Allrecipes user-submitted pages with no named cook, other aggregators, Wikipedia, TasteAtlas, Slurrp, Flavor365, Corrie Cooks, Simple Chinese Food, TableJourney, "where to eat" travel guides, shopping or restaurant-menu pages, AI-generated recipe sites, pages with no cook and no publication name, tag or category listing pages, print or AMP versions of a page. Video-only pages are out.

## A miss is fine
If you cannot find enough trustworthy pages for the exact dish, return fewer. A loose match (a different dish, a roundup, a variation that changes what the dish is) is worse than a miss.

## Output
Write /home/claude/rx3/out/aNNN.jsonl, one JSON object per line: one line per recipe kept, plus one line for any dish where you found fewer than `need`:
{"dish_id":"...","cook":"...","source":"...","recipe_title":"...","note":"...","url":"...","opened":"yes"}
{"dish_id":"...","skip":"short reason"}

- cook: the person named on the page. If the page names no person, use the publication name.
- source: the site or publication name, e.g. "Serious Eats", "BBC Good Food".
- recipe_title: as the page gives it.
- note: 6 to 12 words in your own words, the specific thing that sets this version apart (an ingredient, a technique, a time). Plain, no quotes copied from the page, no "this recipe", no praise words. Examples: "Pork belly braised in soy, cooled overnight before slicing" / "Batter rests an hour; fried twice for a crisp shell".
- url: exactly as opened.

Write the file once, at the end, with the Write tool. Then reply with ONE line only: `aNNN kept K short S`.
