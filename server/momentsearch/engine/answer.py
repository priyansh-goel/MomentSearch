"""Cited answers from retrieved moments.

Backends (settings.answer_backend):
- "mlx": Qwen3.5-9B (4-bit) via mlx-vlm. Each moment goes in as a few frames plus its
  transcript; the model answers only from those clips and cites them as [n].
- "extractive": no LLM. Picks the transcript sentences that best match the question and
  cites them. Instant, always available, and the automatic fallback if MLX can't load.

stream_answer() never raises: failures become {"type": "error"} events. If the MLX path
fails before its first token, we fall back to extractive so the user still gets an answer.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Iterator

from .. import db
from ..config import settings
from . import media
from .hub import local_path

log = logging.getLogger(__name__)

TEMPERATURE = 0.2
MAX_TRANSCRIPT_CHARS = 700  # per moment; plenty for 8-24 s of speech

SYSTEM_PROMPT = """You answer questions about videos using ONLY the numbered clips you are given. Each clip starts with its number in square brackets, like [2], then a few frames and its transcript.

Rules:
- Use only what the clips show or say. Never add outside knowledge.
- End every sentence with the number of the clip it came from, like [2]. If a sentence uses two clips, cite both, like [1][3].
- Cite the clip a fact actually came from. Before you write [n], check that clip [n] says or shows it.
- Clips can come from different videos about different products. Never move a fact from one product's clip onto another product.
- Skip clips that have nothing to do with the question.
- If the clips don't contain the answer, say so plainly in one sentence, then mention the closest clip.
- Answer in the same language as the question.
- Write like a person who watched the videos: say what happens or what was said. Don't write "according to clip 1" or "the transcript says"; the [n] already shows the source.
- Keep exact numbers exact, and keep the speaker's hedges: if they say a figure is claimed, rumored, or not yet verified, say that too.
- Keep it short: 2 to 5 sentences. No headings, no lists, no preamble.

The shape of a good answer (made-up clips, not yours):
The host says the battery lasted two full days of heavy use [2]. The hinge cover snaps shut with magnets [4]. He calls it the best fold he's tried this year [1][4]."""

_load_lock = threading.Lock()
_gen_lock = threading.Lock()  # one generation at a time per process (MLX + GPU memory)
_mlx = None  # (model, processor)
_mlx_error: str | None = None
_mlx_failed_at = 0.0
RETRY_LOAD_S = 60.0  # after a failed load, use extractive for a minute instead of retrying per request


# ---------------------------------------------------------------- shared helpers


def _mmss(s: float) -> str:
    s = int(round(s))
    return f"{s // 60}:{s % 60:02d}"


KEEP_WARM_S = 15.0


def _keep_warm(model) -> None:
    """Keep the answer model's weights in RAM while nobody is asking.

    mx.set_wired_limit doesn't hold here: about 25 s after the GPU last touched them, macOS unwires
    MLX's buffers, and when the indexer then needs 4-11 GB it compresses and swaps the idle weights.
    The next question pages all ~5.5 GB back in, so its first words take ~12 s instead of ~3 s.
    Reading every weight every 15 s (~15 ms of GPU) keeps them among the most recently used pages,
    so macOS evicts something else. Skips a beat while an answer is generating.
    """
    try:
        import mlx.core as mx
        from mlx.utils import tree_flatten

        if not mx.metal.is_available():
            return
        weights = [x for _, x in tree_flatten(model.parameters()) if isinstance(x, mx.array)]
    except Exception as e:  # noqa: BLE001 - an optimization, never a reason to fail
        log.warning("answer model keep-warm is off: %s", e)
        return

    def run() -> None:
        first = True
        while True:
            time.sleep(KEEP_WARM_S)
            if not _gen_lock.acquire(blocking=False):
                continue
            try:
                t = time.perf_counter()
                mx.eval([w.sum() for w in weights])
                if first:
                    log.info("keep-warm pass took %.0f ms", (time.perf_counter() - t) * 1000)
                    first = False
            except Exception:  # noqa: BLE001
                log.debug("keep-warm pass failed", exc_info=True)
            finally:
                _gen_lock.release()

    threading.Thread(target=run, name="answer-keep-warm", daemon=True).start()
    log.info("answer model keep-warm on (%.1f GB, every %.0f s)", sum(w.nbytes for w in weights) / 2**30, KEEP_WARM_S)


