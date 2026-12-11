"""Replay evidence changes through native intake, indexing and Ask in five isolated accounts.

Run from the project with server/.venv/bin/python server/scripts/audit_fresh_inputs.py.
Uses the staged media as pixels only. The database, vector collection, filenames, entities
and submissions are new on every run. Public demo accounts and billing are untouched.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "server"))
ASSETS = ROOT / "server/momentsearch/assets"


def recording(source_dir, key):
    cached = source_dir / "company-staging/youtube" / (key + ".mp4")
    if cached.is_file():
        return cached
    with sqlite3.connect(
        (source_dir / "momentsearch.sqlite").as_uri() + "?mode=ro", uri=True
    ) as c:
        found = c.execute(
            "SELECT media_path FROM videos WHERE external_id=? AND status='ready' ORDER BY created_at",
            (key,),
        ).fetchone()
    if not found or not Path(found[0]).is_file():
        raise ValueError(f"Stage recording {key} to run this audit.")
    return Path(found[0])


def clip(source, dest, at=0, image=False, length=5):
    options = ["-loop", "1"] if image else ["-ss", str(at)]
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            *options,
            "-i",
            str(source),
            "-t",
            str(length),
            "-vf",
            "scale=512:-2",
            "-an",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(dest),
        ],
        check=True,
    )
    return dest.read_bytes()


def deck(name, amount, channel):
    # Make a scanned founder submission, exercising the same OCR path as an image-only pitch.
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (1200, 580), "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype("Arial.ttf", 40)
    for i, line in enumerate(
        [
            name,
            "We make refill kits.",
            f"Opening ask: INR {amount} lakh for 4% equity.",
            channel,
        ]
    ):
        draw.text((60, 50 + i * 100), line, fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, "PDF", resolution=120)
    return buf.getvalue()


def audit(temp, data, collection, selected, phases):
    from fastapi.testclient import TestClient
    from momentsearch import db, worker
    from momentsearch.api.app import app
    from momentsearch.config import settings
    from momentsearch.engine import vectors
    from momentsearch.ids import new_id

    assert settings.data_dir == temp and settings.qdrant_collection == collection
    settings.ensure_dirs()
    db.init()
    client = TestClient(app)
    names = ["business", "ottplay", "indigo", "titan", "makemytrip"]
    presets = {p: new_id("acct") for p in names}
    with db.tx() as c:
        for p, aid in presets.items():
            c.execute(
                "INSERT INTO accounts(id,name,kind,has_card,created_at) VALUES(?,?,'business',1,?)",
                (aid, p, time.time()),
            )
            c.execute(
                "INSERT INTO indexes(id,account_id,name,created_at) VALUES(?,?,'Audit',?)",
                (new_id("idx"), aid, time.time()),
            )
        db.kv_set("console_presets", presets)
    headers = {
        p: {
            "Authorization": "Bearer "
            + client.post("/v1/console/session", json={"preset": p}).json()["token"]
        }
        for p in names
    }
    vectors.ensure_collection()

    def request(p, method, path, **options):
        r = client.request(method, path, headers=headers[p], **options)
        assert r.is_success, (p, path, r.status_code, r.text[:500])
        return r

    def ask(p, q):
        body = request(
            p, "POST", "/v1/ask", json={"question": q, "mode": "answer"}
        ).text
        events = {
            b.splitlines()[0][7:]: json.loads(b.splitlines()[1][6:])
            for b in body.strip().split("\n\n")
            if b.startswith("event: ")
        }
        assert "answer.done" in events, (
            q,
            events.get("error"),
            events.get("answer.error"),
        )
        report = events.get("retrieval", {}).get("analysis") or {}
        items = [item for group in report.get("groups", []) for item in group["items"]]
        print(
            p,
            q,
            report.get("kind"),
            [i["entity"] for i in items],
            (report.get("headline") or "")[:160],
            flush=True,
        )
        return report, items

    def upload(p, content, name):
        queued = request(
            p,
            "POST",
            "/v1/sources",
            files={"file": (name + ".mp4", content, "video/mp4")},
        ).json()["queued"][0]
        job = worker.claim_job()
        assert job and job["id"] == queued["job_id"]
        worker.run_job(job)
        vid = queued["video_id"]
        assert db.scalar("SELECT status FROM videos WHERE id=?", (vid,)) == "ready", (
            db.scalar("SELECT error FROM videos WHERE id=?", (vid,))
        )
        return vid

    def visual(p, media, questions, check):
        old = None
        for phase, (source, at, photo) in enumerate(media):
            if old:
                request(p, "DELETE", "/v1/videos/" + old)
            label = f"Review {secrets.token_hex(3)}"
            old = upload(p, clip(source, temp / "test.mp4", at, photo), label)
            for q in questions:
                report, items = ask(p, q)
                assert report, (p, q, "No analytical result")
                if phases:
                    print(
                        "observations",
                        *[
                            dict(row)
                            for row in db.all_(
                                "SELECT e.observation FROM workspace_evidence e JOIN workspace_sources s ON e.source_id=s.id WHERE s.video_id=?",
                                (old,),
                            )
                        ],
                        flush=True,
                    )
                check(phase, report, items)
                assert all(
                    e["video_id"] == old for e in report["citations"].values()
                ), (p, q, "stale or foreign source")

    def result_text(report):
        return " ".join(e["observation"] for e in report["citations"].values()).lower()

    if "apex" in selected:
        import re

        def apex(phase, r, items):
            assert items and re.search(
                r"phone" if phase == 0 else r"bag|backpack", result_text(r)
            ), result_text(r)
            assert all(i.get("next_action") for i in items)

        visual(
            "business",
            [
                (ASSETS / "sample_cameras/3-hand-phone.mp4", 1, False),
                (ASSETS / "sample_cameras/4-backpack.mp4", 1, False),
            ],
            [
                "Prepare the shift handover.",
                "Brief the incoming supervisor on the security issues.",
            ],
            apex,
        )
    if "ottplay" in selected:

        def dance(phase, r, items):
            assert len(items) == (1 if phase == 0 else 0), (phase, result_text(r))

        source = recording(data, "4_eEgJhsBMo")
        visual(
            "ottplay",
            [
                (source, 106, False),
                (ASSETS / "sample_cameras/3-hand-phone.mp4", 1, False),
            ],
            [
                "Find two dance scenes.",
                "Show the two strongest clips of people dancing.",
            ],
            dance,
        )
    if "makemytrip" in selected:

        def beds(phase, r, items):
            assert len(items) == (1 if phase == 0 else 0), (phase, result_text(r))

        visual(
            "makemytrip",
            [
                (ASSETS / "workspaces/stills/hyatt-goa-twin/2.jpg", 0, True),
                (recording(data, "Q8773C8TfIs"), 9, False),
            ],
            [
                "List the rooms where two separate beds are visible.",
                "Which rooms show a pair of individual beds?",
            ],
            beds,
        )
    if "indigo" in selected:
        label = "QA " + secrets.token_hex(2).upper()

        def log(p, minute):
            content = f"operation_id,event,scheduled_at,actual_at\n{label},Departure,2026-06-11T16:50:00+05:30,2026-06-11T11:{minute}:00Z\n"
            return request(
                p,
                "POST",
                "/v1/workspace/operations-logs",
                files={"file": ("shift.csv", content, "text/csv")},
            ).json()

        log("makemytrip", "44")
        for minute, seconds in [("37", 1020), ("22", 120)]:
            assert log("indigo", minute)["changed"] == 1
            assert log("indigo", minute)["changed"] == 0
            for q in [
                "Which departures ran late?",
                "Rank departures by how far they slipped behind schedule.",
            ]:
                r, items = ask("indigo", q)
                assert len(items) == 1 and items[0]["seconds"] == seconds
        _, items = ask("makemytrip", "Which departures ran late?")
        assert len(items) == 1 and items[0]["seconds"] == 1440
    if "titan" in selected:
        startup = "Oak " + secrets.token_hex(3).upper()
        for amount, expected in [(37, 1), (86, 0)]:
            channel = (
                "We sell directly to consumers on our website."
                if expected
                else "Our customers are DTC brands."
            )
            request(
                "titan",
                "POST",
                "/v1/workspace/pitches",
                data={"startup": startup},
                files={
                    "deck": (
                        "fundraise.pdf",
                        deck(startup, amount, channel),
                        "application/pdf",
                    )
                },
            )
            for q in [
                "Which founders asked for up to INR 50 lakh?",
                "List pitches seeking no more than INR 5000000.",
            ]:
                r, items = ask("titan", q)
                assert r.get("kind") == "pitch_comparison" and len(items) == expected, (
                    r.get("kind"),
                    expected,
                    items,
                )
                if expected:
                    assert items[0]["entity"] == startup and any(
                        "37 lakh" in f.get("quote", "") for f in items[0]["facts"]
                    )
            for q, n in [
                ("Which startups sell directly to consumers?", expected),
                ("Which companies sell to DTC brands?", 1 - expected),
            ]:
                _, items = ask("titan", q)
                assert [i["entity"] for i in items] == ([startup] if n else []), (
                    q,
                    items,
                )
        _, items = ask("titan", "Which startups asked for more than Rs. 50 lakh?")
        assert items and any("86 lakh" in f.get("quote", "") for f in items[0]["facts"])
    print(
        "Passed fresh intake, paraphrases and changed evidence:",
        ", ".join(sorted(selected)),
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--company",
        action="append",
        choices=["apex", "ottplay", "indigo", "titan", "makemytrip"],
    )
    parser.add_argument("--media-dir", type=Path, default=ROOT / "data")
    parser.add_argument("--observations", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="momentsearch-audit-") as folder:
        temp = Path(folder)
        collection = "audit_" + secrets.token_hex(8)
        os.environ.update(
            MS_DATA_DIR=folder, MS_QDRANT_COLLECTION=collection, MS_STRIPE_ENABLED="0"
        )
        try:
            audit(
                temp,
                args.media_dir.resolve(),
                collection,
                args.company or ["apex", "ottplay", "indigo", "titan", "makemytrip"],
                args.observations,
            )
        finally:
            from momentsearch.engine import vectors

            if vectors.client().collection_exists(collection):
                vectors.client().delete_collection(collection)


if __name__ == "__main__":
    main()
