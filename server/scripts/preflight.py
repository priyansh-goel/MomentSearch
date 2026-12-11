"""Pre-flight before going on stage: is everything up, warm and staged the way the demo needs it?

    uv run python scripts/preflight.py

Read-only. It changes nothing, spends nothing and never prints a key. Loading the console pages also
warms them. Every failed line says how to fix it. Exit code 1 if anything failed.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from momentsearch import db, live_samples, origin  # noqa: E402
from momentsearch.billing import ledger  # noqa: E402
from momentsearch.config import settings  # noqa: E402
from momentsearch.meters import usd  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
API = "http://127.0.0.1:8000"
CONSOLE = "http://127.0.0.1:3100"
PAGES = ["/", "/ask", "/library", "/live", "/billing", "/settings"]
MODELS = ["yolo26s.pt", "yoloe-26s-seg.pt"]
MIN_FREE_GB = 5

failed = 0


def line(ok: bool | None, text: str, fix: str = "") -> None:
    """ok=True passes, False fails (with a fix), None is a warning that doesn't fail the run."""
    global failed
    mark = {True: "✓", False: "✗", None: "!"}[ok]
    if sys.stdout.isatty():
        mark = {True: "\033[32m", False: "\033[31m", None: "\033[33m"}[ok] + mark + "\033[0m"
    print(f"  {mark} {text}")
    if ok is not True and fix:
        print(f"      fix: {fix}")
    if ok is False:
        failed += 1


def get(url: str, timeout: float = 8) -> tuple[int, bytes, float]:
    t = time.time()
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status, r.read(), time.time() - t
    except urllib.error.HTTPError as e:
        return e.code, b"", time.time() - t
    except Exception:  # noqa: BLE001 - down, refused or timed out
        return 0, b"", time.time() - t


def alive(name: str) -> int | None:
    f = ROOT / "data" / "pids" / f"{name}.pid"
    try:
        pid = int(f.read_text().strip())
        os.kill(pid, 0)
        return pid
    except Exception:  # noqa: BLE001
        return None


def tree_cmds(pid: int) -> str:
    """The command lines of a process and everything under it (npx runs next as a child)."""
    out = subprocess.run(["ps", "-axo", "pid=,ppid=,command="], check=False, capture_output=True, text=True).stdout
    procs = [(int(p), int(pp), cmd) for p, pp, cmd in (ln.split(None, 2) for ln in out.splitlines() if ln.strip())]
    keep = {pid}
    for _ in range(4):
        for p, pp, cmd in procs:
            if (p in keep or pp in keep) and p not in keep | {0}:
                keep.add(p)
    return "\n".join(cmd for p, _, cmd in procs if p in keep)


def stack() -> None:
    print("Stack")
    pids = {n: alive(n) for n in ("api", "worker", "web")}
    down = [n for n, p in pids.items() if not p]
    line(not down, "API, worker and console running" if not down else f"not running: {', '.join(down)}",
         "server/scripts/run.sh demo")

    web = pids["web"]
    if web:
        cmds = tree_cmds(web)
        prod = "next start" in cmds
        line(prod or None, "console is the production build" if prod else "console is the dev server (slower first loads, dev badge)",
             "WEB=prod server/scripts/run.sh restart web")

    code, body, _ = get(f"{API}/health")
    h = json.loads(body or b"{}") if code == 200 else {}
    parts = {"database": h.get("db"), "Qdrant": h.get("qdrant"), "Stripe test objects": h.get("stripe_objects")}
    bad = [k for k, v in parts.items() if not v]
    line(code == 200 and not bad, "API healthy: database, Qdrant, Stripe test objects" if not bad else f"API unhealthy: {', '.join(bad)}",
         "docker compose up -d qdrant" if bad == ["Qdrant"] else "server/scripts/run.sh restart api, then see data/logs/api.log")

    key = settings.stripe_secret_key
    line(key.startswith(("sk_test_", "rk_test_")), "Stripe is in test mode" if key else "no Stripe key in .env",
         "put the sandbox key in the repo-root .env")

    if h:
        q, m = h.get("queued_jobs", 0), h.get("pending_meter_events", 0)
        line(True if q == 0 and m == 0 else None, f"worker idle: {q} jobs queued, {m} meter events waiting",
             "wait a minute for the worker to finish; if it doesn't move, server/scripts/run.sh restart worker")

    times, bad_pages = [], []
    for p in PAGES:
        c, _, t = get(f"{CONSOLE}{p}", timeout=60)  # a dev server compiles on first hit
        times.append(t)
        if c != 200:
            bad_pages.append(f"{p} ({c or 'no answer'})")
    line(not bad_pages, f"console pages load and are warm ({len(PAGES)} pages, slowest {max(times) * 1000:.0f} ms)"
         if not bad_pages else f"console pages failing: {', '.join(bad_pages)}", "see data/logs/web.log")


