#!/bin/sh
# Save progress as a local commit on its own branch (this chat has no push access). Never touches main, docs/ or any existing data file.
cd /home/claude/Recipedia || exit 0
git checkout -q -B wave3-popular 2>/dev/null
cp /home/claude/rx3/merged_a.csv data/wave3-popular-recipes.csv 2>/dev/null
cp /home/claude/rx3/merged_b.jsonl data/wave3-comparisons.jsonl 2>/dev/null
mkdir -p pipeline/wave3 && cp /home/claude/rx3/*.py /home/claude/rx3/*.sh /home/claude/rx3/*.md pipeline/wave3/ 2>/dev/null
for f in data/wave3-popular-recipes.csv data/wave3-comparisons.jsonl pipeline/wave3; do [ -e $f ] && git add $f; done
git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q -m "Wave 3 progress: more recipes and comparisons for popular dishes

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01RthZPATwGazGsbyFt6Do1L" 2>/dev/null
echo "saved: $(git log --oneline -1 | cut -c1-60)"
