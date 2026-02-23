#!/usr/bin/env python3
"""OmniParser V2 HTTP server for MacWright MCP integration.

Accepts a screenshot (base64 PNG/JPEG), runs YOLO icon detection + OCR + Florence-2 captioning,
returns structured bounding boxes with labels ready for click targeting.

Usage:
    python server.py [--port 8650] [--host 127.0.0.1]

API:
    POST /parse  { "image": "<base64>" }
    -> { "elements": [ { "id": 0, "type": "text|icon", "label": "...", "bbox": [x1,y1,x2,y2], "center": [cx,cy] } ] }

    Coordinates are in ratio (0.0-1.0) of image dimensions.
    Multiply by screen dimensions to get pixel coords for clicking.

    GET /health  -> { "status": "ok", "device": "mps" }
"""

import sys
import os

# === CRITICAL: Disable flash_attn before ANY imports ===
sys.modules["flash_attn"] = None
sys.modules["flash_attn.flash_attn_interface"] = None
sys.modules["flash_attn.bert_padding"] = None
os.environ["FLASH_ATTN_DISABLED"] = "1"

import json
import time
import base64
import io
import logging
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

import torch
import numpy as np
from PIL import Image

# Add OmniParser root to path
OMNI_ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, OMNI_ROOT)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
log = logging.getLogger("omniparser")

# === Device setup ===
if torch.backends.mps.is_available():
    DEVICE = "mps"
elif torch.cuda.is_available():
    DEVICE = "cuda"
else:
    DEVICE = "cpu"
log.info(f"Using device: {DEVICE}")

# === Patch OmniParser for MPS ===
import util.omniparser as _op
import util.utils as _utils

# Patch 1: Florence-2 loader with MPS + eager attention
_orig_get_caption = _utils.get_caption_model_processor

def _patched_get_caption(model_name, model_name_or_path="Salesforce/blip2-opt-2.7b", device=None):
    if not device:
        device = DEVICE
    if model_name == "florence2":
        from transformers import AutoProcessor, AutoModelForCausalLM
        processor = AutoProcessor.from_pretrained("microsoft/Florence-2-base", trust_remote_code=True)
        if device == 'cpu':
            model = AutoModelForCausalLM.from_pretrained(model_name_or_path, dtype=torch.float32, trust_remote_code=True, attn_implementation='eager')
        else:
            model = AutoModelForCausalLM.from_pretrained(model_name_or_path, dtype=torch.float16, trust_remote_code=True, attn_implementation='eager').to(device)
        return {'model': model, 'processor': processor}
    else:
        return _orig_get_caption(model_name, model_name_or_path, device)

_utils.get_caption_model_processor = _patched_get_caption

# Patch 2: Omniparser __init__ to use our patched caption loader + correct device
def _patched_init(self, config):
    self.config = config
    self.som_model = _op.get_yolo_model(model_path=config['som_model_path'])
    self.caption_model_processor = _patched_get_caption(
        model_name=config['caption_model_name'],
        model_name_or_path=config['caption_model_path'],
        device=DEVICE
    )
    log.info("Omniparser initialized on %s", DEVICE)

_op.Omniparser.__init__ = _patched_init

# Also patch get_parsed_content_icon for MPS dtype
_orig_get_parsed = _utils.get_parsed_content_icon

@torch.inference_mode()
def _patched_get_parsed_content_icon(filtered_boxes, starting_idx, image_source, caption_model_processor, prompt=None, batch_size=128):
    from torchvision.transforms import ToPILImage
    to_pil = ToPILImage()
    if starting_idx is not None and starting_idx >= 0:
        non_ocr_boxes = filtered_boxes[starting_idx:]
    else:
        non_ocr_boxes = filtered_boxes
    croped_pil_image = []
    for i, coord in enumerate(non_ocr_boxes):
        try:
            xmin, xmax = int(coord[0]*image_source.shape[1]), int(coord[2]*image_source.shape[1])
            ymin, ymax = int(coord[1]*image_source.shape[0]), int(coord[3]*image_source.shape[0])
            cropped_image = image_source[ymin:ymax, xmin:xmax, :]
            cropped_image = cv2.resize(cropped_image, (64, 64))
            croped_pil_image.append(to_pil(cropped_image))
        except:
            continue

    model = caption_model_processor['model']
    processor = caption_model_processor['processor']
    if not prompt:
        if 'florence' in model.config.name_or_path:
            prompt = "<CAPTION>"
        else:
            prompt = "The image shows"

    generated_texts = []
    device = model.device
    for i in range(0, len(croped_pil_image), batch_size):
        batch = croped_pil_image[i:i+batch_size]
        # Use float16 for MPS/CUDA, float32 for CPU
        if device.type in ('cuda', 'mps'):
            inputs = processor(images=batch, text=[prompt]*len(batch), return_tensors="pt", do_resize=False).to(device=device, dtype=torch.float16)
        else:
            inputs = processor(images=batch, text=[prompt]*len(batch), return_tensors="pt").to(device=device)
        if 'florence' in model.config.name_or_path:
            generated_ids = model.generate(input_ids=inputs["input_ids"], pixel_values=inputs["pixel_values"], max_new_tokens=20, num_beams=1, do_sample=False, use_cache=False)
        else:
            generated_ids = model.generate(**inputs, max_length=100, num_beams=5, no_repeat_ngram_size=2, early_stopping=True, num_return_sequences=1)
        generated_text = processor.batch_decode(generated_ids, skip_special_tokens=True)
        generated_text = [gen.strip() for gen in generated_text]
        generated_texts.extend(generated_text)

    return generated_texts