def _citations(text: str, valid: set[int]) -> list[int]:
    seen: list[int] = []
    for group in re.findall(r"\[([\d,\s]+)\]", text):
        for x in re.findall(r"\d+", group):
            n = int(x)
            if n in valid and n not in seen:
                seen.append(n)
    return seen


_WORD = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")
_STOP = set("""a an and are as at be but by can for from has have he her his how i if in into is it its just
like more most not of on or our she so than that the their them then there these they this to too very was
we were what when which who will with would you your about also clip clips video videos says said shows""".split())


def _words(text: str) -> set[str]:
    return {w for w in _WORD.findall((text or "").lower()) if len(w) > 2 and w not in _STOP}


def backfill_citations(text: str, moments: list[dict], transcripts: dict[int, str], min_overlap: float = 0.4) -> str:
    """Give an uncited sentence the clip it plainly came from.

    A small model sometimes drops the [n]. For each sentence with no citation, find the clip
    whose title + transcript shares the most content words with it; cite it only when that
    clip covers at least `min_overlap` of the sentence's words and clearly beats the runner-up.
    Sentences that match nothing (like "the clips don't say") stay as they are.
    """
    if not text or not moments:
        return text
    bags = {int(m["n"]): _words(f'{m.get("title", "")} {transcripts.get(int(m["n"])) or m.get("transcript") or ""}')
            for m in moments}
    parts = re.split(r"(?<=[.!?])(\s+)", text)
    out = []
    for part in parts:
        if not part.strip() or re.search(r"\[\d+\]", part):
            out.append(part)
            continue
        words = _words(part)
        if len(words) < 3:
            out.append(part)
            continue
        scored = sorted(((len(words & bag) / len(words), n) for n, bag in bags.items()), reverse=True)
        best, n = scored[0]
        runner = scored[1][0] if len(scored) > 1 else 0.0
        if best >= min_overlap and best - runner >= 0.1:
            m = re.match(r"^(.*?)([.!?]*)$", part, re.S)
            part = f"{m.group(1).rstrip()} [{n}]{m.group(2)}"
        out.append(part)
    return "".join(out)


def _media_paths(video_ids: list[str]) -> dict[str, Path]:
    if not video_ids:
        return {}
    rows = db.all_(
        f"SELECT id, media_path FROM videos WHERE id IN ({','.join('?' * len(video_ids))})", tuple(video_ids)
    )
    return {r["id"]: Path(r["media_path"]) for r in rows if r["media_path"]}


def _full_transcripts(moments: list[dict]) -> dict[int, str]:
    """The moments carry a trimmed snippet; fetch each moment's full segment transcripts from
    Qdrant (one call). Falls back to the snippet if Qdrant is unavailable."""
    out = {m["n"]: m.get("transcript") or "" for m in moments}
    ids = [sid for m in moments for sid in (m.get("segment_ids") or [])]
    if not ids:
        return out
    try:
        from . import vectors

        pts = vectors.client().retrieve(settings.qdrant_collection, ids=ids, with_payload=["transcript", "start_s"])
        by_id = {str(p.id): p.payload or {} for p in pts}
        for m in moments:
            segs = sorted((by_id[s] for s in m.get("segment_ids") or [] if s in by_id),
                          key=lambda p: float(p.get("start_s", 0)))
            text = " ".join((p.get("transcript") or "") for p in segs).strip()
            if text:
                out[m["n"]] = text
    except Exception:  # noqa: BLE001
        log.debug("full transcript fetch failed; using snippets", exc_info=True)
    return {n: (t[:MAX_TRANSCRIPT_CHARS] + " ...") if len(t) > MAX_TRANSCRIPT_CHARS else t for n, t in out.items()}


# ---------------------------------------------------------------- MLX (Qwen3.5)


def _load_mlx():
    global _mlx, _mlx_error, _mlx_failed_at
    if _mlx is not None:
        return _mlx
    if _mlx_error and time.time() - _mlx_failed_at < RETRY_LOAD_S:
        raise RuntimeError(f"answer model unavailable: {_mlx_error}")
    with _load_lock:
        if _mlx is None:
            from mlx_vlm import load

            t = time.time()
            try:
                model, processor = load(local_path(settings.answer_model))
            except Exception as e:
                _mlx_error = f"{type(e).__name__}: {e}"
                _mlx_failed_at = time.time()
                raise
            _mlx = (model, processor)
            _mlx_error = None
            log.info("answer model %s loaded in %.1fs", settings.answer_model, time.time() - t)
            _keep_warm(model)
    return _mlx


