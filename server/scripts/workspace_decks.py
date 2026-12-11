"""Read investor and founder publications in their original page order."""

from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import re
import tempfile

import httpx
from PIL import Image


def fetch_deck(source, directory: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / (source["group"].lower() + ".pdf")
    if target.is_file():
        return target
    url = source["url"]
    with httpx.Client(
        follow_redirects=True,
        timeout=40,
        headers={"User-Agent": "MomentSearch/1.0 (+public pitch deck review)"},
    ) as client:
        response = client.get(url)
        response.raise_for_status()
        with tempfile.NamedTemporaryFile(
            dir=directory, suffix=".pdf", delete=False
        ) as tmp:
            path = Path(tmp.name)
        try:
            if response.content.startswith(b"%PDF"):
                path.write_bytes(response.content)
            else:
                # Publisher's SlideShare viewer includes every numbered slide in the source deck.
                prefix = re.search(
                    r'https://image\.slidesharecdn\.com/([^/"<>]+)/\d+/[^"<>]+?-1-2048\.jpg',
                    response.text,
                )
                if not prefix:
                    raise ValueError(f"No published slide images at {url}")
                urls = re.findall(
                    r"https://image\.slidesharecdn\.com/"
                    + re.escape(prefix[1])
                    + r'/\d+/[^"<>\\\s]+?-(\d+)-320\.jpg',
                    response.text,
                )
                pages = sorted(set(map(int, urls)))
                if not pages or pages != list(range(1, max(pages) + 1)):
                    raise ValueError("Incomplete published slide sequence")

                def read(page):
                    r = client.get(
                        prefix[0].replace("-1-2048.jpg", f"-{page}-2048.jpg")
                    )
                    r.raise_for_status()
                    return Image.open(BytesIO(r.content)).convert("RGB")

                with ThreadPoolExecutor(max_workers=3) as pool:
                    images = list(pool.map(read, pages))
                images[0].save(
                    path, "PDF", save_all=True, append_images=images[1:], resolution=144
                )
            path.replace(target)
        finally:
            path.unlink(missing_ok=True)
    return target
