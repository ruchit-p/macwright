#!/bin/bash
# Start the MacWright self-improvement Ralph Loop
# Usage: Run /ralph-loop:ralph-loop "$(cat SELFIMPROVE.md)" --max-iterations 25
#
# OR if that fails due to shell escaping, run this script to create the state file manually:
#   bash start-loop.sh
#
# Then start a new Claude Code session in this directory.
# The stop hook will detect the state file and keep the loop running.

set -euo pipefail

STATE_FILE=".claude/ralph-loop.local.md"
mkdir -p .claude

# Check if already running
if [[ -f "$STATE_FILE" ]]; then
  echo "Ralph loop already active. To restart, delete $STATE_FILE first."
  exit 1
fi

# Create state file with the prompt from SELFIMPROVE.md
PROMPT=$(cat SELFIMPROVE.md)

cat > "$STATE_FILE" <<STATEEOF
---
active: true
iteration: 1
max_iterations: 25
completion_promise: null
started_at: "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
---

$PROMPT
STATEEOF

echo "Ralph loop state created at $STATE_FILE"
echo ""
echo "To start the loop:"
echo "  1. Open a NEW Claude Code session in this directory"
echo "  2. Say: continue the MacWright self-improvement loop"
echo "  3. The stop hook will keep feeding the prompt back"
echo ""
echo "To monitor: head -10 $STATE_FILE"
echo "To stop: rm $STATE_FILE"
