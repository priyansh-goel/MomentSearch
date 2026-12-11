"""Stage one or all of the five public company workspaces. Reuse existing accounts and media."""

from __future__ import annotations

import argparse
import fcntl
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from momentsearch import actions, db
from momentsearch.config import settings
from scripts import stage_demo

ASSETS = Path(__file__).resolve().parents[1] / "momentsearch/assets"
CATALOG = ASSETS / "workspaces"


def profile(slug):
    """The company's profile (name, preset, pitches...) from the shared workspace profiles."""
    from momentsearch.workspaces import PROFILES
    return next(c for c in json.loads(PROFILES.read_text()) if c["slug"] == slug)


def account(slug):
    preset = profile(slug)["preset"]
    aid = stage_demo.presets().get(preset)
    if not aid:
        aid = stage_demo.create(
            profile(slug)["name"], f"{slug}@momentsearch.test", kind="business"
        )
        stage_demo.set_preset(preset, aid)
    return aid


def ensure_credit(aid):
    from momentsearch.billing.ledger import account_now
    from momentsearch.billing.provider import get_provider
    from momentsearch.ids import new_id

    label = "Company demo research credit"
    if db.one(
        "SELECT id FROM credit_grants WHERE account_id=? AND name=?", (aid, label)
    ):
        return
    cid = db.scalar("SELECT stripe_customer_id FROM accounts WHERE id=?", (aid,))
    grant = get_provider().grant_credit(
        cid,
        25_000_000,
        category="promotional",
        name=label,
        idempotency_key=f"workspaces-v1-{aid}",
        metadata={"account_id": aid},
    )
    with db.tx() as c:
        c.execute(
            "INSERT OR IGNORE INTO credit_grants(id,account_id,stripe_credit_grant_id,amount_micro,category,name,created_at) VALUES(?,?,?,?,?,?,?)",
            (
                new_id("cg"),
                aid,
                grant["id"],
                grant["amount_micro"],
                "promotional",
                label,
                account_now(aid, c),
            ),
        )


def stage_recording(aid, spec, media_dir):
    """Attach the exact downloaded edition or a bundled Apex sample to its native library job."""
    from momentsearch.engine import media

    key = spec["id"]
    own_sample = key.endswith(".mp4")
    path = (
        (ASSETS / "sample_cameras" / key)
        if own_sample
        else (media_dir / f"{key}.mp4" if media_dir else None)
    )
    old = db.one(
        "SELECT * FROM videos WHERE account_id=? AND (external_id=? OR source_url=?) ORDER BY created_at LIMIT 1",
        (aid, key, "upload://" + key),
    )
    if old and spec.get("speech_language"):
        db.kv_set("speech-language/" + old["id"], spec["speech_language"])
    if (
        old
        and old["status"] != "failed"
        and old["media_path"]
        and Path(old["media_path"]).is_file()
    ):
        return old["id"]
    if not path or not path.is_file():
        return None
    info = media.probe_file(path)
    if spec.get("duration") and abs(info["duration_s"] - spec["duration"]) > 2:
        raise ValueError(f"{key}: running time differs from the cited edition")
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        copy = Path(tmp) / path.name
        shutil.copyfile(path, copy)
        with db.tx() as c:
            if old:
                dest = settings.media_dir / f"{old['id']}.mp4"
                copy.replace(dest)
                c.execute(
                    "UPDATE videos SET media_path=?,size_bytes=?,duration_s=? WHERE id=?",
                    (str(dest), dest.stat().st_size, info["duration_s"], old["id"]),
                )
                if old["status"] == "failed":
                    actions.retry_video(aid, old["id"])
                return old["id"]
            else:
                queued = actions.add_upload(aid, copy, path.name)["queued"][0]
                if spec.get("speech_language"):
                    db.kv_set(
                        "speech-language/" + queued["video_id"], spec["speech_language"]
                    )
                if not own_sample:
                    c.execute(
                        "UPDATE videos SET source_kind='link',external_id=?,title=?,channel=?,source_url=? WHERE id=?",
                        (
                            key,
                            spec["title"],
                            spec["publisher"],
                            f"https://www.youtube.com/watch?v={key}",
                            queued["video_id"],
                        ),
                    )
                return queued["video_id"]


def verify_speech_editions(aid, specs):
    from momentsearch.engine import indexer

    for spec in specs:
        language = spec.get("speech_language")
        if not language:
            continue
        video = db.one(
            "SELECT id,language,status FROM videos WHERE account_id=? AND external_id=?",
            (aid, spec["id"]),
        )
        if video and video["status"] == "ready" and video["language"] != language:
            print(
                f"  Re-indexing {spec['entity']} with its reviewed speech language ({language})",
                flush=True,
            )
            db.kv_set("speech-language/" + video["id"], language)
            indexer.index_video(video["id"], lambda *_: None)


