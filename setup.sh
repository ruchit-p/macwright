#!/usr/bin/env bash
set -euo pipefail

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

ok()   { echo -e "${GREEN}✓${NC} $*"; }
warn() { echo -e "${YELLOW}!${NC} $*"; }
info() { echo -e "  $*"; }

echo ""
echo "MacWright Setup"
echo "==============="
echo ""

# 1. cliclick
if command -v cliclick &>/dev/null; then
  ok "cliclick is installed"
else
  warn "cliclick not found — installing via Homebrew..."
  if ! command -v brew &>/dev/null; then
    echo -e "${RED}✗${NC} Homebrew not found. Install it first: https://brew.sh"
    exit 1
  fi
  brew install cliclick
  ok "cliclick installed"
fi

# 2. npm install + build
echo ""
echo "Building..."
npm install --silent
npm run build
ok "Build complete"

# 3. Check Accessibility permission
echo ""
echo "Checking permissions..."
AX_OK=false
if osascript -e 'tell application "System Events" to get name of processes' &>/dev/null 2>&1; then
  ok "Accessibility permission granted"
  AX_OK=true
else
  warn "Accessibility permission NOT granted"
  info "Required for: click, type_text, press_key, scroll, drag"
  info ""
  info "Opening System Settings > Privacy & Security > Accessibility..."
  info "Add your terminal app (Terminal, iTerm2, Ghostty, etc.) to the list."
  open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
fi

# 4. Check Safari developer mode (optional)
SAFARI_DEV=false
if defaults read com.apple.Safari IncludeDevelopMenu 2>/dev/null | grep -q 1; then
  ok "Safari developer mode enabled"
  SAFARI_DEV=true
else
  warn "Safari developer mode not enabled (optional — needed for safari_js tools)"
  info "Enable: Safari > Settings > Advanced > check 'Show features for web developers'"
  info "Then: Safari > Develop > Allow JavaScript from Apple Events"
fi

# 5. Print Claude Desktop config
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_PATH="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
echo ""
echo "Claude Desktop Configuration"
echo "----------------------------"
if [ -f "$CONFIG_PATH" ]; then
  info "Your config file: $CONFIG_PATH"
  info "Add this to the 'mcpServers' object:"
else
  info "Create: $CONFIG_PATH"
  info "With this content:"
fi
echo ""
cat <<JSON
{
  "mcpServers": {
    "macwright": {
      "command": "node",
      "args": ["${SCRIPT_DIR}/dist/index.js"]
    }
  }
}
JSON

echo ""
echo "---"
if [ "$AX_OK" = true ]; then
  ok "Setup complete! Restart Claude Desktop to load the MCP server."
else
  warn "Grant Accessibility permission, then restart Claude Desktop."
fi
echo ""
