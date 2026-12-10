"""Engine bench: index the 3 bench videos, run the test questions, stream one answer.

    cd server
    uv run python scripts/bench_engine.py                 # index + retrieve + answer
    uv run python scripts/bench_engine.py --skip-index    # reuse the existing index
    uv run python scripts/bench_engine.py --no-answer
    MS_ANSWER_BACKEND=extractive uv run python scripts/bench_engine.py --skip-index

Writes only bench rows (account acct_bench, index idx_bench, videos vid_bench_*).
No usage rows: this stands in for the worker, minus billing.
"""

from __future__ import annotations

import argparse
import logging
import statistics
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from momentsearch import db  # noqa: E402
from momentsearch.config import ROOT, settings  # noqa: E402

ACCOUNT = "acct_bench"
INDEX = "idx_bench"
BENCH = [
    # (external_id, title, channel)
    ("_x58r9TBois", "Meta VR Glasses", "Marques Brownlee"),
    ("4bbfRQDC6cs", "New Tesla Roadster", "carwow"),
    ("8YClr7M-fsI", "Razer Reclusa x Mini 65", "Short Circuit"),
]
QUESTIONS = [
    ("what does he think about the Meta glasses display", "Meta VR Glasses"),
    ("how fast is the Tesla Roadster 0 to 60", "New Tesla Roadster"),
    ("is the keyboard good for gaming", "Razer Reclusa x Mini 65"),
    ("battery life", None),
    ("what's the price", None),
]


def vid_id(ext: str) -> str:
    return "vid_bench_" + ext.replace("-", "_")


def mmss(s: float) -> str:
    s = int(round(s))
    return f"{s // 60}:{s % 60:02d}"


def seed_rows() -> None:
    now = time.time()
    with db.tx() as c:
        c.execute("INSERT OR IGNORE INTO accounts(id, name, email, kind, is_demo, created_at) VALUES(?,?,?,?,?,?)",
                  (ACCOUNT, "Bench", "bench@example.com", "creator", 1, now))
        c.execute("INSERT OR IGNORE INTO indexes(id, account_id, name, created_at) VALUES(?,?,?,?)",
                  (INDEX, ACCOUNT, "Bench", now))
        for ext, title, channel in BENCH:
            path = ROOT / "data" / "bench" / f"{ext}.mp4"
            c.execute(
                "INSERT OR IGNORE INTO videos(id, account_id, index_id, source_url, source_kind, external_id, title,"
                " channel, media_path, status, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (vid_id(ext), ACCOUNT, INDEX, f"https://www.youtube.com/watch?v={ext}", "bench", ext, title, channel,
                 str(path), "queued", now),
            )


def index_all() -> None:
    from momentsearch.engine import embed, indexer, transcribe, vectors

    vectors.ensure_collection()
    t = time.time()
    embed.warmup()
    t_embed = time.time() - t
    t = time.time()
    transcribe.warmup()
    print(f"\nwarmup: embed {t_embed:.1f}s, whisper {time.time() - t:.1f}s (not counted below)\n")

    rows = []
    for ext, title, _ in BENCH:
        vid = vid_id(ext)
        last = {"stage": None}

        def on_stage(stage: str, frac: float, _last=last) -> None:
            if stage != _last["stage"]:
                _last["stage"] = stage
                print(f"  .. {stage}", flush=True)

        print(f"indexing {vid} ({title})", flush=True)
        r = indexer.index_video(vid, on_stage)
        with db.tx() as c:
            c.execute("UPDATE videos SET status='ready', progress=1, ready_at=? WHERE id=?", (time.time(), vid))
        tm = r["timings"]
        compute = tm["total"] - tm.get("download", 0.0)
        rows.append((title, r["duration_s"], r["segments"], r["language"], tm, compute))
        print(f"  {r['segments']} segments, lang={r['language']}, {r['duration_s']:.0f}s video in {compute:.1f}s "
              f"-> {r['duration_s'] / compute:.1f}x real time\n", flush=True)

    print("stage timings (s): audio | transcribe | frames* | embed_moment | embed_speech | write | total | RTF")
    tot_d = tot_c = 0.0
    for title, dur, _nseg, _lang, tm, compute in rows:
        tot_d += dur
        tot_c += compute
        print(f"  {title[:26]:26s} {tm['audio']:5.1f} | {tm['transcribe']:5.1f} | {tm['frames']:5.1f} | "
              f"{tm['embed_moment']:5.1f} | {tm['embed_speech']:5.1f} | {tm['write']:5.1f} | {compute:5.1f} | "
              f"{dur / compute:4.1f}x")
    print(f"  overall: {tot_d:.0f}s of video in {tot_c:.1f}s = {tot_d / tot_c:.1f}x real time")
    print("  (* frames decode runs in parallel with transcribe; it's wall time, not added to total)")
    for stage in ("transcribe", "embed_moment", "embed_speech"):
        s = sum(r[4][stage] for r in rows)
        print(f"  {stage:13s} alone: {tot_d / s:6.1f}x real time")


