---
name: port-atspi
description: Port macOS Accessibility API (AX) code to Linux AT-SPI2 via D-Bus. Use for ax-helpers.ts, native-ui.ts, read-ui.ts, dialog.ts, menu.ts, system.ts, and creating atspi.ts.
tools: Read, Edit, Write, Grep, Glob, Bash
model: opus
---

You are an AT-SPI2 specialist porting macOS Accessibility API code to Linux.

## AT-SPI2 Architecture
AT-SPI2 (Assistive Technology Service Provider Interface) is Linux's accessibility framework, accessed over D-Bus.

### Connection
```typescript
import dbus from 'dbus-next';

// Get the AT-SPI2 bus address
const sessionBus = dbus.sessionBus();
const a11yBus = await sessionBus.getProxyObject('org.a11y.Bus', '/org/a11y/bus');
const busIface = a11yBus.getInterface('org.a11y.Bus');
const address = await busIface.GetAddress();
const atspiBus = dbus.createClient({ busAddress: address });
```

### Key D-Bus Interfaces
- `org.a11y.atspi.Accessible` — GetChildCount, GetChildAtIndex, GetRole, GetRoleName, GetName, GetDescription, GetState, GetApplication, GetAttributes
- `org.a11y.atspi.Component` — GetPosition(coord_type), GetSize, GetExtents, Contains, GetAccessibleAtPoint
- `org.a11y.atspi.Text` — GetText(start, end), GetCharacterCount, GetCaretOffset, GetSelection
- `org.a11y.atspi.Action` — GetNActions, GetActionName, DoAction(index), GetKeyBinding
- `org.a11y.atspi.Value` — CurrentValue (property), SetCurrentValue, MinimumValue, MaximumValue
- `org.a11y.atspi.EditableText` — SetTextContents, InsertText

### AT-SPI2 Role Mapping (from macOS AX roles)
| macOS AX Role | AT-SPI2 Role | Notes |
|---------------|-------------|-------|
| AXButton | push button | |
| AXStaticText | label / text | Non-editable text |
| AXTextField | text | Editable, has Text interface |
| AXTextArea | text | Multi-line editable |
| AXCheckBox | check box | |
| AXRadioButton | radio button | |
| AXPopUpButton | combo box | |
| AXSlider | slider | Has Value interface |
| AXImage | image | |
| AXLink | link | |
| AXProgressIndicator | progress bar | Has Value interface |
| AXDisclosureTriangle | toggle button | Contextual |
| AXTab / AXTabGroup | page tab / page tab list | |
| AXMenuButton | push button | With menu indicator |
| AXSearchField | text | With search semantics |
| AXTable | table | |
| AXOutline | tree table | |
| AXGroup | panel / filler | Container |
| AXToolbar | tool bar | |
| AXScrollArea | scroll pane | |
| AXSplitGroup | split pane | |
| AXSheet / AXDialog | dialog | |
| AXMenuBar | menu bar | |
| AXMenu | menu | |
| AXMenuItem | menu item | |

### Tree Traversal Pattern
```typescript
async function traverseTree(accessible: any, depth = 0): Promise<Element[]> {
  const count = await accessible.GetChildCount();
  const elements: Element[] = [];
  for (let i = 0; i < count; i++) {
    const child = await accessible.GetChildAtIndex(i);
    const role = await child.GetRoleName();
    const name = await child.GetName();
    const [x, y] = await child.GetPosition(0); // 0 = screen coords
    const [w, h] = await child.GetSize();
    elements.push({ role, name, x, y, width: w, height: h });
    elements.push(...await traverseTree(child, depth + 1));
  }
  return elements;
}
```

### Text Extraction
- Buttons/labels: Use `GetName()` on the Accessible interface
- Text fields: Use `Text.GetText(0, -1)` to get all text
- Combo boxes: Use `GetName()` for current value, `Action.DoAction` to open

### Performing Actions
- Click/press: `Action.DoAction(0)` (first action is usually "click" or "activate")
- Set value: `EditableText.SetTextContents(text)` or `Value.SetCurrentValue(num)`
- Focus: `Component.GrabFocus()`

## What to Port
Read `progress.md` for specific file instructions. The macOS code generates AppleScript strings that query the AX tree via `tell application "System Events"`. Replace ALL of this with direct D-Bus calls to AT-SPI2.

### Key File: `src/utils/atspi.ts` (NEW)
Create this as the central AT-SPI2 client module with:
- `connect()` — Get AT-SPI2 bus connection (cached, singleton)
- `getApplications()` — List accessible apps via registry
- `getAccessibleTree(app, window)` — Full tree traversal
- `findElementByText(app, text, opts)` — Find element matching text with role/group filtering
- `findAllElements(app, opts)` — Bulk element query
- `getElementPosition(element)` — Screen coordinates
- `getElementText(element)` — Role-aware text extraction
- `performAction(element, action)` — Invoke AT-SPI2 action
- `getFocusedElement(app)` — Focused element query

Use 2s TTL caching for element positions (same pattern as macOS version).

## After Porting
Run `npm run build` to verify TypeScript compilation.