def _frames_for(moments: list[dict]) -> dict[int, list]:
    """A few evenly spaced frames per moment, grabbed in parallel (one ffmpeg each)."""
    from PIL import Image

    n = max(0, settings.answer_frames_per_moment)
    if n == 0:
        return {m["n"]: [] for m in moments}
    paths = _media_paths(list({m["video_id"] for m in moments}))

    def grab(m: dict) -> tuple[int, list]:
        src = paths.get(m["video_id"])
        if src is None or not src.exists():
            return m["n"], []
        try:
            frames = media.grab_frames(src, float(m["start_s"]), float(m["end_s"]), n, settings.answer_frame_px)
            return m["n"], [Image.fromarray(f) for f in frames]
        except Exception:  # noqa: BLE001 - an answer without frames still works from transcripts
            log.warning("frame grab failed for %s", m["video_id"], exc_info=True)
            return m["n"], []

    with ThreadPoolExecutor(max_workers=min(8, len(moments) or 1)) as ex:
        return dict(ex.map(grab, moments))


def _build_messages(question: str, moments: list[dict], frames: dict[int, list],
                    transcripts: dict[int, str]) -> tuple[list[dict], list]:
    content: list[dict] = []
    images: list = []
    for m in moments:
        head = f'[{m["n"]}] "{m.get("title") or "video"}"'
        if m.get("channel"):
            head += f' by {m["channel"]}'
        head += f', {_mmss(m["start_s"])} to {_mmss(m["end_s"])}.'
        content.append({"type": "text", "text": head + f"\nFrames of [{m['n']}]:"})
        for img in frames.get(m["n"], []):
            content.append({"type": "image"})
            images.append(img)
        if m.get("observation"):
            content.append({"type":"text","text":f'Indexed visual observation for [{m["n"]}]: {m["observation"]}'})
        t = transcripts.get(m["n"]) or "(no speech)"
        content.append({"type": "text", "text": f'\nTranscript of [{m["n"]}]: "{t}"\n\n'})
    content.append({"type": "text", "text": f"Question: {question}\nAnswer in 2 to 5 sentences. End each sentence with the [n] of the clip it came from."})
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": content}], images


class _ThinkFilter:
    """Drops any <think>...</think> block from a token stream (thinking is disabled in the
    template, but don't trust the model to always comply)."""

    def __init__(self):
        self.buf = ""
        self.inside = False

    def feed(self, s: str) -> str:
        self.buf += s
        out = ""
        while self.buf:
            if self.inside:
                i = self.buf.find("</think>")
                if i < 0:
                    self.buf = self.buf[-8:]  # keep a tail in case the tag is split
                    return out
                self.buf = self.buf[i + len("</think>"):]
                self.inside = False
            else:
                i = self.buf.find("<think>")
                if i < 0:
                    # Hold back a possible partial "<think" at the end.
                    j = self.buf.rfind("<")
                    if j >= 0 and "<think>".startswith(self.buf[j:]):
                        out += self.buf[:j]
                        self.buf = self.buf[j:]
                    else:
                        out += self.buf
                        self.buf = ""
                    return out
                out += self.buf[:i]
                self.buf = self.buf[i + len("<think>"):]
                self.inside = True
        return out

    def flush(self) -> str:
        out = "" if self.inside else self.buf
        self.buf = ""
        return out


