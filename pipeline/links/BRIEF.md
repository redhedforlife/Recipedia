# Recipedia: related-dish links for dishes that have none

Recipedia is a map of 11,534 dishes. Each dish panel lists related dishes (cousins in other cuisines, sister dishes, what it is eaten with), and the infinite zoom opens a window from a dish into a related one. About 900 well-known dishes have no related dish yet. You write links for ONE batch of about 50 of them.

## Input

- `work/links/in/<batch>.csv`: dish_id, dish, cuisine, family, popularity_1_100, description.
- `data/source/dishes.csv`: every dish (dish_id, dish, cuisine_id, family_id, popularity_1_100, description, ...). Find the dish to link to here, by name (grep -i). Only dishes in this file can be linked.
- `data/source/dish-links.csv`: the 2,600 existing links. Read 40 or so lines to match their style. Do not repeat a pair already there.

Do not edit anything under data/ or docs/.

## Output

`work/links/out/<batch>.csv` with exactly this header:

```
dish_a_id,dish_a,dish_b_id,dish_b,why,kind
```

`dish_a` is the input dish, `dish_b` the dish it links to. Names copied exactly from dishes.csv. 2 to 4 links per input dish (1 only when nothing on the list is truly close). Prefer well-known dish_b's (higher popularity) when two fit equally.

- `kind`, one of:
  - `cousin`: a dish from ANOTHER cuisine that is the same idea (ayam bakar is a cousin of barbecue chicken).
  - `sibling`: a close relative from the same cuisine or region (pot roast and beef stew).
  - `origin`: one came from the other (hot dog came from the frankfurter; butter chicken was made from tandoori chicken).
  - `pairs`: eaten with it (gyros and tzatziki; grilled cheese and tomato soup).
  - `shares`: shares a technique or a defining ingredient but is otherwise different (baklava and galaktoboureko: syrup-soaked phyllo).
  - `version`: a direct variant of the same dish (burger and cheeseburger). Use sparingly; versions are hidden from suggestions.
- `why`: at most 45 characters, lowercase start unless a proper noun, plain words, says what dish_b is or how the two connect from dish_a's side. Examples from the file: `Korean kimchi fried rice`, `same flavors, whole cut`, `dunked in tomato soup`, `came from German sausages`, `syrup-soaked phyllo`.

## Rules

1. A link must be true and useful to a cook browsing. No links by likeness of name alone. A cousin is the same idea in another cuisine, not just the same main ingredient.
2. No invented facts; `origin` only for a documented line of descent.
3. Plain words, no em or en dashes, no marketing words.
4. Mix kinds where it fits: a cousin abroad and a sibling at home is better than four cousins.

## Check before you finish

Run `python3 pipeline/links/tools.py check <batch>` and fix everything it reports until it prints `ok`. Then reply with ONE line: `<batch>: N links for D dishes`.
