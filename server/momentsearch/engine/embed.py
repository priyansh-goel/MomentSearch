"""EmbeddingGemma 2: one 768-d space for text, video frames, and audio.

We call the Transformers processor + model directly instead of going through
SentenceTransformer: it's the same math (mean pooling over the attention mask,
then L2 normalize; verified at cos >= 0.998 against SentenceTransformer.encode),
minus the per-input parsing overhead, and it gives us exact control over the
vision token budget.

Two load paths, both lazy singletons:
- full (text + vision + audio, ~1.5 GB bf16): the worker, for indexing.
- text-only (~0.6 GB, vision/audio encoders never built): the API, for queries.
If the full model is already loaded, text calls reuse it.

Precision: bf16 on MPS, fp32 on CPU. Never fp16 (the model overflows and
silently returns NaN or degraded vectors).
"""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass
from typing import Callable

import numpy as np

from ..config import settings
from .hub import local_path

log = logging.getLogger(__name__)

DIM = 768
QUERY_PROMPT = "task: search result | query: {q}"
DOC_PROMPT = "title: {title} | text: {text}"

# Vision soft tokens per frame (the model accepts 70/140/280/560/1120). The vision tower is
# ~75% of indexing time and scales linearly with this. 70 halves the cost of the 140 default;
# measured on the M5 Pro: 8 frames x 140 = 683 ms/segment, 8 x 70 = 290 ms, 4 x 70 = 158 ms.
# (Candidate for settings: MS_VISION_TOKENS.)
VISION_TOKENS = int(os.environ.get("MS_VISION_TOKENS", "70"))
# Frames per forward pass. Throughput is flat from 32 to 128 frames (~290 ms/segment), but
# peak MPS memory isn't: 32 frames (4 segments) peaks at 3.9 GB, 64 at 5.0 GB, 128 at 7.3 GB.
BATCH_FRAMES = int(os.environ.get("MS_EMBED_BATCH_FRAMES", "32"))
TEXT_BATCH = 32
MIN_AUDIO_SAMPLES = 1_600  # 0.1 s; anything shorter is treated as no audio


@dataclass
class SegmentMedia:
    """One segment's media: frames (T, H, W, 3) uint8 RGB, and 16 kHz mono float32 audio."""

    frames: np.ndarray
    audio: np.ndarray | None = None


_load_lock = threading.Lock()
# One forward pass at a time on the GPU; the API calls us from worker threads.
_run_lock = threading.Lock()
_full = None  # (model, processor)
_text = None  # (model, tokenizer)


def _device_dtype():
    import torch

    if torch.backends.mps.is_available():
        return torch.device("mps"), torch.bfloat16
    if torch.cuda.is_available():
        return torch.device("cuda"), torch.bfloat16
    return torch.device("cpu"), torch.float32


def _load_full():
    global _full, _text
    if _full is not None:
        return _full
    with _load_lock:
        if _full is None:
            from transformers import AutoModel, AutoProcessor

            t = time.time()
            dev, dtype = _device_dtype()
            path = local_path(settings.embed_model)
            processor = AutoProcessor.from_pretrained(path)
            model = AutoModel.from_pretrained(path, dtype=dtype).to(dev).eval()
            _full = (model, processor)
            _text = None  # the full model covers text; drop the smaller copy if we had one
            log.info("EmbeddingGemma 2 (full) loaded on %s in %.1fs", dev, time.time() - t)
    return _full


def _load_text():
    """(model, tokenizer) for text. Reuses the full model when it's loaded."""
    global _text
    if _full is not None:
        return _full[0], _full[1].tokenizer
    if _text is not None:
        return _text
    with _load_lock:
        if _full is not None:
            return _full[0], _full[1].tokenizer
        if _text is None:
            from transformers import AutoModel, AutoTokenizer

            t = time.time()
            dev, dtype = _device_dtype()
            path = local_path(settings.embed_model)
            tok = AutoTokenizer.from_pretrained(path)
            # Same as SentenceTransformer's config_kwargs={"vision_config": None, "audio_config": None}:
            # the encoders are never built and their weights are skipped on load.
            model = AutoModel.from_pretrained(
                path, dtype=dtype, vision_config=None, audio_config=None
            ).to(dev).eval()
            _text = (model, tok)
            log.info("EmbeddingGemma 2 (text-only) loaded on %s in %.1fs", dev, time.time() - t)
    return _text


def _pool(hidden, mask) -> np.ndarray:
    """Mean over real tokens (prompt included, as the model was trained), in fp32, then L2."""
    import torch

    h = hidden.float()
    m = mask.unsqueeze(-1).to(h.dtype)
    e = (h * m).sum(1) / m.sum(1).clamp(min=1.0)
    e = torch.nn.functional.normalize(e, dim=-1)
    return e.cpu().numpy().astype(np.float32)