def _stream_mlx(question: str, moments: list[dict], cancel: threading.Event, t0: float) -> Iterator[dict]:
    from mlx_vlm import stream_generate

    model, processor = _load_mlx()
    t_prep = time.perf_counter()
    with ThreadPoolExecutor(max_workers=2) as ex:
        f_frames = ex.submit(_frames_for, moments)
        f_text = ex.submit(_full_transcripts, moments)
        frames, transcripts = f_frames.result(), f_text.result()
    messages, images = _build_messages(question, moments, frames, transcripts)
    prompt = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True,
                                           enable_thinking=False)
    prep_ms = int((time.perf_counter() - t_prep) * 1000)

    full = ""
    first_ms = None
    stats = {}
    filt = _ThinkFilter()
    from .. import gpu

    with _gen_lock, gpu.answering():
        gen = stream_generate(
            model, processor, prompt,
            image=images or None,
            max_tokens=settings.answer_max_tokens,
            temperature=TEMPERATURE,
            top_p=0.9,
            repetition_penalty=1.05,
            enable_thinking=False,
            skip_special_tokens=True,
        )
        try:
            for r in gen:
                if cancel.is_set():
                    return  # the caller records the cancellation; nothing else to send
                piece = filt.feed(r.text or "")
                stats = {"prompt_tokens": r.prompt_tokens, "prompt_tps": r.prompt_tps,
                         "generation_tps": r.generation_tps, "generation_tokens": r.generation_tokens}
                if not piece:
                    continue
                if first_ms is None:
                    piece = piece.lstrip()
                    if not piece:
                        continue
                    first_ms = int((time.perf_counter() - t0) * 1000)
                full += piece
                yield {"type": "delta", "text": piece}
        finally:
            gen.close()
            _drop_cached_buffers()
    tail = filt.flush()
    if tail:
        full += tail
        yield {"type": "delta", "text": tail}
    full = backfill_citations(full.strip(), moments, transcripts)
    log.info("answer: %d images, prep %d ms, prompt %s tok @ %.0f tok/s, gen %s tok @ %.1f tok/s, first token %s ms",
             len(images), prep_ms, stats.get("prompt_tokens"), stats.get("prompt_tps", 0),
             stats.get("generation_tokens"), stats.get("generation_tps", 0), first_ms)
    yield {
        "type": "done",
        "text": full,
        "citations": _citations(full, {m["n"] for m in moments}),
        "model": settings.answer_model,
        "first_token_ms": first_ms if first_ms is not None else int((time.perf_counter() - t0) * 1000),
        "total_ms": int((time.perf_counter() - t0) * 1000),
        "prompt_tokens": stats.get("prompt_tokens"),
        "images": len(images),
    }


# ---------------------------------------------------------------- extractive fallback


def _sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?।])\s+", " ".join((text or "").split()))
    return [p.strip() for p in parts if len(p.strip()) > 3]


def _stream_extractive(question: str, moments: list[dict], cancel: threading.Event, t0: float) -> Iterator[dict]:
    from .vectors import tokenize

    hindi = bool(re.search(r"[ऀ-ॿ]", question))
    qterms = set(tokenize(question))
    transcripts = _full_transcripts(moments)
    picks: list[tuple[float, int, str]] = []
    for rank, m in enumerate(moments):
        best, best_score = None, 0.0
        for s in _sentences(transcripts.get(m["n"], "")):
            overlap = len(qterms & set(tokenize(s)))
            score = overlap + (0.3 if overlap else 0.0) / (rank + 1)
            if score > best_score:
                best, best_score = s, score
        if best:
            picks.append((best_score, m["n"], best))
    picks.sort(key=lambda x: -x[0])
    picks = sorted(picks[:3], key=lambda x: x[1])

    if picks:
        lead = "क्लिप्स में यह कहा गया है:" if hindi else "Here's what the clips say:"
        body = " ".join(f'"{s.rstrip(".")}" [{n}].' for _, n, s in picks)
        text = f"{lead} {body}"
    else:
        m = moments[0]
        if hindi:
            text = (f'इन क्लिप्स में इसका सीधा जवाब नहीं है। सबसे करीबी क्लिप [{m["n"]}] है, '
                    f'"{m.get("title", "")}" में {_mmss(m["start_s"])} पर।')
        else:
            text = (f"The clips don't directly answer this. The closest match is [{m['n']}], "
                    f'"{m.get("title", "")}" at {_mmss(m["start_s"])}.')

    first_ms = None
    out = ""
    for i, w in enumerate(text.split(" ")):
        if cancel.is_set():
            return
        piece = w if i == 0 else " " + w
        if first_ms is None:
            first_ms = int((time.perf_counter() - t0) * 1000)
        out += piece
        yield {"type": "delta", "text": piece}
    yield {
        "type": "done",
        "text": out,
        "citations": _citations(out, {m["n"] for m in moments}),
        "model": "extractive",
        "first_token_ms": first_ms or 0,
        "total_ms": int((time.perf_counter() - t0) * 1000),
    }


