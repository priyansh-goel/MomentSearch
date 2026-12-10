"""Qdrant: one `segments` collection shared by every account (tenant key = account_id).

Each point is one 8 s segment with three retrieval signals:
- `moment`: dense, EmbeddingGemma 2 of the segment's frames + audio
- `speech`: dense, EmbeddingGemma 2 of the segment's transcript (+ context)
- `bm25`:   sparse, keyword weights we compute here; Qdrant applies IDF (modifier=IDF)

Sparse vectors are built client-side (tokenize, hash, BM25 TF weights) so we don't
depend on server-side inference models being available offline.
"""

from __future__ import annotations

import logging
import re
import threading
import uuid
import zlib
from collections import Counter

from ..config import settings

log = logging.getLogger(__name__)

DIM = 768
# Fixed namespace so point IDs are stable: uuid5(NS, "{video_id}:{segment_index}").
# Re-indexing a video overwrites its points instead of duplicating them.
POINT_NS = uuid.UUID("6f1d6c1e-6b0e-4b8a-9a43-5d1f6b1c2a77")

# BM25 document-side constants. AVG_DOC_LEN ~ content words in 8 s of speech.
BM25_K1 = 1.2
BM25_B = 0.75
AVG_DOC_LEN = 16.0

_client = None
_client_lock = threading.Lock()
_ensured = False


def client():
    global _client
    if _client is None:
        with _client_lock:
            if _client is None:
                from qdrant_client import QdrantClient

                _client = QdrantClient(url=settings.qdrant_url, timeout=30, check_compatibility=False)
    return _client


def point_id(video_id: str, segment_index: int) -> str:
    return str(uuid.uuid5(POINT_NS, f"{video_id}:{segment_index}"))


# ---------------------------------------------------------------- BM25 sparse vectors

# Words (any script) plus Indic combining marks, which Python's \w doesn't cover:
# without them, Hindi words split at every vowel sign.
# Ranges: U+0900-U+0DFF (Devanagari through Sinhala), U+0300-U+036F (combining accents).
# Internal apostrophes stay in the token ("what's", "don't") so they don't leave stray letters.
_TOKEN = re.compile("[\\wऀ-෿̀-ͯ]+(?:['’]\\w+)*", re.UNICODE)
_STOP = set(
    """a an and are as at be but by can could did do does doing for from had has have he her hers him his how i if in
    into is it its it's just me my no not of on or our she so than that the their them then there these they this those
    to too us was we were what when where which while who whom why will with would you your yours about also really
    like gonna yeah okay ok um uh oh get got go going thing things think one lot very much more some any
    don't doesn't didn't isn't i'm i've i'll you're we're they're that's there's let's can't won't
    है हैं का की के में और को से यह ये वो वह तो ना कि भी था थी थे पर एक हम आप मैं""".split()
)


def _stem(tok: str) -> str:
    """Tiny English plural folding so 'glasses'/'glass', 'specs'/'spec' meet. Leaves other scripts alone."""
    if not tok.isascii() or len(tok) <= 3:
        return tok
    if tok.endswith("ies") and len(tok) > 4:
        return tok[:-3] + "y"
    if tok.endswith("sses"):
        return tok[:-2]
    if tok.endswith("s") and not tok.endswith(("ss", "us", "is")):
        return tok[:-1]
    return tok


# A few concept folds that BM25 can't learn: people ask "price", videos say "$50" or "costs".
# Applied to documents and queries alike, as an extra token (the original stays too).
_SYN = {"cost": "price", "priced": "price", "pricing": "price", "dollar": "price", "buck": "price",
        "rupee": "price", "usd": "price", "inr": "price", "कीमत": "price", "दाम": "price"}
_CURRENCY = re.compile(r"[$₹€£]\s?\d|\b(?:rs\.?|inr)\s?\d", re.IGNORECASE)


def tokenize(text: str) -> list[str]:
    toks = ["price"] if _CURRENCY.search(text or "") else []
    for t in _TOKEN.findall((text or "").lower()):
        t = t.strip("_").replace("\u2019", "'")
        if t.endswith("'s"):
            t = t[:-2]
        if not t or t in _STOP or (len(t) == 1 and t.isascii()):
            continue
        t = _stem(t)
        toks.append(t)
        if t in _SYN:
            toks.append(_SYN[t])
    return toks


def _hash(tok: str) -> int:
    return zlib.crc32(tok.encode("utf-8"))  # stable across processes, unlike hash()


