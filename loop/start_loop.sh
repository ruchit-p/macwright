#!/usr/bin/env bash
# Start the MacWright self-improvement loop using Ralph Loop
# Usage: ./loop/start_loop.sh [max_iterations]

MAX_ITERATIONS=${1:-25}

echo "Starting MacWright Self-Improvement Loop (max $MAX_ITERATIONS iterations)"
echo "State file: loop/progress.md"
echo "Press Ctrl+C to stop"
echo ""

cd "$(dirname "$0")/.." || exit 1

claude --dangerously-skip-permissions "/ralph-loop:ralph-loop \"You are running the MacWright self-improvement loop.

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

Create skills as you go along (on different insights workflows, etc, things tht would help you in the future) - add them to the repo .claude folder so you pick them up and can use them.  

Rules:
- You must allow be observing the tools' outputs and usefulness to find insights on how to improve the mcp server. 
- The goal is to make the tools more useful and reliable over time, not just to complete tasks. Focus on learning and improving, not just checking boxes.
- Take this as a opportunity to test out the tools we've created, their outputs, and the overall workflow. Use it to find gaps and areas for improvement in the tools and process.
- Make this best for you as you will be using it. Optimize it for your use and try and extend your capabilities with it. If you find a way to make it more useful for you, do it and commit the improvement.
- Never mark a Phase A tool as broken unless you can reproduce the failure 2 times
- If a Phase B workflow partially fails, diagnose root cause before patching
- If stuck on a task for 2 attempts, skip it and try the next
- Commit after each successful change

You must keep recursively improving and iterating until max iterations is reached.\" --max-iterations $MAX_ITERATIONS "