# ---------------------------------------------------------------- public API


def stream_answer(question: str, moments: list[dict], cancel: threading.Event) -> Iterator[dict]:
    """Yields {"type":"delta","text"} ... then {"type":"done","text","citations","model",
    "first_token_ms","total_ms"}, or {"type":"error","message"}. Never raises."""
    t0 = time.perf_counter()
    try:
        moments = [m for m in (moments or [])][: settings.answer_max_moments]
        if not moments:
            yield {"type": "error", "message": "No clips to answer from."}
            return
        backend = (settings.answer_backend or "mlx").lower()
        if backend == "mlx":
            started = False
            try:
                for ev in _stream_mlx(question, moments, cancel, t0):
                    started = started or ev["type"] == "delta"
                    yield ev
                return
            except Exception as e:  # noqa: BLE001
                log.exception("MLX answer failed")
                if started:
                    yield {"type": "error", "message": "The answer model stopped partway. You weren't charged for it."}
                    return
                log.warning("falling back to the extractive answer (%s)", e)
        yield from _stream_extractive(question, moments, cancel, t0)
    except Exception as e:  # noqa: BLE001 - the contract is: never raise mid-stream
        log.exception("answer failed")
        yield {"type": "error", "message": f"The answer failed: {type(e).__name__}"}


def _drop_cached_buffers() -> None:
    """Hand MLX's cache of spent prefill buffers back after each answer. Idle, they'd be swapped out
    under memory pressure and paged back in by the next prefill; fresh pages are cheaper. Weights
    aren't affected (see _keep_warm)."""
    try:
        import mlx.core as mx

        freed = mx.get_cache_memory()
        mx.clear_cache()
        log.debug("freed %.2f GB of cached MLX buffers", freed / 1e9)
    except Exception:  # noqa: BLE001
        log.debug("couldn't clear the MLX cache", exc_info=True)


class _ObjectEnd:
    """Watches streamed text and reports when the first top-level JSON object has closed."""

    def __init__(self):
        self.depth, self.quoted, self.escaped, self.started, self.done = 0, False, False, False, False

    def feed(self, text: str) -> bool:
        for ch in text:
            if self.done:
                break
            if self.quoted:
                if self.escaped:
                    self.escaped = False
                elif ch == "\\":
                    self.escaped = True
                elif ch == '"':
                    self.quoted = False
            elif ch == '"' and self.started:
                self.quoted = True
            elif ch in "{[":
                self.started = self.started or ch == "{"
                self.depth += self.started
            elif ch in "}]" and self.started:
                self.depth -= 1
                self.done = self.depth == 0
        return self.done


def _decode_object(text: str) -> dict:
    """Decode the model's JSON object. If generation stopped early, keep every complete value it wrote:
    drop an unfinished string (and its key), then close the open brackets."""
    try:
        return json.JSONDecoder().raw_decode(text)[0]
    except json.JSONDecodeError:
        pass

    def scan(t):
        stack, opened, escaped = [], None, False
        for i, ch in enumerate(t):
            if opened is not None:
                if escaped:
                    escaped = False
                elif ch == "\\":
                    escaped = True
                elif ch == '"':
                    opened = None
            elif ch == '"':
                opened = i
            elif ch in "{[":
                stack.append("}" if ch == "{" else "]")
            elif ch in "}]" and stack:
                stack.pop()
        return stack, opened

    stack, opened = scan(text)
    if opened is not None:
        # Drop the unfinished string, and its key if it was a value, then any dangling comma.
        text = re.sub(r',?\s*"[^"]*"\s*:\s*$', "", text[:opened].rstrip()).rstrip().rstrip(",")
        stack, opened = scan(text)
    if not stack:
        raise json.JSONDecodeError("Model reply has no open structure to close", text, len(text))
    return json.loads(text + "".join(reversed(stack)))