def _embed_texts(texts: list[str]) -> np.ndarray:
    import torch

    if not texts:
        return np.zeros((0, DIM), dtype=np.float32)
    model, tok = _load_text()
    dev = next(model.parameters()).device
    out = np.zeros((len(texts), DIM), dtype=np.float32)
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))  # less padding per batch
    for s in range(0, len(order), TEXT_BATCH):
        idx = order[s : s + TEXT_BATCH]
        # pad_to_multiple_of keeps MPS from compiling a new kernel set for every query length
        batch = tok([texts[i] for i in idx], return_tensors="pt", padding=True, truncation=True, max_length=2048,
                    pad_to_multiple_of=16)
        batch = {k: v.to(dev) for k, v in batch.items()}
        with _run_lock, torch.inference_mode():
            hidden = model(**batch).last_hidden_state
            out[idx] = _pool(hidden, batch["attention_mask"])
    return out


def embed_queries(texts: list[str]) -> np.ndarray:
    """Search queries -> (N, 768) unit vectors."""
    return _embed_texts([QUERY_PROMPT.format(q=t.strip()) for t in texts])


def embed_documents(texts: list[str], titles: list[str]) -> np.ndarray:
    """Transcript passages -> (N, 768) unit vectors. Empty title -> 'none' (model convention)."""
    titles = list(titles) + [""] * (len(texts) - len(titles))
    return _embed_texts(
        [DOC_PROMPT.format(title=(ti or "none").strip(), text=(tx or "").strip()) for tx, ti in zip(texts, titles)]
    )


def _segment_batches(items: list[SegmentMedia]) -> list[list[int]]:
    """Group segment indices so each forward pass holds about BATCH_FRAMES frames, and
    never mixes segments with and without audio (the prompt differs)."""
    batches: list[list[int]] = []
    cur: list[int] = []
    cur_frames = 0
    cur_audio = None
    for i, it in enumerate(items):
        has_audio = it.audio is not None and len(it.audio) >= MIN_AUDIO_SAMPLES
        n = len(it.frames)
        if cur and (cur_frames + n > BATCH_FRAMES or has_audio != cur_audio):
            batches.append(cur)
            cur, cur_frames = [], 0
        cur.append(i)
        cur_frames += n
        cur_audio = has_audio
    if cur:
        batches.append(cur)
    return batches


def embed_segments(items: list[SegmentMedia], on_progress: Callable[[float], None] | None = None) -> np.ndarray:
    """Each segment's frames + audio -> ONE (768,) vector.

    The input is "<|video|><|audio|>": the frames as one video (no timestamps), then the
    segment's audio. That puts what you see and what you hear in a single embedding that a
    text query can match.
    """
    import torch

    if not items:
        return np.zeros((0, DIM), dtype=np.float32)
    model, processor = _load_full()
    dev = next(model.parameters()).device
    out = np.zeros((len(items), DIM), dtype=np.float32)
    done = 0
    for idx in _segment_batches(items):
        batch = [items[i] for i in idx]
        has_audio = batch[0].audio is not None and len(batch[0].audio) >= MIN_AUDIO_SAMPLES
        kw = dict(
            text=["<|video|><|audio|>" if has_audio else "<|video|>"] * len(batch),
            videos=[np.ascontiguousarray(b.frames) for b in batch],
            return_tensors="pt",
            padding=True,
            videos_kwargs={"do_sample_frames": False, "max_soft_tokens": VISION_TOKENS, "return_metadata": False},
        )
        if has_audio:
            kw["audio"] = [b.audio.astype(np.float32, copy=False) for b in batch]
        inputs = processor(**kw)
        inputs.pop("num_soft_tokens_per_video", None)
        inputs = {k: (v.to(dev) if hasattr(v, "to") else v) for k, v in inputs.items()}
        with _run_lock, torch.inference_mode():
            hidden = model(**inputs).last_hidden_state
            out[idx] = _pool(hidden, inputs["attention_mask"])
        done += len(idx)
        if on_progress:
            on_progress(done / len(items))
    return out


def warmup() -> None:
    """Load the full model and run one tiny text + media pass so kernels are compiled."""
    _load_full()
    embed_queries(["warmup"])
    frames = np.zeros((2, 252, 448, 3), dtype=np.uint8)
    embed_segments([SegmentMedia(frames=frames, audio=np.zeros(16_000, dtype=np.float32))])
    from .. import gpu

    gpu.release_caches()


def warmup_text() -> None:
    """API process: load only the text path (no vision/audio encoders)."""
    embed_queries(["warmup"])
