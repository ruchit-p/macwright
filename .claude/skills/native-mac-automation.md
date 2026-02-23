---
name: native-mac-automation
description: Use native macOS interaction (AX tree + mouse + keyboard) to control apps. For System Settings, Finder, Notes, and any native app where DOM tools don't apply.
---

# Native macOS Automation Patterns

## Decision Tree: Which Tool?
- **Know element text?** → `ax_click(text, app)` (fastest, most reliable)
- **Need to see the screen?** → `screenshot(app:'AppName')` then `click(x, y)`
- **Need element list?** → `read_ui(app:'AppName')` for structured text+coords
- **Complex visual UI?** → `screen_parse(app:'AppName')` for YOLO+OCR detection
- **Web content in Safari?** → Use DOM tools (click_element, fill_form, etc.)

## Opening Apps
```
# Via Spotlight (works for any searchable item)
open_spotlight(query: 'System Settings')

# Direct launch (need exact app name)
open_app(name: 'Safari')
```

## Reading UI State
```
# All elements in frontmost app
read_ui()

# Filtered: just buttons in System Settings
read_ui(app: 'System Settings', role: 'button')

# Search by text (matches title, value, or description)
read_ui(app: 'Finder', text: 'Documents')

# Scoped: just toolbar elements (faster, less noise)
read_ui(app: 'Finder', group: 'toolbar')

# Discover available groups
read_ui(app: 'Finder', group: 'list')

# Limit results for performance
read_ui(app: 'System Settings', maxResults: 20)
```

## Clicking Native Elements
```
# By text (preferred — searches title, value, AND description)
ax_click(text: 'Wi', app: 'System Settings')

# With timeout for loading UI
ax_click(text: 'Network', timeout: 5000)

# Scoped to UI group (faster — skips unrelated elements)
ax_click(text: 'Back', app: 'Finder', group: 'toolbar')

# By coordinates (from screenshot or read_ui)
click(x: 500, y: 300)

# AX action (press, setValue, increment, decrement, showMenu)
ax_action(text: 'Search', app: 'Finder', action: 'press')
ax_action(text: '', app: 'Notes', action: 'setValue', value: 'New text')

# Both ax_click/ax_action report enabled:false for disabled elements
```

## Keyboard Interaction
```
# Type text in focused field
type_text(text: 'Hello World')

# Type and verify
type_text(text: 'important text', verify: true)

# Replace field content
type_text(text: 'new value', clear: true)

# Common shortcuts
press_key(key: 'n', modifiers: ['cmd'])     # New
press_key(key: 's', modifiers: ['cmd'])     # Save
press_key(key: 'a', modifiers: ['cmd'])     # Select All
press_key(key: 'space', modifiers: ['cmd']) # Spotlight
```

## Waiting for UI Changes
```
# Wait for element to appear in native app
wait_for_ui(text: 'Wi-Fi', app: 'System Settings', timeout: 5000)

# Wait for element to disappear
wait_for_ui(text: 'Loading', gone: true, timeout: 10000)

# Scoped to UI group (faster polling)
wait_for_ui(text: 'sidebar item', group: 'sidebar', timeout: 5000)
```

## Menu Navigation
```
# Click menu item
click_menu_item(app: 'Finder', menuPath: ['File', 'New Folder'])

# List available items + keyboard shortcuts
click_menu_item(app: 'Finder', menuPath: ['File'], list: true)
```

## Handling Dialogs/Sheets
```
# Check for and dismiss sheets
dismiss_sheet(app: 'Safari', button: 'Not Now')

# Just detect (no click)
dismiss_sheet(app: 'Safari')
```

## Common Gotchas
1. **Non-breaking hyphen**: "Wi‑Fi" uses U+2011. Search "Wi" not "Wi-Fi"
2. **Finder rename**: Return = rename, Cmd+O = open
3. **SwiftUI controls**: System Settings toggles not exposed as AXCheckBox
4. **System Settings General sub-items**: "About", "Storage", etc. have NO AX labels — use screenshot + click coordinates or screen_parse instead
5. **Always activate app first**: Native clicks hit whatever is frontmost
6. **Coordinates are logical pixels**: 1728x952, NOT screenshot pixels (1280px)
7. **Icon-only buttons**: Many toolbar buttons have no title, only description. ax_click now searches both title AND description automatically
8. **Disabled elements**: read_ui shows `enabled:false`, ax_click/ax_action warn when clicking disabled controls

## Complete Workflow Example
```
# Open System Settings to Wi-Fi
open_spotlight(query: 'System Settings', wait: 1000)
ax_click(text: 'Wi', app: 'System Settings', timeout: 3000)
wait_for_ui(text: 'Known Networks', app: 'System Settings', timeout: 5000)
read_ui(app: 'System Settings', role: 'text')  # see current state
screenshot(app: 'System Settings')               # visual verification
```
