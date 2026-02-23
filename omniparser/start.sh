#!/bin/bash
# Start the OmniParser V2 server for MacWright MCP integration
# Usage: ./start.sh [--port 8650]

cd "$(dirname "$0")"

PORT="${1:-8650}"
if [ "$1" = "--port" ]; then
    PORT="$2"
fi

# Auto-setup if venv or weights missing
if [ ! -d ".venv" ] || [ ! -f "weights/icon_detect/model.pt" ] || [ ! -f "weights/icon_caption_florence/model.safetensors" ]; then
    echo "First run detected — running setup..."
    ./setup.sh
fi

# Check if already running
if curl -s -m 2 "http://127.0.0.1:$PORT/health" | grep -q ok 2>/dev/null; then
    echo "OmniParser already running on port $PORT"
    exit 0
fi

echo "Starting OmniParser V2 on port $PORT..."
echo "Loading models (takes ~10s on first run)..."

.venv/bin/python3 server.py --port "$PORT" &
PID=$!
echo "PID: $PID"

# Wait for server to be ready
for i in $(seq 1 30); do
    sleep 2
    if curl -s -m 2 "http://127.0.0.1:$PORT/health" | grep -q ok 2>/dev/null; then
        echo "OmniParser ready on port $PORT (device: $(curl -s http://127.0.0.1:$PORT/health | python3 -c 'import sys,json;print(json.load(sys.stdin)["device"])'))"
        exit 0
    fi
done

echo "ERROR: Server failed to start in 60s"
kill $PID 2>/dev/null
exit 1
