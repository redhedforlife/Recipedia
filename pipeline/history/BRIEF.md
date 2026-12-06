# Recipedia: dish histories for a family tree through time

Recipedia is a map of the world's dishes. We are adding a "family tree through time": for a dish, show where it came from and what came after it, with time running up the page. You write the history data for ONE family of dishes.

## Your input

`work/history/in/<family>.csv`: the family's dishes (dish_id, dish, cuisine, popularity_1_100, description), best known first.

The full dish list, every family, is `data/source/dishes.csv` (columns: dish_id, dish, cuisine_id, family_id, popularity_1_100, description, ...). Use it to look up the dish_id of a parent outside your family (grep by name). Do not edit any file under data/ or docs/.

## Your output

Write `work/history/out/<family>.csv` with exactly this header and one row per dish in your input (all of them), plus a row for any parent you use that is not in your input:

```
dish_id,dish,year,when,confidence,parents,story
```

- `dish_id`, `dish`: copied exactly from the dish list.
- `year`: one integer, your best estimate of when the dish first appeared in roughly the form named. Negative for BCE (-200 = 200 BCE). For a decade or century, use its middle (1950s -> 1955, 18th century -> 1750).
- `when`: a short label people will read, honest about precision: `c. 200 BCE`, `Han dynasty`, `1889`, `1950s`, `18th century`, `by the 1600s`, `ancient`. Never more precise than what is known.
- `confidence`: `high` (well documented), `medium` (generally agreed, details fuzzy), or `low` (disputed, legendary or a guess).
- `parents`: up to 2 dish_ids, separated by `; ` (semicolon and a space). The dish or dishes this one actually came from: carried to a new place and adapted, invented by changing it, renamed, or refined. The first is the main parent. Every id must exist in dishes.csv. Leave empty for a starting point (an old dish with no earlier dish on the list).
- `story`: one sentence of at most 140 characters, plain English, saying how the dish began or how it came from its parent. Example: `Chinese migrants brought lamian noodles to Japan, where cooks served them in pork broth.`

## Rules

1. A parent means a real line of descent, not likeness. Two dishes that are just similar (dumplings in different countries that grew up separately) are cousins, not parent and child: give neither the other as a parent. When the line is a well-known claim but disputed (pasta from Chinese noodles via Marco Polo is a myth: do not use it), leave it out or mark the row `low` and say "said to" in the story.
2. A child is never older than its parents: its year must be the same as or later than each parent's year.
3. No invented facts: no made-up inventors, places, dates, quotes or numbers. Name a person or restaurant only when it is widely documented (Raffaele Esposito and pizza Margherita is fine as a "said to" story). If you are unsure, write less: "Grew out of street noodle stalls in the early 1900s" beats a confident guess.
4. Most dishes have one parent or none. A starting point is fine and common.
5. Plain words, no em dashes, no marketing language, no "beloved", "iconic", "culinary journey".
6. Parents may come from any family (pizza can descend from a flatbread; Japanese curry from a British curry). When you use a parent that is not in your input, add a row for it too, with its own year, when, confidence, parents and story.

## Check before you finish

Run `python3 work/history/check.py <family>` and fix everything it reports. Then reply with: the number of rows, how many have parents, how many are `low`, and any dish you were unsure about (one line each). Keep the reply short.
