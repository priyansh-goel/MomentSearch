"""One-time cleanup: re-join transcript payloads written before join_words existed ("0 -60" -> "0-60").

    uv run python scripts/fix_transcripts.py

Only the stored transcript text changes. BM25 tokens are identical either way (the tokenizer
splits on hyphens), so no vectors need recomputing.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from momentsearch.config import settings  # noqa: E402
from momentsearch.engine import vectors  # noqa: E402
from momentsearch.engine.indexer import join_words  # noqa: E402

c = vectors.client()
offset, fixed, seen = None, 0, 0
while True:
    pts, offset = c.scroll(settings.qdrant_collection, limit=512, offset=offset, with_payload=["transcript"], with_vectors=False)
    for p in pts:
        seen += 1
        old = (p.payload or {}).get("transcript") or ""
        new = join_words(old.split(" "))
        if new != old:
            c.set_payload(settings.qdrant_collection, payload={"transcript": new}, points=[p.id], wait=False)
            fixed += 1
    if offset is None:
        break
print(f"checked {seen} segments, fixed {fixed}")
