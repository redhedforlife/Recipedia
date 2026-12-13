# Dish histories, fact-check pass (Dec 12 2026)

You are a careful food historian checking rows that a faster model wrote from memory. Most were marked `low` confidence. Your job is to make each row true, or honest about what is not known. Read `pipeline/history/BRIEF.md` first: its field rules and its rules 1 to 6 still hold.

## Input

`work/history/review/in/<batch>.csv`, one row per dish to check:
`dish_id,dish,cuisine,description,year,when,confidence,parents,parent_info,story`

`parent_info` shows each current parent as `id (year, when)`. The full history set is `data/source/dish-history.csv` and the dish list is `data/source/dishes.csv` (grep them by name or id). Do not edit any file under data/ or docs/.

## Output

Write `work/history/review/out/<batch>.csv` with exactly this header and one row for EVERY input row:

```
dish_id,verdict,year,when,confidence,parents,story,note
```

- `verdict`: one of
  - `ok`: the row is right as written. Copy every field unchanged.
  - `fixed`: a fact was wrong (date, place, people, parent, descent) and you corrected it.
  - `softened`: a claim went past what is known; you removed it, hedged it ("said to", "by the 1800s") or lowered the confidence.
  - `uncertain`: you could not tell whether it is right. Leave the row as written or make it vaguer, and keep `low`.
- `year`, `when`, `confidence`, `parents`, `story`: the final values (same rules as BRIEF.md: story at most 140 characters, up to 2 parents as `a; b`, no em or en dashes, plain words).
- `note`: for anything but `ok`, a few words on what was wrong and what you changed (for example `Esposito story is legend; said to`). Empty for `ok`.

## What to check, per row

1. Date and `when`: is the year about right for the dish in roughly the form named? Is `when` no more precise than what is known? A dish documented only from a 1900s cookbook is `by the 1900s`, not `1850`.
2. Place and people: is the place right? Is any named person, restaurant or event widely documented? If it is a legend, say "said to" or drop it. Never add a name, date or number you are not sure of.
3. Parents: is each parent a real line of descent (carried and adapted, renamed, refined), not just a likeness? Drop a parent that is only a cousin. Add a parent only when the descent is well known and the parent exists in dishes.csv and has a history row (or keep it out). A child is never older than its parent: if you change a year, check the parents' years and do not make this row older than them. If this row is a parent of other rows (grep the parents column), do not move its year later than theirs.
4. Story: one plain sentence that is true. Generic but true beats specific but wrong.
5. Confidence: `high` only if well documented and you are sure (a dated first recipe, a known inventor with sources). `medium` if broadly agreed. Otherwise `low`. Raise it only when you are actually sure; lowering is fine.

Rely mainly on what you know. Use web search for claims you are unsure of; open a web page only for a genuinely disputed claim (page loads are capped, about 100 an hour for the whole session, so keep yours under 5). Never copy text from a site.

## Check before you finish

Run `python3 pipeline/history/review.py check <batch>` and fix everything it reports until it prints `ok`. Then reply with ONE line: `<batch>: N rows, ok O, fixed F, softened S, uncertain U, confidence up X down Y`, then one line per notable fix (dish: what changed). Keep it short.
