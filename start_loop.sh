#!/usr/bin/env bash
# LinuxWright Porting Loop
#
# This starts a ralph-loop inside Claude Code that will autonomously port
# MacWright (macOS) to LinuxWright (Linux).
#
# The loop reads progress.md each iteration, finds the next unported file,
# dispatches sub-agents for parallel work, verifies the build, and updates
# progress until all 25 items are complete.
#
# Prerequisites:
#   - Claude Code with ralph-loop plugin installed
#   - Docker for testing (optional but recommended)
#
# Usage:
#   Open Claude Code in this project, then run:
#     /ralph-loop Read progress.md to find the next unported file(s). For the current phase, use sub-agents (port-file, port-atspi, verify-build, cleanup) to port files in parallel where possible. After porting, run npm run build to verify compilation. If build fails, fix errors. Then update progress.md with results and commit. Work through all 25 items in the porting queue. --max-iterations 50 --completion-promise 'All 25 porting queue items are complete with passing builds'
#
# Monitoring:
#   grep '^iteration:' .claude/ralph-loop.local.md
#   head -10 .claude/ralph-loop.local.md
#
# Docker testing (optional):
#   docker compose build test
#   docker compose run --rm test
#   docker compose run --rm shell  # interactive debugging

echo "============================================================"
echo "  LINUXWRIGHT — PORTING LOOP"
echo "============================================================"
echo ""
echo "  To start the porting loop, open Claude Code and run:"
echo ""
echo "  /ralph-loop Read progress.md to find the next unported file(s). \\"
echo "    For the current phase, use sub-agents (port-file, port-atspi, \\"
echo "    verify-build, cleanup) to port files in parallel where possible. \\"
echo "    After porting, run npm run build to verify compilation. If build \\"
echo "    fails, fix errors. Then update progress.md with results and commit. \\"
echo "    Work through all 25 items in the porting queue. \\"
echo "    --max-iterations 50 \\"
echo "    --completion-promise 'All 25 porting queue items are complete with passing builds'"
echo ""
echo "  Progress: progress.md"
echo "  Sub-agents: .claude/agents/"
echo "  Docker test: docker compose run --rm test"
echo "============================================================"