def phones() -> None:
    print("Phones and Live")
    pub = origin.public_url()
    if not pub:
        line(False, "no public https link, so phones can't open the camera page", "server/scripts/run.sh restart link")
    else:
        c1, _, _ = get(f"{pub}/live", timeout=15)
        c2, _, _ = get(f"{pub}{origin.API_PREFIX}/health", timeout=15)
        line(c1 == 200 and c2 == 200, f"public link works: {pub} (console {c1 or 'no answer'}, API {c2 or 'no answer'})",
             "server/scripts/run.sh restart link, and check Tailscale is connected")
        line(None, "the link is public: anyone with it can open the console", "server/scripts/run.sh stop (or stop link) after the demo")

    yolo = ROOT / "data" / "models" / "yolo"
    missing = [m for m in MODELS if not (yolo / m).exists()]
    line(not missing, "detection models on disk" if not missing else f"missing models: {', '.join(missing)}",
         "start one feed with scripts/live_feed.py on a scratch account; it downloads them")
    line(bool(shutil.which("ffmpeg")), "ffmpeg found (alert clips)", "brew install ffmpeg")
    n = len(live_samples.clips())
    line(n > 0 or None, f"{n} sample clips for \"Add sample feed\"" if n else "no sample clips, so \"Add sample feed\" is hidden",
         "put .mp4 clips in server/momentsearch/assets/sample_cameras")


def accounts() -> None:
    print("Staged accounts")
    presets = db.kv_get("console_presets", {}) or {}

    def info(name: str):
        aid = presets.get(name)
        a = db.one("SELECT id, name FROM accounts WHERE id=?", (aid,)) if aid else None
        if not a:
            line(False, f"{name}: not staged", f"cd server && uv run python scripts/stage_demo.py {name}")
            return None
        vids = db.scalar("SELECT COUNT(*) FROM videos WHERE account_id=? AND status='ready'", (aid,), 0)
        unready = db.scalar("SELECT COUNT(*) FROM videos WHERE account_id=? AND status!='ready'", (aid,), 0)
        credit = ledger.balance(aid)["balance_micro"]
        return a["name"], aid, vids, unready, credit

    if r := info("fresh"):
        n, _, vids, unready, credit = r
        ok = abs(credit - 5_000_000) < 1 and vids + unready == 0
        line(ok, f"fresh     {n}: ${usd(credit)} credit, {vids + unready} videos",
             "cd server && uv run python scripts/stage_demo.py fresh --new")

    for name, lo, hi in (("demo", 20_000, 60_000), ("backup", 20_000, 80_000)):
        if r := info(name):
            n, _, vids, unready, credit = r
            ok = lo <= credit <= hi and vids >= 20 and unready == 0
            line(ok, f"{name:9} {n}: ${usd(credit)} credit, {vids} videos ready" + (f", {unready} not ready" if unready else ""),
                 f"cd server && uv run python scripts/stage_demo.py {name}")

    if r := info("agency"):
        n, aid, *_ = r
        clients = db.scalar("SELECT COUNT(*) FROM accounts WHERE parent_account_id=?", (aid,), 0)
        line(clients >= 3, f"agency    {n}: {clients} client Creators", "cd server && uv run python scripts/stage_demo.py agency")

    from momentsearch import workspaces
    from scripts.stage_workspaces import report
    import json
    for preset, slug in ((c["preset"], c["slug"]) for c in json.loads(workspaces.PROFILES.read_text())):
        if not (r := info(preset)):
            continue
        _, aid, _, _, credit = r
        resume = f"cd server && uv run python scripts/stage_workspaces.py --company {slug}"
        try:
            view = report(aid, slug, require_ready=True, verbose=False)
        except Exception as exc:
            line(False, f"{slug} staging check · {exc}", resume)
            continue
        line(credit > 0, f"{slug} · {view['count']} examples, {view['sources']} sources, two cited prior answers, {len(view['saved'])} saved outputs", resume)

    if r := info("reviewer"):
        n, aid, vids, unready, credit = r
        feeds = db.scalar("SELECT COUNT(*) FROM live_sessions WHERE account_id=? AND status='live'", (aid,), 0)
        ok = credit >= 2_000_000 and vids >= 20 and feeds == 0
        line(ok, f"reviewer  {n} (Settings): ${usd(credit)} credit, {vids} videos ready, {feeds} cameras on",
             "remove its cameras on /live; if credit is low or videos are missing: cd server && uv run python scripts/stage_demo.py reviewer --new")


def machine() -> None:
    print("This Mac")
    free = shutil.disk_usage(settings.data_dir).free / 1e9
    line(free >= MIN_FREE_GB, f"{free:.0f} GB free disk", "free up space: indexing and clips write to data/")
    batt = subprocess.run(["pmset", "-g", "batt"], check=False, capture_output=True, text=True).stdout
    if "Battery Power" in batt:
        line(None, "running on battery", "plug in: detection runs on the GPU and drains it fast")


def main() -> int:
    print(f"MomentSearch pre-flight, {time.strftime('%d %b %H:%M')}\n")
    for section in (stack, phones, accounts, machine):
        section()
        print()
    if failed:
        print(f"{failed} thing{'s' if failed > 1 else ''} to fix before going on stage.")
        return 1
    print("All clear. Open the console, pick the preset you start with, and go.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
