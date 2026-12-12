# Dish histories, second pass (Dec 12 2026): dishes that have none yet

Read `pipeline/history/BRIEF.md` first and follow it, with these changes:

- Input: `work/history/more/in/<batch>.csv` (dish_id, dish, cuisine, popularity_1_100, description). These dishes have no history row yet.
- Output: `work/history/more/out/<batch>.csv`, same header and fields as BRIEF.md: one row per input dish.
- Existing histories are in `data/source/dish-history.csv` (3,956 dishes). Before choosing a parent, look there (grep by name or id). A parent that already has a row there is used as it is: do NOT write a row for it again. Keep your year consistent with its year (a child is never older than its parent).
- A parent with no history row anywhere gets a row of its own in your output, as BRIEF.md says.
- No dashes (em or en) anywhere, in `story` or `when`.
- Check: `python3 pipeline/history/more.py check <batch>` until it prints `ok`. Then reply with ONE line: `<batch>: N rows, P with parents, L low`, plus one line per dish you were unsure about.
