# Loop Command Design

**Date:** 2026-02-18
**Status:** Approved

## Problem

The existing `ralph-loop` plugin fails on startup due to a bash bug: `PROMPT_PARTS[*]` expands as unbound when the array is empty under `set -euo pipefail`. This caused repeated startup failures requiring many attempts to get working.

## Solution

A global user command (`~/.claude/commands/loop.md`) + stop hook (`~/.claude/hooks/stop-loop.sh`) + one-time registration in `~/.claude/settings.json`. Fixes the root cause and simplifies the implementation.

## Files

### 1. `~/.claude/commands/loop.md`

The slash command. Invoked as `/loop "prompt" --max-iterations N [--done "PHRASE"]`.

- Runs `~/.claude/hooks/setup-loop.sh "$ARGUMENTS"` — note the quotes, which is the key fix
- Prints the prompt back so Claude receives it immediately and starts working
- Also provides a `/cancel-loop` command that removes the state file

### 2. `~/.claude/hooks/setup-loop.sh`

Called by the slash command. Responsibilities:
- Parse `$1` (the full quoted arguments string) using `sed`/`awk`, not bash arrays
- Extract prompt (everything before `--max-iterations` / `--done`)
- Extract `--max-iterations N` (default: 0 = unlimited)
- Extract `--done "TEXT"` (optional completion promise)
- Write `.claude/loop.local.md` with YAML frontmatter + prompt body
- Print startup message

State file format (`.claude/loop.local.md`):
```
---
iteration: 1
max_iterations: 20
done: "COMPLETE"
---

<the prompt text>
```

### 3. `~/.claude/hooks/stop-loop.sh`

Runs on every `Stop` event globally. Responsibilities:
- Check if `.claude/loop.local.md` exists — if not, exit 0 (allow exit)
- Read iteration, max_iterations, done phrase from frontmatter
- If max_iterations > 0 and iteration >= max_iterations: delete state file, exit 0
- Read prompt from body (everything after second `---`)
- Check last assistant output for `<done>PHRASE</done>` tag if done phrase is set
- Increment iteration in state file
- Output `{"decision":"block","reason":"<prompt>","systemMessage":"🔄 Loop iteration N"}` to continue

Key simplifications vs existing plugin:
- No `set -u` with bash arrays
- No transcript parsing (prompt lives in state file, not transcript)
- Simpler completion promise: uses `<done>` tag instead of `<promise>`

### 4. `~/.claude/settings.json` (edit)

Add Stop hook registration:
```json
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
```

### 5. `~/.claude/commands/cancel-loop.md`

Simple command that removes `.claude/loop.local.md` and confirms cancellation.

## Usage

```bash
/loop "your prompt here" --max-iterations 20
/loop "your prompt here" --max-iterations 20 --done "COMPLETE"
/cancel-loop
```

## Key Design Decisions

- **Quoted `$ARGUMENTS`**: The slash command passes `"$ARGUMENTS"` (quoted) to setup script, avoiding word-splitting
- **No bash arrays**: Argument parsing uses `sed` on the single string, not `PROMPT_PARTS=()`
- **State file = source of truth**: Prompt stored in state file body, not parsed from transcript
- **Different state file name**: `.claude/loop.local.md` (not `ralph-loop.local.md`) to avoid conflict with existing plugin
- **`<done>` tag**: Renamed from `<promise>` to avoid confusion with the existing plugin
