# Loop Command Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Create a reliable global `/loop` slash command that starts a self-referential improvement loop, fixing the startup failures in the existing ralph-loop plugin.

**Architecture:** Three files — a slash command (`~/.claude/commands/loop.md`) runs a setup script that writes a state file (`.claude/loop.local.md`); a stop hook (`~/.claude/hooks/stop-loop.sh`) intercepts every exit attempt, reads the state file, and feeds the prompt back. Prompt is stored in the state file (not the transcript), so no transcript parsing is needed.

**Tech Stack:** Bash, jq, Claude Code slash commands, Claude Code Stop hooks

---

### Task 1: Create hooks directory and setup script

**Files:**
- Create: `~/.claude/hooks/setup-loop.sh`

**Step 1: Create the directory**

```bash
mkdir -p ~/.claude/hooks
```

**Step 2: Write `~/.claude/hooks/setup-loop.sh`**

```bash
#!/bin/bash
# Loop setup script - called by /loop command
# Receives the full arguments string as $1 (already quoted by the command)

ARGS="${1:-}"

if [[ -z "$ARGS" ]]; then
  echo "❌ No prompt provided." >&2
  echo "   Usage: /loop \"your prompt here\" --max-iterations 20" >&2
  exit 1
fi

# Extract --max-iterations N (default 0 = unlimited)
MAX_ITERATIONS=0
if [[ "$ARGS" =~ --max-iterations[[:space:]]+([0-9]+) ]]; then
  MAX_ITERATIONS="${BASH_REMATCH[1]}"
fi

# Extract --done "PHRASE" (optional completion signal)
DONE_PHRASE=""
if [[ "$ARGS" =~ --done[[:space:]]+(\"[^\"]*\"|[^[:space:]]+) ]]; then
  DONE_PHRASE="${BASH_REMATCH[1]}"
  # Strip surrounding quotes if present
  DONE_PHRASE="${DONE_PHRASE#\"}"
  DONE_PHRASE="${DONE_PHRASE%\"}"
fi

# Extract prompt: strip flags, strip surrounding quotes
PROMPT="$ARGS"
PROMPT=$(echo "$PROMPT" | sed 's/ *--max-iterations [0-9]*//')
PROMPT=$(echo "$PROMPT" | sed 's/ *--done "[^"]*"//')
PROMPT=$(echo "$PROMPT" | sed "s/ *--done '[^']*'//")
# Strip a single layer of surrounding double-quotes if present
PROMPT="${PROMPT#\"}"
PROMPT="${PROMPT%\"}"
# Trim leading/trailing whitespace
PROMPT=$(echo "$PROMPT" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')

if [[ -z "$PROMPT" ]]; then
  echo "❌ No prompt found after stripping flags." >&2
  echo "   Usage: /loop \"your prompt here\" --max-iterations 20" >&2
  exit 1
fi

# Write state file
mkdir -p .claude
cat > .claude/loop.local.md << STATEFILE
---
iteration: 1
max_iterations: ${MAX_ITERATIONS}
done: "${DONE_PHRASE}"
---

${PROMPT}
STATEFILE

# Print activation message
ITER_MSG=$([ "$MAX_ITERATIONS" -gt 0 ] && echo "$MAX_ITERATIONS" || echo "unlimited")
echo "🔄 Loop activated! Starting iteration 1 of $ITER_MSG."
if [[ -n "$DONE_PHRASE" ]]; then
  echo "   To stop early: output <done>${DONE_PHRASE}</done> (only when TRUE)"
fi
echo ""
echo "$PROMPT"
echo ""
echo "Please work on the task above. When you finish and try to exit, the loop will feed the same prompt back for the next iteration. Your previous work in files and git history is visible each iteration."
```

**Step 3: Make it executable**

```bash
chmod +x ~/.claude/hooks/setup-loop.sh
```

**Step 4: Smoke test — verify it parses args correctly**

```bash
~/.claude/hooks/setup-loop.sh '"Fix the auth bug" --max-iterations 5'
cat .claude/loop.local.md
```

Expected output: state file with `iteration: 1`, `max_iterations: 5`, `done: ""`, and body `Fix the auth bug`.

```bash
# Clean up test state file
rm -f .claude/loop.local.md
```

**Step 5: Test with --done flag**

```bash
~/.claude/hooks/setup-loop.sh '"Build a REST API" --max-iterations 10 --done "COMPLETE"'
cat .claude/loop.local.md
```

Expected: `done: "COMPLETE"` in frontmatter.

```bash
rm -f .claude/loop.local.md
```

**Step 6: Test error case — no prompt**

