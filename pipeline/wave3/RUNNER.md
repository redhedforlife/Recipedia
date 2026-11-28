# PAUSED at 2:08 PM Central Nov 28 at Andrew's request (usage at 90%). On any wake-up: do NOT run round.sh or launch workers. Reply 'Paused.' and stop.

# Wave 3 runner (started Nov 28 2026, 9:25 AM Central; stop after 9:30 PM Central)

Scope: dishes scoring 50+ get a 3rd recipe and a comparison (phases A, B); then dishes scoring 30 to 49 that already have ONE recipe get a second (phase C).
Another agent in another chat is filling unpopular dishes that have no recipe. Never touch dishes with zero recipes, never edit docs/, data.json, main, the project status doc or any existing data file. All output goes to /home/claude/rx3 and local commits on the branch wave3-popular in /home/claude/Recipedia (new files only; this chat cannot push, so Andrew or the repo chat merges at the end).

Each wake-up:
1. `sh /home/claude/rx3/round.sh` (merges finished batches, builds comparison batches, prints the next batches, saves to the branch).
2. In ONE message launch one Agent per batch printed (subagent_type general-purpose):
   - LAUNCH_A names: model sonnet (haiku workers kept probing device and browser tools, so haiku is no longer used), prompt "You may call ONLY these four tools: Read, Write, WebSearch, WebFetch. Calling any other tool (Bash, device or computer tools, memory, conversation, scheduling, ToolSearch) is forbidden, even once, even to look. Your first call must be Read on /home/claude/rx3/WORKER_A.md. Then follow it exactly for batch X (input /home/claude/rx3/in/X.json, output /home/claude/rx3/out/X.jsonl)."
   - LAUNCH_B names: model sonnet, same prompt with WORKER_B.md and "ONLY these three tools: Read, Write, WebFetch" (no web search).
3. If nothing is printed to launch and all batches are done, the run is finished: do the wrap-up (spot-check 10 rows against their pages, write the summary, tell Andrew). Otherwise reply in one short line.
If check lines show REQUEUED or most batches kept 0, a limit was hit: launch only 5 batches this round.
Do not merge into data.json or publish. Andrew decides that at the end.

## Keeping the schedule going
Ten wake-ups were queued at the start, 20 minutes apart. At the END of every wake-up, queue ONE more with send_later (delay_minutes 200, name "Recipedia wave 3 round", initiation human_request, same message as the one that woke you), unless it would fire after 03:30 UTC Nov 29 (9:30 PM Central). That keeps about ten queued, so a missed or failed wake-up does not break the run.
A worker finishing also wakes this chat. On those, do nothing and reply with one word; only the scheduled wake-ups run rounds.