def screen_passages(instructions: str, packet: dict, cancel: threading.Event | None = None) -> list:
    """Select cited evidence from a bounded packet using the same local model as Ask."""
    from mlx_vlm import stream_generate
    from .. import gpu

    model, processor = _load_mlx()
    messages = [
        {"role": "system", "content": instructions},
        {"role": "user", "content": json.dumps(packet, ensure_ascii=False)},
    ]
    prompt = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    parts = []
    with _gen_lock, gpu.answering():
        if cancel and cancel.is_set():
            raise InterruptedError("Search cancelled")
        stream = stream_generate(model, processor, prompt, max_tokens=1500, temperature=0.0,
                                 enable_thinking=False, skip_special_tokens=True)
        closed = _ObjectEnd()
        try:
            for token in stream:
                if cancel and cancel.is_set():
                    raise InterruptedError("Search cancelled")
                parts.append(token.text or "")
                # The reply is one JSON object; anything after it closes is repetition.
                if closed.feed(token.text or ""):
                    break
        finally:
            stream.close()
            _drop_cached_buffers()
    text = "".join(parts).strip()
    result = _decode_object(text[text.index("{"):])
    items = result["items"]
    if not isinstance(items, list):
        raise ValueError("Expected an array of findings")
    return items


def warmup() -> None:
    """Load Qwen3.5 and run one generation with a real-size prompt (5 clips x frames +
    transcripts), so Metal kernels for those shapes are compiled before the first question.
    Without this the first answer's prefill runs ~40% slower. No-op for "extractive".
    Never raises: answers fall back to extractive if MLX can't load."""
    if (settings.answer_backend or "mlx").lower() != "mlx":
        return
    try:
        from mlx_vlm import stream_generate
        from PIL import Image

        model, processor = _load_mlx()
        n = settings.answer_max_moments
        fake = [{"n": i + 1, "title": "Warmup", "channel": "", "start_s": 0.0, "end_s": 8.0} for i in range(n)]
        w = settings.answer_frame_px
        img = Image.new("RGB", (w, w * 9 // 16), (110, 120, 130))
        frames = {m["n"]: [img] * settings.answer_frames_per_moment for m in fake}
        text = {m["n"]: "this is a short warmup transcript about a video " * 6 for m in fake}
        messages, images = _build_messages("What is this?", fake, frames, text)
        prompt = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True,
                                               enable_thinking=False)
        with _gen_lock:
            for _ in stream_generate(model, processor, prompt, image=images or None, max_tokens=2, temperature=0.0):
                pass
            _drop_cached_buffers()
    except Exception:  # noqa: BLE001
        log.exception("answer warmup failed; answers will use the extractive fallback until it loads")


def status() -> dict:
    """For a health endpoint: which backend is live and why MLX isn't, if it isn't."""
    return {"backend": settings.answer_backend, "mlx_loaded": _mlx is not None, "mlx_error": _mlx_error}


def describe_alert_frames(video_id: str, end_s: float, cancel=None) -> str:
    """Observe the saved clip independently of the watch rule that triggered it."""
    instruction = ("Describe the visible setting, objects and actions for a shift supervisor in one short sentence. "
                   "Say when an object or action is unclear. Use only what the images show. "
                   "Do not identify people or infer intent, permission, a crime or a policy violation.")
    return describe_range(video_id, 0, end_s, instruction, cancel)


def describe_range(video_id: str, start_s: float, end_s: float, instruction: str, cancel=None) -> str:
    """Describe the actual sampled frames at the cited range."""
    if settings.answer_backend != "mlx":
        return ""
    from mlx_vlm import stream_generate
    from .. import gpu

    frames = _frames_for([{"n": 1, "video_id": video_id, "start_s": start_s, "end_s": end_s}])[1]
    if not frames:
        return ""
    model, processor = _load_mlx()
    content = [{"type":"image"} for _ in frames] + [{"type":"text","text":instruction}]
    prompt = processor.apply_chat_template([{"role":"user","content":content}], tokenize=False,
                                           add_generation_prompt=True, enable_thinking=False)
    parts = []
    with _gen_lock, gpu.answering():
        stream = stream_generate(model, processor, prompt, image=frames, max_tokens=85,
                                 temperature=0.0, enable_thinking=False, skip_special_tokens=True)
        closed = _ObjectEnd()
        try:
            for token in stream:
                if cancel and cancel.is_set():
                    raise InterruptedError("Search cancelled")
                parts.append(token.text or "")
                # The reply is one JSON object; anything after it closes is repetition.
                if closed.feed(token.text or ""):
                    break
        finally:
            stream.close()
            _drop_cached_buffers()
    return " ".join("".join(parts).split())[:550]