```bash
~/.claude/hooks/setup-loop.sh '' 2>&1 | grep "❌"
```

Expected: `❌ No prompt provided.`

**Step 7: Commit**

```bash
git add ~/.claude/hooks/setup-loop.sh
git commit -m "feat: add loop setup script"
```

---

### Task 2: Create stop hook

**Files:**
- Create: `~/.claude/hooks/stop-loop.sh`

**Step 1: Write `~/.claude/hooks/stop-loop.sh`**

```bash
#!/bin/bash
# Loop stop hook - runs on every Claude Code exit attempt
# Reads .claude/loop.local.md in the current working directory
# If active loop found: blocks exit and feeds the prompt back

STATE=".claude/loop.local.md"

# Always consume stdin (hook sends JSON via stdin)
HOOK_INPUT=$(cat)

# No active loop - allow exit
if [[ ! -f "$STATE" ]]; then
  exit 0
fi

# Parse frontmatter values
ITERATION=$(grep '^iteration:' "$STATE" | awk '{print $2}')
MAX_ITERATIONS=$(grep '^max_iterations:' "$STATE" | awk '{print $2}')
DONE_PHRASE=$(grep '^done:' "$STATE" | sed 's/^done: *"\(.*\)"[[:space:]]*/\1/')

# Validate numeric fields
if [[ ! "$ITERATION" =~ ^[0-9]+$ ]] || [[ ! "$MAX_ITERATIONS" =~ ^[0-9]+$ ]]; then
  echo "⚠️  Loop state file corrupted. Stopping loop." >&2
  rm "$STATE"
  exit 0
fi

# Check max iterations
if [[ "$MAX_ITERATIONS" -gt 0 ]] && [[ "$ITERATION" -ge "$MAX_ITERATIONS" ]]; then
  echo "🛑 Loop: reached max iterations ($MAX_ITERATIONS). Stopping."
  rm "$STATE"
  exit 0
fi

# Check for completion tag in last assistant message (only if done phrase is set)
if [[ -n "$DONE_PHRASE" ]]; then
  TRANSCRIPT=$(echo "$HOOK_INPUT" | jq -r '.transcript_path // empty' 2>/dev/null)
  if [[ -n "$TRANSCRIPT" ]] && [[ -f "$TRANSCRIPT" ]]; then
    LAST_TEXT=$(grep '"role":"assistant"' "$TRANSCRIPT" | tail -1 | \
      jq -r '.message.content | map(select(.type=="text")) | map(.text) | join("\n")' 2>/dev/null || echo "")
    if echo "$LAST_TEXT" | grep -qF "<done>${DONE_PHRASE}</done>"; then
      echo "✅ Loop complete: <done>${DONE_PHRASE}</done> detected."
      rm "$STATE"
      exit 0
    fi
  fi
fi

# Extract prompt body (everything after the second --- line)
PROMPT=$(awk '/^---$/{i++; next} i>=2' "$STATE")

if [[ -z "$PROMPT" ]]; then
  echo "⚠️  Loop state file has no prompt body. Stopping." >&2
  rm "$STATE"
  exit 0
fi

# Increment iteration counter
NEXT=$((ITERATION + 1))
# macOS sed requires '' for in-place with no backup
sed -i '' "s/^iteration: .*/iteration: ${NEXT}/" "$STATE"

# Build system message
if [[ "$MAX_ITERATIONS" -gt 0 ]]; then
  SYS_MSG="🔄 Loop iteration ${NEXT} / ${MAX_ITERATIONS}"
else
  SYS_MSG="🔄 Loop iteration ${NEXT} (unlimited)"
fi
if [[ -n "$DONE_PHRASE" ]]; then
  SYS_MSG="${SYS_MSG} | output <done>${DONE_PHRASE}</done> when done (only when TRUE)"
fi

# Block exit and feed prompt back
jq -n \
  --arg prompt "$PROMPT" \
  --arg msg "$SYS_MSG" \
  '{"decision":"block","reason":$prompt,"systemMessage":$msg}'
```

**Step 2: Make executable**

```bash
chmod +x ~/.claude/hooks/stop-loop.sh
```

**Step 3: Test — no state file (should allow exit)**

```bash
rm -f .claude/loop.local.md
echo '{"transcript_path":"/tmp/fake.jsonl"}' | ~/.claude/hooks/stop-loop.sh
echo "Exit code: $?"
```

Expected: exit code 0, no output (allows exit).

**Step 4: Test — active loop (should block)**

```bash
mkdir -p .claude
cat > .claude/loop.local.md << 'EOF'
---
iteration: 1
max_iterations: 5
done: ""
---

Fix the auth bug
EOF

echo '{"transcript_path":"/tmp/fake.jsonl"}' | ~/.claude/hooks/stop-loop.sh | jq .
```

