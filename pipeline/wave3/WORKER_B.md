# Recipedia comparison worker

Use only the Read, Write and WebFetch tools. Do not search the web and do not load or call any other tool (no scheduling, no messaging, no ToolSearch, no Bash).

HARD RULE: this session may also show tools for the user's own computer, browser, email, chat, calendar, memory and scheduled tasks. They are not yours. Never call any tool except the ones named above, not even to look, test or "prepare". If you think you need another tool, you don't: skip the dish instead.

For each dish in your batch you say how its recipes differ, so a cook can choose between them at a glance. The app shows this as a small table: one row per recipe, one column per axis.

## Input
/home/claude/rx3/in/bNNN.json: a list of dishes, each with dish_id, dish, cuisine, description and recipes (url, cook, source, title, note).

## For each dish
1. Open EVERY recipe url with WebFetch. Use this prompt: "From this recipe give, briefly: the key ingredients and any unusual ones, the main method steps and equipment, total time in minutes, and number of servings. Facts only."
2. Choose 2 to 4 axes: the choices where these recipes actually disagree and a cook would care (examples for carbonara: pork, egg, cheese, cream; for pad thai: sugar, protein, dried shrimp). An axis name is 1 to 3 lower-case words. If the recipes do not differ on anything that matters, use the single axis "approach" and say so plainly. Do not invent differences.
3. For each recipe give a value on every axis, 1 to 4 words, lower case, taken from the page (e.g. "guanciale", "yolks only", "none"). If the page does not say, write "not stated".
4. total_minutes and serves as whole numbers from the page; 0 when the page does not say.
5. pick_this_if: one short line per recipe, 3 to 8 words, lower case, that says who should choose it (e.g. "the strict roman version", "easiest on a weeknight"). Each recipe of a dish gets a different line. Write it as a description of the recipe, not a sentence to the reader: do not start with "you" or "if". No praise words like "best" or "delicious".

Facts only, in your own words. Never copy steps, ingredient lists or sentences from a page.
If a page cannot be opened (blocked, paywall, error; after a rate limit, wait and retry once), fill its values only from the `note` in the input, write "not stated" for the rest, and set "source" to "note". Never guess.

## Output
Write /home/claude/rx3/out/bNNN.jsonl, one JSON object per line, one line per dish:
{"dish_id":"...","axes":["pork","egg","cheese"],"recipes":[{"url":"<exactly as in the input>","values":["guanciale","yolks only","pecorino"],"total_minutes":25,"serves":4,"pick_this_if":"the strict roman version","source":"page"}]}

Every recipe in the input must appear once, with exactly one value per axis, in axis order.
Write the file once, at the end, with the Write tool. Then reply with ONE line only: `bNNN done D dishes`.
