# Recipedia: dish page intros for a batch of dishes

Recipedia is a map of the world's dishes. Every dish has its own plain web page (tryrecipedia.com/dish/<id>/) with the recipes we link to on cooks' own sites, the dish's cuisine and family, a flavor summary and related dishes. Today those pages have almost no text of their own, only a one-line description. You write a short intro for each dish in ONE batch of about 50 dishes. It shows on the page under the recipes, headed "About <dish>".

## Input

`work/intros/in/<batch>.json`: a list of dishes. Each has `dish_id`, `dish`, `cuisine`, `region`, `family`, `group`, `description` (our one-liner, already on the page), `profile` (form, base ingredients, protein, flavors, technique, heat 0-3, richness 0-3, effort 1-3), `also_cooked_in`, `style` (regional style, if any) and `related` (names of related dishes on the map, with how they relate).

`pipeline/intros/EXAMPLES.md`: finished intros. Read them before you start and match their tone, length and kind of content.

Do not open web pages. Do not edit anything under data/ or docs/. Write from your own cooking knowledge.

## Output

Write `work/intros/out/<batch>.jsonl`: one JSON object per line, one line for every dish in the input, in input order.

```
{"dish_id":"pad-thai","intro":"..."}
```

If you do not know a dish well enough to write about it without guessing, skip it: `{"dish_id":"...","skip":"short reason"}`. A skip is much better than a vague or wrong intro. Expect to skip a few in each batch, not many.

## What an intro says

45 to 95 words, 2 to 4 sentences, one paragraph. Answer the things a person searching for the dish wants to know before they cook it:

1. What it is, said more concretely than the one-liner: what is on the plate or in the bowl, its texture.
2. What it tastes like: the main flavors and how they balance.
3. When or how it is eaten or cooked: weeknight or weekend, street food, a festival or breakfast dish, served with what, hot or cold, a whole meal or a side. Only things that are widely true.
4. If there is room, one useful thing to know: what a good one looks like, the step that matters most, a common mix-up with a similar dish, or how home versions differ from restaurant ones.

Write it so it reads as written for this dish. If the sentence would be just as true of a dozen other dishes ("a comforting dish loved by many", "great for any occasion"), cut it.

## Hard rules

1. **No history or origin claims.** No years, centuries, inventors, "originated", "dates back", "named after", legends or stories of how it began. A separate fact-checked section covers history. Saying where it is eaten now ("common at Hanoi street stalls") is fine.
2. **No recipes.** No quantities, measurements, temperatures, cook times in minutes, or step-by-step method. Do not name any cook, chef, blog or recipe. Do not copy or rephrase text from anywhere. Naming the key ingredients and the main technique in a phrase is fine ("rice noodles stir-fried with tamarind and fish sauce").
3. **No facts you are unsure of.** If unsure whether something is true, leave it out. Do not invent regional details, ingredients or customs.
4. Plain, short, everyday words. No em dashes or en dashes anywhere (use commas, periods or "and"). No marketing or filler words: perfect, amazing, delicious, delectable, mouthwatering, irresistible, iconic, beloved, ultimate, elevate, culinary, symphony, tapestry, journey, delight, burst of flavor, game-changer, must-try, nestled, boasts, indulgent, "takes it to the next level".
5. Do not start with the dish name followed by "is a". The page title already says what kind of dish it is. Start with something concrete (what you see, taste or do).
6. Vary your sentence openings across the batch. Do not reuse the same frame dish after dish.
7. Use the dish name as it is given. Write in American English.

## Check before you finish

Run `python3 pipeline/intros/tools.py check <batch>` and fix everything it reports until it prints `ok`. Then reply with ONE line only: `<batch> kept K skipped S`, plus one line per skipped dish with its reason.