Expected JSON:
```json
{
  "decision": "block",
  "reason": "Fix the auth bug",
  "systemMessage": "🔄 Loop iteration 2 / 5"
}
```

Also verify `iteration` in state file is now `2`:
```bash
grep '^iteration:' .claude/loop.local.md
```

**Step 5: Test — max iterations reached**

```bash
sed -i '' 's/^iteration: .*/iteration: 5/' .claude/loop.local.md
echo '{"transcript_path":"/tmp/fake.jsonl"}' | ~/.claude/hooks/stop-loop.sh
echo "Exit code: $?"
ls .claude/loop.local.md 2>/dev/null || echo "state file deleted ✓"
```

Expected: exit code 0, state file deleted.

**Step 6: Commit**

```bash
git add ~/.claude/hooks/stop-loop.sh
git commit -m "feat: add loop stop hook"
```

---

### Task 3: Create slash commands

**Files:**
- Create: `~/.claude/commands/loop.md`
- Create: `~/.claude/commands/cancel-loop.md`

**Step 1: Write `~/.claude/commands/loop.md`**

```markdown
---
description: "Start a self-referential improvement loop"
argument-hint: "\"PROMPT\" [--max-iterations N] [--done \"PHRASE\"]"
allowed-tools: ["Bash(~/.claude/hooks/setup-loop.sh:*)"]
---

# Loop Command

```!
~/.claude/hooks/setup-loop.sh "$ARGUMENTS"
```

Work on the task above. When you try to exit, the loop feeds the same prompt back. Your previous work in files and git history is visible each iteration.

If a `--done` phrase was set, output `<done>PHRASE</done>` (only when genuinely complete — do not lie to escape the loop).
```

Note: the triple-backtick block containing `!` is a bash execution block — Claude Code runs it and shows the output.

**Step 2: Write `~/.claude/commands/cancel-loop.md`**

```markdown
---
description: "Cancel an active loop"
allowed-tools: ["Bash(rm:*)"]
---

# Cancel Loop

```!
if [ -f .claude/loop.local.md ]; then
  ITER=$(grep '^iteration:' .claude/loop.local.md | awk '{print $2}')
  rm .claude/loop.local.md
  echo "🛑 Loop cancelled after iteration $ITER."
else
  echo "No active loop found."
fi
```
```

**Step 3: Verify commands are visible**

Restart or reload Claude Code, then type `/loop` — it should appear as a suggestion.

**Step 4: Commit**

```bash
git add ~/.claude/commands/loop.md ~/.claude/commands/cancel-loop.md
git commit -m "feat: add /loop and /cancel-loop slash commands"
```

---

### Task 4: Register stop hook in global settings

**Files:**
- Modify: `~/.claude/settings.json`

**Step 1: Read current settings**

```bash
cat ~/.claude/settings.json
```

**Step 2: Add the Stop hook**

Add a `hooks` key alongside the existing keys. The final structure should be:

```json
{
  "model": "sonnet[1m]",
  "enabledPlugins": { ... },
  "promptSuggestionEnabled": false,
  "skipDangerousModePermissionPrompt": true,
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "~/.claude/hooks/stop-loop.sh"
          }
        ]
      }
    ]
  }
}
```

Use the Edit tool or jq to merge this cleanly without disturbing existing keys.

**Step 3: Verify the JSON is valid**

```bash
jq . ~/.claude/settings.json > /dev/null && echo "✓ valid JSON"
```

**Step 4: Commit**

```bash
git add ~/.claude/settings.json
git commit -m "feat: register loop stop hook in global settings"
```

---

### Task 5: End-to-end test

**Step 1: Start a test loop**

In Claude Code chat, type:
```
/loop "Count to 3. Each iteration, say which number you're on." --max-iterations 3
```

**Step 2: Verify iteration 1**

Claude should receive the prompt and respond. After it finishes, the stop hook should block exit and feed the prompt back with `systemMessage: "🔄 Loop iteration 2 / 3"`.

**Step 3: Verify iteration 3 stops the loop**

On iteration 3, after Claude responds, the hook should detect `iteration >= max_iterations` and allow exit (print `🛑 Loop: reached max iterations (3). Stopping.`).

**Step 4: Verify state file is cleaned up**

```bash
ls .claude/loop.local.md 2>/dev/null || echo "state file deleted ✓"
```

**Step 5: Test /cancel-loop**

Start another loop, then immediately run `/cancel-loop`. Verify the state file is removed and exit is allowed.
