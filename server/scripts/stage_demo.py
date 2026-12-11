"""Stage the demo accounts with real Stripe customers and really indexed footage.

    uv run python scripts/stage_demo.py demo      # Creator account, ~250 min indexed, ~$0.04 credit left (--new: clean copy)
    uv run python scripts/stage_demo.py fresh     # a brand-new account with the $5 free credit (--new replaces it)
    uv run python scripts/stage_demo.py business  # a business for the live camera demo (Apex Components), $5 credit (--new replaces it)
    uv run python scripts/stage_demo.py backup    # same library, test clock already advanced to a finalized invoice
    uv run python scripts/stage_demo.py agency    # agency + 3 client Creators (reuses the demo's indexed footage; --new for a clean one)
    uv run python scripts/stage_demo.py reviewer  # the shared account anyone opening the public link lands in (/demo), with room to try things
    uv run python scripts/stage_demo.py status    # what's staged
    uv run python scripts/stage_demo.py hide <account_id>...   # keep test accounts out of the switcher (show to undo)

The worker must be running (it does the indexing and sends meter events).
Nothing here fakes usage: the demo account's credit is used up by real indexing,
then trimmed to the target with real "Clips only" searches.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from momentsearch import actions, db  # noqa: E402
from momentsearch.config import settings  # noqa: E402
from momentsearch.meters import usd  # noqa: E402

# Recent, shorter uploads from the three test channels. ~249 min in all, just under the $5 credit.
DEMO_VIDEOS = [
    # MKBHD
    "_x58r9TBois", "ngPkbaZliaU", "8Hx2yvWSgs0", "6D__H_DO2Xk", "3iRUwVzRDZQ", "2reQut8WNGc", "fo-uubnajWM", "o4SSoURPODY",
    # carwow
    "4bbfRQDC6cs", "qKcO0LbPPDE", "xW-_pCE73Po", "I9nJChaO8pk", "uP4oLIupBUE", "V6duhT0-y30", "w2TomRu54s8",
    # Short Circuit
    "8YClr7M-fsI", "VCds1YJ2_LQ", "rowcC_eAUyk", "QIlkppymARA", "dodhHjDXOTM", "WH54tnYSKes", "dSS8c0ehMHQ",
]
TARGET_LEFT_MICRO = 40_000  # the demo script's "$0.04 left"
# "Yesterday's" questions, so the history rail has real answers. The live demo questions are different.
HISTORY_QUESTIONS = [
    "What did MKBHD bet Tesla?",
    "Which car won the Lamborghini vs Porsche drag race?",
    "Is the TCL OLED monitor worth buying?",
    "What's different about the Xiaomi 18 Fold?",
    "How is the Pixel 11 camera?",
    "What does the Huawei FreeBuds Pro 5 get right?",
    "How loud is the Nissan 200SX LS swap?",
    "What's the new iPhone Duo's best feature?",
    "Is the ROG NUC 16 a good Steam Machine alternative?",
    "What does the Galaxy Z Fold 8 get wrong?",
]
CLIP_SEARCHES = ["someone holding a phone", "car on a race track", "close-up of a keyboard", "a laptop screen",
                 "driver talking to camera", "headphones", "a foldable phone", "a monitor on a desk"]


def presets() -> dict:
    return db.kv_get("console_presets", {}) or {}


def set_preset(name: str, account_id: str) -> None:
    p = presets()
    p[name] = account_id
    with db.tx():
        db.kv_set("console_presets", p)


def ensure_stripe_setup() -> None:
    if settings.stripe_state_path.exists():
        return
    print("Running Stripe setup (meters, prices, portal)...")
    subprocess.run([sys.executable, str(Path(__file__).with_name("stripe_setup.py"))], check=True)


def create(name: str, email: str, kind: str = "creator") -> str:
    from momentsearch.billing import accounts

    res = accounts.create_account(name, email, kind=kind, demo=True, use_test_clock=True)
    acct = res["account"]
    print(f"  {acct['id']}  {name}  customer={acct.get('stripe_customer_id')}")
    return acct["id"]


def wait_for_jobs(account_id: str, timeout_s: float = 4 * 3600) -> None:
    t0 = time.time()
    last = ""
    while time.time() - t0 < timeout_s:
        rows = db.all_("SELECT status, COUNT(*) n FROM videos WHERE account_id=? GROUP BY status", (account_id,))
        counts = {r["status"]: r["n"] for r in rows}
        line = ", ".join(f"{k} {v}" for k, v in sorted(counts.items()))
        if line != last:
            print(f"  [{int(time.time() - t0):>5}s] {line}")
            last = line
        if not any(counts.get(s) for s in ("queued", "downloading", "indexing")):
            return
        time.sleep(5)
    raise TimeoutError("indexing did not finish in time")


def wait_for_outbox(account_id: str, timeout_s: float = 300) -> None:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        n = db.scalar("SELECT COUNT(*) FROM usage_events WHERE account_id=? AND status!='sent'", (account_id,), 0)
        if n == 0:
            return
        time.sleep(2)
    print("  warning: some meter events are still pending (is the worker running?)")


API = "http://localhost:8000"


def ask(account_id: str, question: str, mode: str, *, video_id: str | None = None) -> None:
    """Ask through the running API when it's up (same path as the product, and the API already
    holds the answer model in memory); otherwise in-process."""
    import httpx

    try:
        from momentsearch.api.deps import console_token

        with httpx.stream("POST", f"{API}/v1/ask", json={"question": question, "mode": mode, "video": video_id},
                          headers={"Authorization": f"Bearer {console_token(account_id)}"}, timeout=180) as r:
            if r.status_code == 200:
                for _ in r.iter_lines():
                    pass
                return
            raise RuntimeError(f"API answered {r.status_code}: {r.read()[:200]!r}")
    except httpx.ConnectError:
        for _ in actions.ask_events(account_id, question=question, mode=mode, video_id=video_id):
            pass


def stage_demo(name: str, email: str, preset: str = "demo", new: bool = False) -> str:
    """`new` stages a clean copy (reusing the indexed footage, so it takes a minute) and hides the old one.
    Use it when rehearsal asks have pulled the credit below the $0.04 the script expects."""
    from momentsearch.billing import ledger

    ensure_stripe_setup()
    old = presets().get(preset) if new else None
    account_id = None if new else presets().get(preset)
    if not account_id:
        print(f"Creating the {preset} account...")
        account_id = create(name, email)
        set_preset(preset, account_id)
    else:
        print(f"{preset} account exists: {account_id}")

    have = {r["external_id"] for r in db.all_("SELECT external_id FROM videos WHERE account_id=? AND external_id IS NOT NULL", (account_id,))}
    todo = [v for v in DEMO_VIDEOS if v not in have]
    print(f"Queueing {len(todo)} of {len(DEMO_VIDEOS)} videos...")
    for vid in todo:
        try:
            out = actions.add_link(account_id, f"https://www.youtube.com/watch?v={vid}")
            for q in out["queued"]:
                print(f"  queued {q['video_id']}  {q['duration_s'] / 60:5.1f} min  {q['title'][:60]}")
        except Exception as e:  # noqa: BLE001
            print(f"  skipped {vid}: {e}")
    wait_for_jobs(account_id)
    wait_for_outbox(account_id)

    bal = ledger.balance(account_id)["balance_micro"]
    print(f"Credit left after indexing: ${usd(bal)}")
    # Trim to the target with real asks: answers first ($0.022), then Clips-only searches ($0.002).
    ask_price = actions.price("retrievals") + actions.price("answers_generated")
    asked = {r["question"] for r in db.all_("SELECT question FROM answers WHERE account_id=? AND mode='answer'", (account_id,))}
    for q in [q for q in HISTORY_QUESTIONS if q not in asked]:
        if bal - ask_price < TARGET_LEFT_MICRO:
            break
        ask(account_id, q, "answer")
        bal = ledger.balance(account_id)["balance_micro"]
        print(f"  asked: {q}  (left ${usd(bal)})")
    i = 0
    price = actions.price("retrievals")
    while bal - price >= TARGET_LEFT_MICRO - 1 and i < 400:
        q = CLIP_SEARCHES[i % len(CLIP_SEARCHES)]
        ask(account_id, q, "clips")
        bal = ledger.balance(account_id)["balance_micro"]
        i += 1
    print(f"Ran {i} clip searches. Credit left: ${usd(bal)} (target ${usd(TARGET_LEFT_MICRO)})")
    wait_for_outbox(account_id)
    if old:
        hide([old])
    return account_id


def stage_backup(name: str, email: str) -> None:
    """The fallback customer: same library as the demo, with its test clock already advanced to a finalized invoice."""
    from momentsearch.billing import testclock

    account_id = stage_demo(name, email, preset="backup")
    st = testclock.fast_forward_status(account_id)
    if st.get("state") == "done":
        print("Backup already fast-forwarded.")
        return
    print("Fast-forwarding the backup customer's test clock (35-200 s)...")
    res = testclock.fast_forward(account_id)
    inv = res.get("invoice") or {}
    print(f"  invoice {inv.get('number')} {inv.get('status')}  credits ${usd(inv.get('credits_applied_micro') or 0)}  {inv.get('hosted_url')}")


AGENCY_CLIENTS = [  # client name, email, the demo videos from their channel
    ("MKBHD", "mkbhd@clients.momentsearch.test", DEMO_VIDEOS[0:8]),
    ("carwow", "carwow@clients.momentsearch.test", DEMO_VIDEOS[8:15]),
    ("Short Circuit", "shortcircuit@clients.momentsearch.test", DEMO_VIDEOS[15:22]),
]


def stage_agency(name: str, email: str, new: bool = False) -> None:
    """An agency with 3 client Creators. Each client is its own Stripe customer with its own invoice.
    Footage already indexed for the demo account is reused (same vectors), and still billed to each client.
    `new` stages a clean agency (empty history, fresh billing period) and hides the old one."""
    ensure_stripe_setup()
    old = presets().get("agency") if new else None
    agency_id = None if new else presets().get("agency")
    if not agency_id:
        print("Creating the agency account...")
        agency_id = create(name, email, kind="agency")
        set_preset("agency", agency_id)
    have = {r["name"]: r["id"] for r in db.all_("SELECT id, name FROM accounts WHERE parent_account_id=?", (agency_id,))}
    for cname, cemail, vids in AGENCY_CLIENTS:
        cid = have.get(cname)
        if not cid:
            print(f"Creating client {cname}...")
            cid = create(cname, cemail)
            with db.tx() as c:
                c.execute("UPDATE accounts SET parent_account_id=? WHERE id=?", (agency_id, cid))
        got = {r["external_id"] for r in db.all_("SELECT external_id FROM videos WHERE account_id=?", (cid,))}
        for vid in vids:
            if vid in got:
                continue
            try:
                out = actions.add_link(cid, f"https://www.youtube.com/watch?v={vid}")
                for q in out["queued"]:
                    print(f"  {cname}: queued {q['title'][:60]}")
            except Exception as e:  # noqa: BLE001
                print(f"  {cname}: skipped {vid}: {e}")
    for cid in [r["id"] for r in db.all_("SELECT id FROM accounts WHERE parent_account_id=?", (agency_id,))]:
        wait_for_jobs(cid)
        wait_for_outbox(cid)
    if old:
        hide([old])


def stage_fresh(name: str, email: str, new: bool = False) -> None:
    ensure_stripe_setup()
    if presets().get("fresh") and not new:
        print(f"Fresh account exists: {presets()['fresh']}")
        return
    print("Creating the fresh account...")
    set_preset("fresh", create(name, email))


def stage_business(name: str, email: str, new: bool = False) -> None:
    """The live camera demo: a business with the $5 credit and no videos. Live minutes bill from it."""
    ensure_stripe_setup()
    old = presets().get("business") if new else None
    if presets().get("business") and not new:
        print(f"Business account exists: {presets()['business']}")
        return
    print("Creating the business account...")
    set_preset("business", create(name, email, kind="business"))
    if old:
        hide([old])


REVIEWER_CREDIT_MICRO = 20_000_000  # on top of the $5 signup credit: hundreds of questions and hours of Live
REVIEWER_QUESTIONS = HISTORY_QUESTIONS[:4]


def stage_reviewer(name: str, email: str, new: bool = False) -> str:
    """The account the public link opens for reviewers (people or AI agents) and the guided demo at /demo.
    Same 22-video library as the demo account (reused, so it takes a minute), plus extra promotional credit
    so nobody walking through it hits the out-of-credit screen. `new` stages a clean copy and hides the old one."""
    from momentsearch.billing import ledger
    from momentsearch.billing.ledger import account_now
    from momentsearch.billing.provider import get_provider
    from momentsearch.ids import new_id

    ensure_stripe_setup()
    old = presets().get("reviewer") if new else None
    account_id = None if new else presets().get("reviewer")
    if not account_id:
        print("Creating the reviewer account...")
        account_id = create(name, email)
        acct = db.one("SELECT stripe_customer_id FROM accounts WHERE id=?", (account_id,))
        g = get_provider().grant_credit(acct["stripe_customer_id"], REVIEWER_CREDIT_MICRO, category="promotional",
                                        name="Reviewer credit", idempotency_key=f"ms-reviewer-{account_id}",
                                        metadata={"account_id": account_id, "ms_source": "reviewer"})
        with db.tx() as c:
            c.execute("INSERT INTO credit_grants(id, account_id, stripe_credit_grant_id, amount_micro, category, name, created_at) "
                      "VALUES(?,?,?,?,?,?,?)", (new_id("cg"), account_id, g["id"], g["amount_micro"], "promotional", g["name"],
                                                account_now(account_id, c)))
        set_preset("reviewer", account_id)
    else:
        print(f"Reviewer account exists: {account_id}")
    have = {r["external_id"] for r in db.all_("SELECT external_id FROM videos WHERE account_id=? AND external_id IS NOT NULL", (account_id,))}
    for vid in [v for v in DEMO_VIDEOS if v not in have]:
        try:
            out = actions.add_link(account_id, f"https://www.youtube.com/watch?v={vid}")
            for q in out["queued"]:
                print(f"  queued {q['title'][:60]}")
        except Exception as e:  # noqa: BLE001
            print(f"  skipped {vid}: {e}")
    wait_for_jobs(account_id)
    asked = {r["question"] for r in db.all_("SELECT question FROM answers WHERE account_id=? AND mode='answer'", (account_id,))}
    for q in [q for q in REVIEWER_QUESTIONS if q not in asked]:
        ask(account_id, q, "answer")
        print(f"  asked: {q}")
    wait_for_outbox(account_id)
    print(f"Reviewer account ready: {account_id}, credit ${usd(ledger.balance(account_id)['balance_micro'])}")
    if old:
        hide([old])
    return account_id


def hide(account_ids: list[str], show: bool = False) -> None:
    """Keep test accounts out of the console's account switcher (their clients too). They still work."""
    hidden = set(db.kv_get("console_hidden", []) or [])
    for aid in account_ids:
        if not db.scalar("SELECT 1 FROM accounts WHERE id=?", (aid,)):
            print(f"No account {aid}")
            continue
        (hidden.discard if show else hidden.add)(aid)
    with db.tx():
        db.kv_set("console_hidden", sorted(hidden))
    print(f"Hidden from the switcher: {', '.join(sorted(hidden)) or 'none'}")