def wait_for_recordings(aid, video_ids):
    """Wait only for jobs belonging to this demo corpus, including failed and retried jobs."""
    if not video_ids:
        return
    slots = ",".join("?" for _ in video_ids)
    deadline = time.monotonic() + 4 * 3600
    previous = None
    while time.monotonic() < deadline:
        rows = db.all_(
            f"SELECT external_id,title,status FROM videos WHERE account_id=? AND id IN ({slots})",
            (aid, *video_ids),
        )
        failed = [
            r["external_id"] or r["title"] for r in rows if r["status"] == "failed"
        ]
        if failed:
            raise RuntimeError("Indexing failed for " + ", ".join(failed))
        ready = sum(row["status"] == "ready" for row in rows)
        if ready != previous:
            print(f"  {ready}/{len(video_ids)} full recordings indexed", flush=True)
            previous = ready
        if ready == len(video_ids):
            return
        time.sleep(5)
    raise TimeoutError(
        "Full recording indexing exceeded four hours. Rerun staging to resume."
    )


def verify_pitch_facts(aid):
    specs = json.loads((CATALOG / "titan.json").read_text())
    rows = db.all_(
        "SELECT s.source_key,e.entity,e.start_s,e.end_s,e.observation,f.data "
        "FROM workspace_pitch_facts f JOIN workspace_evidence e ON f.evidence_id=e.id "
        "JOIN workspace_sources s ON s.id=e.source_id WHERE s.account_id=?",
        (aid,),
    )
    found = {
        (r["source_key"], r["entity"], r["start_s"], r["end_s"]): (
            r["observation"],
            json.loads(r["data"]),
        )
        for r in rows
    }
    for source in specs:
        for moment in source["moments"]:
            if fact := moment.get("pitch_fact"):
                entity = moment.get("entity", source["entity"])
                start, end = moment["range"]
                if found.get((source["id"], entity, start, end)) != (
                    moment["observation"],
                    fact,
                ):
                    raise RuntimeError(
                        f"Missing or changed {fact['kind']} evidence for {entity} at {start}s."
                    )
                if source.get("chapters") and not any(
                    name == entity and a <= start < end <= b
                    for name, a, b in source["chapters"]
                ):
                    raise RuntimeError(
                        f"{entity}'s evidence at {start}s crosses its pitch boundary."
                    )
        language = source.get("speech_language")
        if (
            language
            and db.scalar(
                "SELECT language FROM videos WHERE account_id=? AND external_id=?",
                (aid, source["id"]),
            )
            != language
        ):
            raise RuntimeError(f"Check speech language for {source['entity']}.")
    print(
        f"Verified {len(rows)} pitch facts across {len({row['entity'] for row in rows})} startups.",
        flush=True,
    )


def stage_logs(aid, slug, *, verify=False):
    from momentsearch import operation_records

    folder = CATALOG / "operations"
    manifest = folder / f"{slug}.json"
    if not manifest.exists():
        return 0
    current = operation_records.current(aid) if verify else []
    count = 0
    for source in json.loads(manifest.read_text()):
        rows = json.loads((folder / source["file"]).read_text())
        for row in rows:
            if key := row.pop("video_key", None):
                row["video_id"] = db.scalar(
                    "SELECT id FROM videos WHERE account_id=? AND external_id=? AND status='ready'",
                    (aid, key),
                )
                if not row["video_id"]:
                    raise RuntimeError(
                        f"The recording for {row['source_ref']} is unavailable."
                    )
        if verify:
            archived = {
                (r["record"]["operation_id"], r["record"]["event"], r["record"]["ref"])
                for r in current
                if r["title"] == source["name"]
            }
            if any(
                (r["operation_id"], r["event"], r["source_ref"]) not in archived
                for r in rows
            ):
                raise RuntimeError(f"Incomplete operations log: {source['name']}")
        else:
            result = operation_records.ingest(
                aid, source["name"], source["publisher"], rows, url=source["url"]
            )
            print(
                f"{source['name']}: {result['records']} records, {result['changed']} revisions",
                flush=True,
            )
        count += len(rows)
    return count


