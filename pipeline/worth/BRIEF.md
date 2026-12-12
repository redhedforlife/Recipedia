# Recipedia: Worth it rows for a batch of dishes

Recipedia is a map of the world's dishes. Each dish panel has a "Worth it" section: cost against happiness. It starts from the shortcut version of a dish (the quickest, cheapest way most people make it at home) and lists the upgrades a cook can choose, each with what it costs (minutes at the stove, total minutes, extra money) and how much better the dish gets. A slider then spends a time or money budget on the best-value upgrades first.

You write these rows for ONE batch of about 20 dishes. Your numbers are editorial estimates from cooking knowledge. Be honest and consistent with the examples, not generous.

## Input

- `work/worth/in/<batch>.json`: a list of dishes. Each has its name, cuisine, family, description, flavor profile, the dish's recipe comparison (`comparison.axes` and, per recipe url, the `values` it uses on each axis and its total `minutes`) and its recipes (url, title, cook, note).
- `work/worth/examples.jsonl`: six finished dishes (chili con carne, Caesar salad, naan, pancakes, pho, mapo tofu). Each line has the dish's comparison as input and the finished output. Read all six before you start, and match their scale.

Do not open web pages. Do not edit anything under data/ or docs/.

## Output

Write `work/worth/out/<batch>.jsonl`: one JSON object per line, one line for every dish in the input, in input order.

A kept dish:

```
{"dish_id":"naan","floor":4.5,"stove_min":20,"total_min":30,"money_usd":3,"shortcut":"baking powder dough, water, nonstick pan",
 "axes":[{"axis":"leavening","shortcut":"baking powder","options":[{"option":"yeast, 90 minute rise","stove_min":5,"total_min":100,"money_usd":0.5,"skill":0,"gear":"","needs_plan":"no","payoff":1.3,"what_changes":"puffier, chewier, bready flavor"}]}, ...],
 "recipes":{"https://www.recipetineats.com/naan-recipe/":["yeast, 90 minute rise","yogurt or milk in the dough"], ...}}
```

(Write each object on ONE line; it is wrapped here to read.)

A skipped dish: `{"dish_id":"...","skip":"short reason"}`

## Fields

- `floor`: 0-10 score of the shortcut version. Almost always 4 to 5 (4.5 is the norm: decent, nothing wrong, nothing special). 4 if the shortcut is clearly a letdown, 5 if the shortcut is already good.
- `stove_min`, `total_min`, `money_usd`: the shortcut version's hands-on minutes, minutes start to finish, and US dollars for one pot or batch (serving about 4). Whole minutes.
- `shortcut`: what the shortcut version is, a short list in plain words (under 12 words).
- `axes`: 4 to 7 choices a cook makes (meat, chile, browning, dough rest, cooking surface, garnish...). Each axis has:
  - `shortcut`: the shortcut option on this axis (costs nothing, scores nothing).
  - `options`: 1 to 3 upgrades, cheapest first. For each:
    - `stove_min`, `total_min`, `money_usd`: EXTRA cost over the shortcut option (not the whole dish). total_min is at least stove_min. Waiting (marinating, resting, rising, overnight) counts in total_min only.
    - `skill`: 0 anyone can do it, 1 needs some practice, 2 hard.
    - `gear`: equipment beyond a normal kitchen ("" if none; e.g. "wok", "thermometer", "blender", "pizza stone or steel").
    - `needs_plan`: "yes" if it has to be started the day before or ingredients ordered ahead, else "no".
    - `payoff`: how much better the dish gets, on the 0-10 scale: 0.3 to 0.5 a small thing you notice, 1 clearly better, 1.5 changes the dish, 2 rare (the one thing that makes the dish). One decimal.
    - `what_changes`: up to 8 words on what you taste or see, e.g. "tender chunks instead of grainy crumbles". Plain words.
- The floor plus the best payoff of every axis should land around 8.5 to 9.5 and must not go above 10.
- `recipes`: for each recipe url in the input, the upgrade options it takes, read from its comparison `values` (and its title or note). At most one option per axis. Option names must match exactly. An axis where the recipe does the shortcut gets no pick. A recipe with no upgrades gets `[]`. Base the axes on the comparison's axes where they are real cost-vs-payoff choices, so the recipes land somewhere on the line; add the other choices that matter for the dish.

## When to skip

Skip a dish when Worth it makes no sense for it: something bought rather than cooked (a brand product, a cheese, a cured ham, a drink), a dish with no real choices that trade time or money for taste, or a plain assembly with nothing to upgrade. Keep sweets and breads: they have real upgrades (brown butter, a long cold rest, real vanilla). Expect to keep most dishes.

## Rules

1. Numbers are honest estimates. Do not invent facts about the recipes: picks come only from what the comparison values, title or note say.
2. Plain words. No em dashes or en dashes anywhere. No marketing words ("perfect", "amazing", "elevate", "next-level", "restaurant-quality").
3. Upgrades are choices a home cook actually makes for this dish, not general advice (no "use better salt" for everything).
4. Option names have no ";" and are unique within a dish.

## Check before you finish

Run `python3 pipeline/worth/tools.py check <batch>` and fix everything it reports until it prints `ok`. Then reply with ONE line only: `<batch> kept K skipped S`, plus one line per skipped dish with its reason.