_utils.get_parsed_content_icon = _patched_get_parsed_content_icon

import cv2  # needed by patched function

# Patch 4: Fix get_som_labeled_img crash when ocr_bbox is empty
# The bug: line 434 does zip(ocr_bbox, ocr_text) but ocr_bbox is set to None on line 432 when empty

# === Global state ===
parser = None
parser_lock = Lock()


def init_parser():
    global parser
    config = {
        'som_model_path': os.path.join(OMNI_ROOT, 'weights', 'icon_detect', 'model.pt'),
        'caption_model_name': 'florence2',
        'caption_model_path': os.path.join(OMNI_ROOT, 'weights', 'icon_caption_florence'),
        'BOX_TRESHOLD': 0.05,
    }
    log.info("Loading OmniParser models...")
    t0 = time.time()
    parser = _op.Omniparser(config)
    log.info("Models loaded in %.1fs", time.time() - t0)


def parse_image(image_base64: str) -> dict:
    """Run OmniParser on a base64 image, return structured elements."""
    with parser_lock:
        t0 = time.time()
        image_bytes = base64.b64decode(image_base64)
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        w, h = image.size

        box_overlay_ratio = max(image.size) / 3200
        draw_bbox_config = {
            'text_scale': 0.8 * box_overlay_ratio,
            'text_thickness': max(int(2 * box_overlay_ratio), 1),
            'text_padding': max(int(3 * box_overlay_ratio), 1),
            'thickness': max(int(3 * box_overlay_ratio), 1),
        }

        from util.utils import check_ocr_box, get_som_labeled_img
        (text, ocr_bbox), _ = check_ocr_box(
            image, display_img=False, output_bb_format='xyxy',
            easyocr_args={'text_threshold': 0.8}, use_paddleocr=False
        )

        annotated_image_b64, label_coordinates, parsed_content_list = get_som_labeled_img(
            image, parser.som_model,
            BOX_TRESHOLD=parser.config['BOX_TRESHOLD'],
            output_coord_in_ratio=True,
            ocr_bbox=ocr_bbox,
            draw_bbox_config=draw_bbox_config,
            caption_model_processor=parser.caption_model_processor,
            ocr_text=text,
            use_local_semantics=True,
            iou_threshold=0.7,
            scale_img=False,
            batch_size=128
        )

        # Build structured output
        elements = []
        for i, elem in enumerate(parsed_content_list):
            bbox = elem['bbox']  # [x1, y1, x2, y2] in ratio
            cx = (bbox[0] + bbox[2]) / 2
            cy = (bbox[1] + bbox[3]) / 2
            el = {
                'id': i,
                'type': elem['type'],  # 'text' or 'icon'
                'label': (elem.get('content') or '').strip(),
                'bbox': [round(v, 4) for v in bbox],
                'center': [round(cx, 4), round(cy, 4)],
            }
            if elem.get('interactivity'):
                el['interactive'] = True
            elements.append(el)

        elapsed = time.time() - t0
        log.info("Parsed %d elements in %.1fs (%dx%d)", len(elements), elapsed, w, h)

        return {
            'elements': elements,
            'imageSize': [w, h],
            'elapsed': round(elapsed, 2),
            'annotatedImage': annotated_image_b64,
        }


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path == '/parse':
            length = int(self.headers.get('Content-Length', 0))
            body = json.loads(self.rfile.read(length))
            image_b64 = body.get('image', '')
            try:
                result = parse_image(image_b64)
                self._json_response(200, result)
            except Exception as e:
                log.exception("Parse error")
                self._json_response(500, {'error': str(e)})
        else:
            self._json_response(404, {'error': 'Not found'})

    def do_GET(self):
        if self.path == '/health':
            self._json_response(200, {'status': 'ok', 'device': DEVICE, 'loaded': parser is not None})
        else:
            self._json_response(404, {'error': 'Not found'})

    def _json_response(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        pass  # Suppress default access logs


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8650)
    ap.add_argument('--host', default='127.0.0.1')
    args = ap.parse_args()

    init_parser()

    server = HTTPServer((args.host, args.port), Handler)
    log.info("OmniParser server listening on %s:%d", args.host, args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log.info("Shutting down")
        server.shutdown()


if __name__ == '__main__':
    main()