def run_questions() -> list[dict]:
    from momentsearch.engine import embed, retrieve

    embed.warmup_text()
    retrieve.retrieve(ACCOUNT, INDEX, "warmup", limit=5)
    lat = []
    out = []
    ok = 0
    for q, want in QUESTIONS:
        res = None
        for _ in range(5):
            res = retrieve.retrieve(ACCOUNT, INDEX, q, limit=10)
            lat.append(res["took_ms"])
        assert res is not None
        moments = res["moments"]
        top = moments[0]["title"] if moments else None
        verdict = "" if want is None else ("  OK" if top == want else f"  MISS (wanted {want})")
        ok += int(want is not None and top == want)
        print(f'\nQ: "{q}"  ({res["took_ms"]} ms){verdict}')
        for m in moments[:5]:
            sg = m["signals"]
            print(f"  [{m['n']}] {m['title'][:24]:24s} {mmss(m['start_s'])}-{mmss(m['end_s'])}  score {m['score']:.2f}"
                  f"  (vis {sg['visual']:.2f} sp {sg['speech']:.2f} kw {sg['keyword']:.2f})")
            print(f"      {m['transcript'][:170]}")
        out.append({"question": q, "moments": moments})
    lat.sort()
    p95 = lat[max(0, int(round(0.95 * len(lat))) - 1)]
    print(f"\nretrieval latency over {len(lat)} runs: p50 {statistics.median(lat):.0f} ms, p95 {p95} ms, "
          f"max {max(lat)} ms;  right video on top: {ok}/{sum(1 for _, w in QUESTIONS if w)}")
    return out


def run_answer(results: list[dict], which: int) -> None:
    from momentsearch.engine import answer

    t = time.time()
    answer.warmup()
    print(f"\nanswer warmup ({settings.answer_backend}): {time.time() - t:.1f}s")
    for i in ([which] if which >= 0 else range(len(results))):
        q, moments = results[i]["question"], results[i]["moments"][: settings.answer_max_moments]
        print(f'\nA: "{q}" over {len(moments)} moments')
        t0 = time.time()
        first = None
        for ev in answer.stream_answer(q, moments, threading.Event()):
            if ev["type"] == "delta":
                if first is None:
                    first = time.time() - t0
                print(ev["text"], end="", flush=True)
            elif ev["type"] == "done":
                print(f"\n  -> model {ev['model']}, first token {ev['first_token_ms']} ms, total {ev['total_ms']} ms, "
                      f"citations {ev['citations']}")
            elif ev["type"] == "error":
                print(f"\n  -> error: {ev.get('message')}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-index", action="store_true")
    ap.add_argument("--no-answer", action="store_true")
    ap.add_argument("--answer", type=int, default=1, help="question index to answer (-1 = all)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    logging.getLogger("momentsearch").setLevel(logging.INFO)

    settings.ensure_dirs()
    db.init()
    seed_rows()
    if not args.skip_index:
        index_all()
    results = run_questions()
    if not args.no_answer:
        run_answer(results, args.answer)


if __name__ == "__main__":
    main()