def bm25_sparse(text: str, query: bool = False):
    """Sparse vector for `text`. Documents get BM25 TF saturation; queries get 1.0 per term.
    Qdrant multiplies by IDF at query time (collection configured with modifier=IDF)."""
    from qdrant_client import models

    toks = tokenize(text)
    if not toks:
        return models.SparseVector(indices=[], values=[])
    tf = Counter(toks)
    weights: dict[int, float] = {}
    dl = len(toks)
    for tok, n in tf.items():
        if query:
            w = 1.0
        else:
            w = n * (BM25_K1 + 1) / (n + BM25_K1 * (1 - BM25_B + BM25_B * dl / AVG_DOC_LEN))
        h = _hash(tok)
        weights[h] = weights.get(h, 0.0) + w  # merge the (rare) hash collisions
    idx = sorted(weights)
    return models.SparseVector(indices=idx, values=[weights[i] for i in idx])


# ---------------------------------------------------------------- collection


def ensure_collection() -> None:
    """Create the collection and payload indexes if missing. Safe to call often."""
    global _ensured
    if _ensured:
        return
    from qdrant_client import models

    c = client()
    name = settings.qdrant_collection
    if not c.collection_exists(name):
        c.create_collection(
            name,
            vectors_config={
                "moment": models.VectorParams(size=DIM, distance=models.Distance.COSINE),
                "speech": models.VectorParams(size=DIM, distance=models.Distance.COSINE),
            },
            sparse_vectors_config={"bm25": models.SparseVectorParams(modifier=models.Modifier.IDF)},
        )
        log.info("created Qdrant collection %s", name)
    have = set((c.get_collection(name).payload_schema or {}).keys())
    want = {
        "account_id": models.KeywordIndexParams(type=models.KeywordIndexType.KEYWORD, is_tenant=True),
        "index_id": models.KeywordIndexParams(type=models.KeywordIndexType.KEYWORD),
        "video_id": models.KeywordIndexParams(type=models.KeywordIndexType.KEYWORD),
        "start_s": models.PayloadSchemaType.FLOAT,
        "end_s": models.PayloadSchemaType.FLOAT,
    }
    for field, schema in want.items():
        if field not in have:
            c.create_payload_index(name, field_name=field, field_schema=schema, wait=True)
    if "transcript" not in have:
        try:
            schema = models.TextIndexParams(type=models.TextIndexType.TEXT, tokenizer=models.TokenizerType.MULTILINGUAL,
                                            lowercase=True)
            c.create_payload_index(name, field_name="transcript", field_schema=schema, wait=True)
        except Exception:  # noqa: BLE001 - older/limited builds lack the multilingual tokenizer
            schema = models.TextIndexParams(type=models.TextIndexType.TEXT, tokenizer=models.TokenizerType.WORD,
                                            lowercase=True)
            c.create_payload_index(name, field_name="transcript", field_schema=schema, wait=True)
    _ensured = True


def upsert_segments(points: list[dict], on_progress=None) -> None:
    """points: [{"id", "moment": [768], "speech": [768] (optional), "bm25": SparseVector, "payload": {...}}]

    `speech` may be missing (a silent segment): Qdrant allows a named vector to be absent,
    which keeps silent segments out of speech search instead of matching on the title alone.
    """
    from qdrant_client import models

    ensure_collection()
    step = 128
    for s in range(0, len(points), step):
        chunk = []
        for p in points[s : s + step]:
            vec = {"moment": [float(x) for x in p["moment"]], "bm25": p["bm25"]}
            if p.get("speech") is not None:
                vec["speech"] = [float(x) for x in p["speech"]]
            chunk.append(models.PointStruct(id=p["id"], vector=vec, payload=p["payload"]))
        client().upsert(settings.qdrant_collection, points=chunk, wait=True)
        if on_progress:
            on_progress(min(1.0, (s + step) / len(points)))


def _video_filter(video_id: str):
    from qdrant_client import models

    return models.Filter(must=[models.FieldCondition(key="video_id", match=models.MatchValue(value=video_id))])


def delete_video(video_id: str) -> None:
    from qdrant_client import models

    ensure_collection()
    client().delete(settings.qdrant_collection, points_selector=models.FilterSelector(filter=_video_filter(video_id)),
                    wait=True)


def video_segments(video_id: str) -> list[dict]:
    """A video's segments in time order: [{start_s, end_s, transcript, thumbnail_url}].
    The Library detail page shows this as the transcript."""
    ensure_collection()
    out: list[dict] = []
    offset = None
    while True:
        pts, offset = client().scroll(
            settings.qdrant_collection,
            scroll_filter=_video_filter(video_id),
            limit=256,
            offset=offset,
            with_payload=["start_s", "end_s", "transcript", "thumb_path"],
            with_vectors=False,
        )
        for p in pts:
            pl = p.payload or {}
            start = float(pl.get("start_s", 0.0))
            out.append({
                "start_s": start,
                "end_s": float(pl.get("end_s", start)),
                "transcript": pl.get("transcript") or "",
                "thumbnail_url": thumb_url(video_id, start),
            })
        if offset is None:
            break
    out.sort(key=lambda s: s["start_s"])
    return out


def thumb_url(video_id: str, start_s: float) -> str:
    return f"/thumbs/{video_id}/{int(round(start_s * 1000))}.jpg"