def report(aid, slug, *, require_ready=False, verbose=True):
    from momentsearch import workspaces as ws
    from momentsearch.workspace_seed import PROFILES

    view = ws.view(aid)
    recordings = db.all_(
        "SELECT v.id,v.media_path,v.status,v.segments,s.title FROM workspace_sources s "
        "LEFT JOIN videos v ON s.video_id=v.id AND v.account_id=s.account_id "
        "WHERE s.account_id=? AND s.kind='video' AND s.source_key NOT LIKE 'alert-%'",
        (aid,),
    )
    cached = [
        v for v in recordings if v["media_path"] and Path(v["media_path"]).is_file()
    ]
    ready = [v for v in cached if v["status"] == "ready"]
    prior = next(c for c in json.loads(PROFILES.read_text()) if c["slug"] == slug)[
        "prior"
    ]
    answers = db.scalar(
        "SELECT count(DISTINCT question) FROM answers WHERE account_id=? "
        "AND question IN (?,?) AND status='done' AND cited_json!='[]'",
        (aid, *prior),
    )
    summary = (
        f"{slug}: {view['count']} distinct examples, {view['sources']} sources, "
        f"{len(cached)}/{len(recordings)} full recordings cached, {len(ready)} fully indexed, "
        f"{answers}/2 prior answers, {len(view['saved'])} saved outputs"
    )
    log_counts = db.one(
        "SELECT COUNT(DISTINCT s.id),COUNT(r.evidence_id) FROM workspace_sources s JOIN workspace_event_records r ON r.source_id=s.id AND r.active=1 WHERE s.account_id=?",
        (aid,),
    )
    if log_counts[0]:
        summary += f", {log_counts[1]} event records in {log_counts[0]} logs"
    if verbose:
        print(summary, flush=True)
    if view["count"] < 30 or not view["saved"]:
        raise RuntimeError(
            f"{slug} needs additional searchable examples or saved work."
        )
    if require_ready and (len(ready) != len(recordings) or answers != len(prior)):
        raise RuntimeError(summary)
    if require_ready:
        from momentsearch.engine import vectors

        stage_logs(aid, slug, verify=True)

        for row in ready:
            if (
                row["segments"] < 1
                or len(vectors.video_segments(row["id"])) != row["segments"]
            ):
                raise RuntimeError(
                    f"Incomplete frame and speech index for {row['title']}"
                )
        images = db.all_(
            "SELECT e.image_path FROM workspace_evidence e JOIN workspace_sources s ON s.id=e.source_id "
            "WHERE s.account_id=? AND e.image_path IS NOT NULL",
            (aid,),
        )
        if any(not Path(r["image_path"]).is_file() for r in images):
            raise RuntimeError(f"{slug} has a missing citation image.")
        if profile(slug).get("pitches"):
            verify_pitch_facts(aid)
    return view


def main():
    from momentsearch import pitches
    from momentsearch.workspace_seed import seed, seed_native_history
    from scripts.workspace_decks import fetch_deck

    parser = argparse.ArgumentParser(description=__doc__)
    from momentsearch.workspaces import PROFILES
    slugs = [c["slug"] for c in json.loads(PROFILES.read_text())]
    parser.add_argument("--company", choices=slugs)
    parser.add_argument(
        "--media-dir",
        type=Path,
        help="Local full editions named <publisher video ID>.mp4; downloads directly from YouTube by default",
    )
    parser.add_argument(
        "--cached-only",
        action="store_true",
        help="Use the staged media and indexed publisher previews without network downloads",
    )
    parser.add_argument(
        "--status",
        action="store_true",
        help="Inspect staged accounts without changing any data",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Require native indexing and both cited prior answers in every selected company",
    )
    args = parser.parse_args()
    db.init()
    selected = [args.company] if args.company else slugs
    with (settings.data_dir / "company-staging.lock").open("a") as lock:
        if not (args.status or args.verify):
            fcntl.flock(lock, fcntl.LOCK_EX)
        for slug in selected:
            if args.status or args.verify:
                preset = profile(slug)["preset"]
                aid = stage_demo.presets().get(preset)
                if not aid:
                    raise RuntimeError(f"{slug} has not been staged")
                report(aid, slug, require_ready=args.verify)
                continue
            aid = account(slug)
            ensure_credit(aid)
            video_ids = []
            specs = json.loads((CATALOG / f"{slug}.json").read_text())
            for spec in specs:
                source_dir = (
                    args.media_dir or settings.data_dir / "company-staging/youtube"
                )
                key = spec["id"]
                hosted = spec.get("kind", "video") == "video" and not key.endswith(
                    ".mp4"
                )
                cached = db.one(
                    "SELECT id FROM videos WHERE account_id=? AND external_id=? AND status!='failed' AND media_path IS NOT NULL",
                    (aid, key),
                )
                if (
                    hosted
                    and not cached
                    and not args.cached_only
                    and not (source_dir and (source_dir / f"{key}.mp4").is_file())
                ):
                    from scripts.workspace_youtube import fetch_with_backoff

                    source_dir = settings.data_dir / "company-staging/youtube"
                    fetch_with_backoff(key, source_dir)
                video_id = stage_recording(aid, spec, source_dir)
                if video_id:
                    video_ids.append(video_id)
            if profile(slug).get("pitches"):
                for deck in json.loads((CATALOG / "decks.json").read_text()):
                    deck_dir = settings.data_dir / "company-staging/decks"
                    if args.cached_only:
                        path = deck_dir / (deck["group"].lower() + ".pdf")
                        if not path.is_file():
                            raise FileNotFoundError(
                                f"Stage {deck['group']} once online before using --cached-only."
                            )
                    else:
                        path = fetch_deck(deck, deck_dir)
                    pitches.index_deck(
                        aid,
                        deck["group"],
                        path,
                        deck["title"],
                        publisher=deck["publisher"],
                        url=deck["url"],
                        edition="Historical investor deck",
                        date=deck.get("date", ""),
                        reference=deck.get("reference", ""),
                    )
            wait_for_recordings(aid, video_ids)
            stage_logs(aid, slug)
            seed(slug, aid, cached_only=args.cached_only)
            verify_speech_editions(aid, specs)
            if profile(slug).get("pitches"):
                pitches.index_ready(aid)
            else:
                pitches.index_catalog_recordings(aid, slug)
            seed_native_history(slug, aid)
            report(aid, slug, require_ready=not args.cached_only)


if __name__ == "__main__":
    main()
