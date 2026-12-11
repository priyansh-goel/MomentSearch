"""Index the reviewed original pages of public filings and property guides with their source text."""

import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx
import pypdfium2 as pdfium

from momentsearch import workspaces as ws
from momentsearch.config import settings


def document_sources(slug, *, cached_only=False):
    directory = settings.data_dir / "company-staging/filings"
    directory.mkdir(parents=True, exist_ok=True)
    catalog = ws.ASSETS / "documents.json"
    if not catalog.is_file():
        return
    for spec in json.loads(catalog.read_text()):
        if spec["company"] != slug:
            continue
        target = directory / (spec["cache_key"] + ".pdf")
        if (
            not target.is_file()
            or hashlib.sha256(target.read_bytes()).hexdigest() != spec["sha256"]
        ):
            if cached_only:
                raise FileNotFoundError(
                    f"Cache the published edition of {spec['title']} first."
                )
            r = httpx.get(spec["url"], follow_redirects=True, timeout=60)
            r.raise_for_status()
            if hashlib.sha256(r.content).hexdigest() != spec["sha256"]:
                raise ValueError(
                    f"The publisher edition changed for {spec['title']}. Recheck the cited pages."
                )
            with NamedTemporaryFile(dir=directory, delete=False) as f:
                f.write(r.content)
            Path(f.name).replace(target)
        moments = []
        with pdfium.PdfDocument(target) as document:
            for m in spec["pages"]:
                n = m["page"]
                page = document[n - 1]
                text = page.get_textpage()
                page_text = " ".join(text.get_text_bounded().split())
                dest = settings.data_dir / "workspace-pages" / spec["id"] / f"{n}.jpg"
                if not dest.exists():
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    scale = min(2.4, 1560 / max(page.get_size()))
                    page.render(scale=scale).to_pil().convert("RGB").save(
                        dest, quality=88
                    )
                text.close()
                page.close()
                facts = {"channel": m["channel"]} if m.get("channel") else {}
                moments.append(
                    {
                        **m,
                        "at": n,
                        "page_image": str(dest),
                        "page_text": page_text,
                        "tags": json.dumps(facts),
                        "basis": "Company filing"
                        if spec["kind"] == "filing"
                        else "Property specification",
                    }
                )
        yield {**spec, "moments": moments}
