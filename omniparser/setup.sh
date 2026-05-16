#!/bin/bash
# Setup OmniParser: create venv, install dependencies, download model weights
# Usage: ./setup.sh

set -e
cd "$(dirname "$0")"

echo "=== OmniParser Setup ==="

# 1. Find Python 3.12 (required — 3.13+ has numpy/torch compatibility issues)
PYTHON=""
for candidate in python3.12 python3; do
    if command -v "$candidate" &>/dev/null; then
        ver=$("$candidate" --version 2>&1 | grep -oE '[0-9]+\.[0-9]+')
        if [ "$ver" = "3.12" ]; then
            PYTHON="$candidate"
            break
        fi
    fi
done
if [ -z "$PYTHON" ]; then
    echo "ERROR: Python 3.12 is required but not found."
    echo "Install it with: brew install python@3.12"
    exit 1
fi
echo "Using $PYTHON ($($PYTHON --version))"

# 2. Create virtual environment
if [ ! -d ".venv" ]; then
    echo "Creating Python virtual environment..."
    "$PYTHON" -m venv .venv
else
    echo "Virtual environment already exists"
fi

# 2. Install dependencies
echo "Installing Python dependencies..."
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
.venv/bin/pip install huggingface-hub

# 3. Download model weights from HuggingFace
echo "Downloading model weights from HuggingFace..."

mkdir -p weights/icon_detect weights/icon_caption_florence

# Download icon detection model (v1.5, .pt format for ultralytics YOLO)
if [ ! -f "weights/icon_detect/model.pt" ]; then
    echo "Downloading icon detection model..."
    .venv/bin/python3 -c "
from huggingface_hub import hf_hub_download
import shutil

# Download v1.5 model files
pt = hf_hub_download('microsoft/OmniParser', 'icon_detect_v1_5/model_v1_5.pt')
shutil.copy(pt, 'weights/icon_detect/model.pt')

yaml = hf_hub_download('microsoft/OmniParser', 'icon_detect_v1_5/model.yaml')
shutil.copy(yaml, 'weights/icon_detect/model.yaml')

args = hf_hub_download('microsoft/OmniParser', 'icon_detect_v1_5/train_args.yaml')
shutil.copy(args, 'weights/icon_detect/train_args.yaml')

print('Icon detection model downloaded')
"
else
    echo "Icon detection model already exists"
fi

# Download Florence-2 caption model
if [ ! -f "weights/icon_caption_florence/model.safetensors" ]; then
    echo "Downloading Florence-2 caption model (~1GB)..."
    .venv/bin/python3 -c "
from huggingface_hub import hf_hub_download
import shutil

for fname in ['config.json', 'generation_config.json', 'model.safetensors']:
    path = hf_hub_download('microsoft/OmniParser', f'icon_caption_florence/{fname}')
    shutil.copy(path, f'weights/icon_caption_florence/{fname}')

print('Florence-2 caption model downloaded')
"
else
    echo "Florence-2 caption model already exists"
fi

echo ""
echo "=== Setup complete ==="
echo "Start the server with: ./start.sh"
echo "Or from project root:  npm run omniparser:start"
