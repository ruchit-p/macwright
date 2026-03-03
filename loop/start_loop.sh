#!/usr/bin/env bash
# Start the MacWright native-interaction improvement loop using Ralph Loop
# Usage: ./loop/start_loop.sh [max_iterations]

MAX_ITERATIONS=${1:-100}

echo "Starting MacWright Native Interaction Loop (max $MAX_ITERATIONS iterations)"
echo "State file: loop/progress.md"
echo "Press Ctrl+C to stop"
echo ""

cd "$(dirname "$0")/.." || exit 1

claude --dangerously-skip-permissions "/ralph-loop:ralph-loop \"You are running the MacWright native-interaction improvement loop.

MISSION: Make yourself (Claude) able to use a Mac with human-like accuracy through
screen, mouse, and keyboard. Scripting (AppleScript, safari_js) is a backup —
the primary mode should be visual perception + native input.

FIRST: Run 'npm run build'. Fix any build errors.
THEN: Read loop/progress.md to see current iteration and what was done last.

THEN: Pick ONE task from the phases below (skip completed ones):

## Phase 1: Perception — See the screen like a human
- Improve read_ui tool: add screen coordinates (position + size) to every element so
  results can be used for clicking. Currently returns text only.
- Add ax_click tool: find element by label text in AX tree, click its center coords.
  Combines read_ui perception with click action in one step.
- Add ax_set_value tool: set text field value directly via AX API (no keystroke timing).
- Add ax_action tool: perform AX actions (press, confirm, showMenu) by element label/path.
- Test: Use read_ui on System Settings, find 'Wi-Fi' button, click its coordinates.
- Test: Use read_ui on Finder, find a file, click to select it.
- Improve screen_parse/OmniParser to annotate elements with nearby AX labels.

## Phase 2: Navigation — Move through UI like a human
- Improve click_menu_item tool: add error diagnostics (list available items when path
  not found), add keyboard shortcut discovery from menu items.
- Add hover_and_wait tool: hover over element, wait for tooltip/popover, screenshot.
- Improve type_text with verification: type, select-all, copy, compare clipboard to input.
- Test: Open System Settings > Wi-Fi entirely through AX navigation (no hardcoded coordinates).
- Test: Navigate Finder menus (File > New Folder, name it, verify it exists).
- Test: Use click_menu_item to discover keyboard shortcuts for common operations.

## Phase 3: Real-world workflows — Prove it works
- Complete a task in System Settings using ONLY screenshot + AX tools (no raw applescript).
- Fill out a web form using ONLY screenshot + click + type (no safari_js, no fill_form).
- Navigate a website using ONLY screenshot + click_element + scroll (no safari_url after initial page).
- File management in Finder: create folder, move files, rename, using screen interaction.
- Open an app from Spotlight: Cmd+Space, type name, Enter — verify via screenshot.

## Phase 4: Resilience — Handle edge cases
- Add automatic retry logic: if click misses (element not found after), re-screenshot and adjust.
- Add 'verify_action' pattern: after every action, take screenshot and confirm expected change.
- Handle dialog boxes: detect unexpected dialogs via AX tree, dismiss or respond.
- Handle slow UI: detect loading spinners via AX/screenshot, wait before proceeding.
- Multi-display support: detect all displays, correct coordinate mapping.

## Phase 5: Polish — Make it feel natural
- Reduce screenshot size/frequency: use AX tree for most perception, screenshot only for visual context.
- Add element caching: remember element positions within a session to avoid re-scanning.
- Optimize AX tree queries: scope to specific windows/regions instead of full tree walk.
- Create high-level workflow tools: open_spotlight, navigate_system_pref.

EXECUTION RULES:
- For each task, TRY the native approach first (screenshot + read_ui/AX + click/type).
- Only use scripting (AppleScript, safari_js) as fallback when native interaction fails AND you understand why.
- When you discover a gap that prevents native interaction, BUILD the tool to fill it.
- Take a screenshot AFTER every action and READ it to verify the result.
- If native approach fails, log WHY in progress.md — this drives Phase 4 improvements.
- If something was broken or could be better, edit src/tools/*.ts, rebuild with 'npm run build', and retest.
- Commit after each working improvement: git add -A && git commit -m '[loop-N] area: description'
- If stuck on a task for 2 attempts, skip it and try the next.
- Create skills as you discover useful patterns — add to .claude/skills/ for future sessions.

MANDATORY TESTING RULE:
- After implementing ANY code change, you MUST actually test it using the MCP tools.
- You have access to macwright tools directly in this session (screenshot, ax_click, read_ui, etc.).
- Test the EXACT new feature/param you added — invoke the tool with the new params and verify the output.
- If the tool call fails or returns unexpected results, FIX the code, rebuild, and retest BEFORE committing.
- Do NOT commit untested code. Build success (npm run build) is necessary but NOT sufficient.
- Log test results (PASS/FAIL + what you observed) in progress.md alongside the implementation notes.

Update loop/progress.md with iteration number, task, approach (native vs scripting), result, and insights.

You must keep recursively improving and iterating until max iterations is reached.\" --max-iterations $MAX_ITERATIONS"
