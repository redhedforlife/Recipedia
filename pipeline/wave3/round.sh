#!/bin/sh
# One round: merge what finished, build new comparison batches, hand out the next 10 batches.
cd /home/claude/rx3
python3 unstick.py
python3 check_a.py | tail -1
python3 check_b.py | tail -1
python3 build_b.py
A=$(python3 next.py a0 10); NA=$(echo $A | wc -w)
B=""; C=""
if [ "$NA" -lt 10 ]; then B=$(python3 next.py b 6); else B=$(python3 next.py b 3); fi
NB=$(echo $B | wc -w)
if [ "$NA" -eq 0 ]; then python3 build_c.py; if [ "$NB" -ge 6 ]; then C=$(python3 next.py a2 3); else C=$(python3 next.py a2 $((9-NB))); fi; fi
if [ "$NA" -eq 0 ] && [ -z "$C" ]; then C=$(python3 next.py a3 $((9-NB))); fi
echo "LAUNCH_A(sonnet, WORKER_A.md): $A $C"
echo "LAUNCH_B(sonnet, WORKER_B.md): $B"
sh save.sh