def status() -> None:
    from momentsearch.billing import ledger

    for name, account_id in presets().items():
        a = db.one("SELECT name, stripe_customer_id, test_clock_id FROM accounts WHERE id=?", (account_id,))
        if not a:
            print(f"{name}: {account_id} (missing)")
            continue
        v = db.one("SELECT COUNT(*) n, COALESCE(SUM(duration_s),0) s FROM videos WHERE account_id=? AND status='ready'", (account_id,))
        pend = db.scalar("SELECT COUNT(*) FROM usage_events WHERE account_id=? AND status!='sent'", (account_id,), 0)
        bal = ledger.balance(account_id)
        print(f"{name:6} {account_id}  {a['name']}  {a['stripe_customer_id']}  videos={v['n']} ({v['s'] / 60:.0f} min)"
              f"  credit=${usd(bal['balance_micro'])}  unsent={pend}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["demo", "fresh", "business", "agency", "backup", "reviewer", "status", "hide", "show"])
    ap.add_argument("ids", nargs="*", help="hide/show: account ids")
    ap.add_argument("--name")
    ap.add_argument("--email")
    ap.add_argument("--new", action="store_true", help="demo/fresh/business/agency: replace the staged account with a brand-new one")
    args = ap.parse_args()
    db.init()
    if args.what == "demo":
        stage_demo(args.name or "Review Studio", args.email or "studio@momentsearch.test", new=args.new)
    elif args.what == "backup":
        stage_backup(args.name or "Review Studio (backup)", args.email or "backup@momentsearch.test")
    elif args.what == "agency":
        stage_agency(args.name or "Northstar Media", args.email or "ops@northstar.test", new=args.new)
    elif args.what == "fresh":
        stage_fresh(args.name or "New Creator", args.email or "new@momentsearch.test", new=args.new)
    elif args.what == "business":
        stage_business(args.name or "Apex Components", args.email or "floor@apexcomponents.test", new=args.new)
    elif args.what == "reviewer":
        stage_reviewer(args.name or "Review Studio (guest)", args.email or "guest@momentsearch.test", new=args.new)
    elif args.what in ("hide", "show"):
        hide(args.ids, show=args.what == "show")
    else:
        status()


if __name__ == "__main__":
    main()
