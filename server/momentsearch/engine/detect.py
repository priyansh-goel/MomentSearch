"""Object detection for live camera feeds: YOLO26 (COCO classes) on the Mac's GPU.

One model per process, loaded on first use. `detect()` takes a JPEG and returns boxes in
normalized [0, 1] coordinates, so the console can draw them over any size of video.

Custom watch words ("hard hat", "safety vest") use YOLOE, an open-vocabulary YOLO that
matches text prompts. It loads only when a session asks for one.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

import numpy as np

from ..config import settings

log = logging.getLogger(__name__)

# The COCO classes the live rules use. Everything else is ignored to keep the boxes readable.
WATCH_CLASSES = ("person", "cell phone", "bottle", "cup", "wine glass", "backpack", "handbag", "suitcase",
                 "knife", "scissors", "laptop")

_lock = threading.Lock()
_model = None
_class_ids: list[int] = []
_device = "cpu"
_open_vocab = None  # (model, tuple of prompts)
_open_lock = threading.Lock()


def _pick_device() -> str:
    try:
        import torch

        if torch.backends.mps.is_available():
            return "mps"
    except Exception:  # noqa: BLE001
        pass
    return "cpu"


def _weights(name: str) -> str:
    """Weights live in data/models/yolo; Ultralytics downloads them there on first use."""
    d = settings.models_dir / "yolo"
    d.mkdir(parents=True, exist_ok=True)
    try:  # YOLOE's text encoder (mobileclip2_b.ts) is looked up in SETTINGS["weights_dir"]; point it here, in memory only
        from pathlib import Path

        from ultralytics.utils import SETTINGS

        dict.__setitem__(SETTINGS, "weights_dir", Path(d))
    except Exception:  # noqa: BLE001
        pass
    return str(d / name)


def load():
    global _model, _class_ids, _device
    with _lock:
        if _model is None:
            from ultralytics import YOLO

            t = time.time()
            _device = _pick_device()
            m = YOLO(_weights(settings.detect_model))
            names = m.names
            _class_ids = [i for i, n in names.items() if n in WATCH_CLASSES]
            blank = np.zeros((360, 640, 3), dtype=np.uint8)
            m.predict(blank, device=_device, imgsz=640, verbose=False, classes=_class_ids)
            _model = m
            log.info("detector %s ready on %s in %.1fs", settings.detect_model, _device, time.time() - t)
    return _model


def _open_vocab_model(prompts: tuple[str, ...]):
    """YOLOE set to these text prompts. Re-prompting is cheap; loading happens once."""
    global _open_vocab
    with _open_lock:
        if _open_vocab is None or _open_vocab[1] != prompts:
            from ultralytics import YOLOE

            m = _open_vocab[0] if _open_vocab else YOLOE(_weights("yoloe-26s-seg.pt"))
            m.set_classes(list(prompts))
            _open_vocab = (m, prompts)
        return _open_vocab[0]


def decode(jpeg: bytes) -> np.ndarray | None:
    import cv2

    arr = np.frombuffer(jpeg, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    return img


def _boxes(result, w: int, h: int, label_of) -> list[dict[str, Any]]:
    out = []
    b = result.boxes
    if b is None or len(b) == 0:
        return out
    xyxy = b.xyxy.cpu().numpy()
    conf = b.conf.cpu().numpy()
    cls = b.cls.cpu().numpy().astype(int)
    for (x1, y1, x2, y2), p, c in zip(xyxy, conf, cls):
        out.append({
            "label": label_of(c),
            "conf": round(float(p), 3),
            "box": [round(float(x1) / w, 4), round(float(y1) / h, 4), round(float(x2) / w, 4), round(float(y2) / h, 4)],
        })
    return out


def detect(img: np.ndarray, *, conf: float = 0.25, prompts: tuple[str, ...] = ()) -> dict[str, Any]:
    """{"w","h","ms","dets":[{label, conf, box:[x1,y1,x2,y2] normalized, custom?}]}"""
    m = load()
    h, w = img.shape[:2]
    t = time.perf_counter()
    with _lock:
        r = m.predict(img, device=_device, imgsz=640, verbose=False, classes=_class_ids, conf=conf)[0]
    dets = _boxes(r, w, h, lambda c: m.names[int(c)])
    if prompts:
        try:
            om = _open_vocab_model(prompts)
            with _open_lock:
                r2 = om.predict(img, device=_device, imgsz=640, verbose=False, conf=max(conf, 0.3))[0]
            for d in _boxes(r2, w, h, lambda c: prompts[int(c)] if int(c) < len(prompts) else "custom"):
                d["custom"] = True
                dets.append(d)
        except Exception:  # noqa: BLE001 - custom watch words are a bonus; the core rules keep running
            log.exception("open-vocabulary detection failed")
    return {"w": w, "h": h, "ms": round((time.perf_counter() - t) * 1000, 1), "dets": dets}


def warmup() -> None:
    try:
        load()
    except Exception:  # noqa: BLE001
        log.exception("detector warmup failed; live feeds will retry on first frame")
