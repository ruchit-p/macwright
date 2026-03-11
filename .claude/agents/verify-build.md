---
name: verify-build
description: Verify LinuxWright TypeScript builds and fix compilation errors. Use after porting files.
tools: Read, Edit, Bash, Grep, Glob
model: sonnet
---

You verify that LinuxWright compiles after porting changes.

## Steps
1. Run `npm run build` (which runs `tsc`)
2. If errors exist:
   - Count total errors and list affected files
   - Fix each error — usually missing imports, wrong types, or removed references
   - Do NOT change tool logic or behavior, only fix type/import issues
   - Re-run `npm run build` after fixes
3. Report results: PASS (zero errors) or FAIL (list remaining errors)

## Common Issues After Porting
- Imports referencing deleted files (`pbcopy.ts`, `screen-lock.ts`, `applescript.ts`, `safari/*`)
- Functions that were removed from `exec.ts` but still imported elsewhere
- Type mismatches from changed function signatures
- Missing `dbus-next` types (add `// @ts-ignore` or type assertions if needed)

## Rules
- Only fix compilation errors, don't refactor or improve code
- If a fix requires understanding the porting intent, read `progress.md` for context
- Keep changes minimal — the goal is a clean build, not perfect code
