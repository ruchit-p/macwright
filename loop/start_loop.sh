#!/usr/bin/env bash
# Start the MacWright self-improvement loop using Ralph Loop
# Usage: ./loop/start_loop.sh [max_iterations]

MAX_ITERATIONS=${1:-25}

echo "Starting MacWright Self-Improvement Loop (max $MAX_ITERATIONS iterations)"
echo "State file: loop/progress.md"
echo "Press Ctrl+C to stop"
echo ""

cd "$(dirname "$0")/.." || exit 1

claude "/ralph-loop:ralph-loop \"You are running the MacWright self-improvement loop.

FIRST: Run 'npm run build' in the project root to ensure the project compiles. Fix any build errors before proceeding.

THEN: Read loop/progress.md to understand the current iteration, what was done last, and what to try next.

THEN: Pick ONE task that hasn't been done yet:
- Phase B tasks first (Real Workflows - combining tools for actual tasks)
- Then Phase C tasks (Improve Based on Usage - fix issues found during B)
- Then Phase D tasks (Advanced)

THEN: Execute the task using MacWright MCP tools directly. Take screenshots and READ them to see results. Log what worked and what did not.

THEN: If something was broken or could be better, edit the source in src/tools/*.ts, rebuild with 'npm run build', and retest.

THEN: Commit any code changes with: git add -A && git commit -m '[loop-N] area: description'

THEN: Update loop/progress.md with the new iteration number, what you did, what you learned, and check off completed tasks.

Rules:
- Always take a screenshot AFTER actions and READ the image to see the result
- Never mark a Phase A tool as broken unless you can reproduce the failure 3 times
- If a Phase B workflow partially fails, diagnose root cause before patching
- If stuck on a task for 2 attempts, skip it and try the next
- Commit after each successful change

Your completion condition: Output LOOP_COMPLETE only when ALL Phase B tasks are verified AND at least 3 Phase C improvements are committed.\" --max-iterations $MAX_ITERATIONS --completion-promise \"LOOP_COMPLETE\""
