---
name: omniparser
description: Use OmniParser (screen_parse tool) for visual UI element detection via YOLO + OCR + Florence-2. For native app automation or anti-bot websites where DOM tools fail.
---

# OmniParser Usage Guide

## When to Use
- **Native macOS apps** — no DOM available, need to find buttons/text/icons visually
- **Anti-bot websites** — sites that detect and block JavaScript injection
- **Visual verification** — confirm what's actually rendered on screen
- **NOT for normal Safari pages** — DOM tools (find_element, click_element, get_page_text) are 10-100x faster and more precise

## Setup
```bash
npm run omniparser:setup   # Creates venv, installs deps, downloads ~1GB weights
npm run omniparser:start   # Starts server on port 8650 (auto-runs setup if needed)
```

## Tool: screen_parse
```
screen_parse()                          # Full screen parse (~9s)
screen_parse(x, y, width, height)       # Region capture (~3s, recommended)
screen_parse(filter: 'text')            # OCR text elements only
screen_parse(filter: 'icon')            # Visual icon elements only
screen_parse(filter: 'interactive')     # Clickable icons only
screen_parse(text: 'Submit')            # Filter by label text
screen_parse(screenshot: true)          # Include screenshot in response
```

## Response Format
Each element has:
- `id` — element index
- `type` — "text" (OCR) or "icon" (visual)
- `label` — detected text or icon description
- `x`, `y` — screen coordinates (ready for `click(x, y)`)
- `interactive` — true for clickable icons

## Workflow Pattern
1. Use `screen_parse(x, y, w, h)` with region capture for speed
2. Find the element you need by label text
3. Use `click(x, y)` with the element's coordinates
4. Use `screenshot()` to verify the result

## Performance Tips
- **Region capture** reduces parse time from ~9s to ~3s
- Use `filter` and `text` params to reduce output noise
- Cache screen layout knowledge — don't re-parse for known UI positions
- For repeated interactions, find coordinates once then use `click()` directly

## Server Management
- Server runs on `http://127.0.0.1:8650`
- Health check: `curl http://127.0.0.1:8650/health`
- Uses MPS acceleration on Apple Silicon (~3x faster than CPU)
- Models load once on startup (~10s), subsequent parses are fast
