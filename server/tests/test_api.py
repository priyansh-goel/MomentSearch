"""API + actions behavior with the models and Stripe stubbed out.

Checks the money rules end to end: what gets billed, what doesn't, and that the
402 comes back before any work starts.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from momentsearch import actions, db
from momentsearch.engine import answer as engine_answer
from momentsearch.engine import media
from momentsearch.engine import retrieve as engine_retrieve
from momentsearch.ids import new_id


def _moment(n: int, video_id: str) -> dict:
    return {"n": n, "video_id": video_id, "title": "T", "channel": "C", "start_s": 8.0 * n, "end_s": 8.0 * n + 8,
            "score": 1 - n / 10, "signals": {"visual": 0.5, "speech": 0.5, "keyword": 0.5},
            "thumbnail_url": f"/thumbs/{video_id}/{8000 * n}.jpg", "transcript": f"line {n}",
            "play_url": f"/media/{video_id}.mp4#t={8 * n},{8 * n + 8}", "segment_ids": []}


@pytest.fixture()
def env(monkeypatch, tmp_path):
    db.init()
    acct = new_id("acct")
    idx = new_id("idx")
    vid = new_id("vid")
    now = time.time()
    media_file = tmp_path / "v.mp4"
    media_file.write_bytes(b"\0" * 2048)
    with db.tx() as c:
        c.execute("INSERT INTO accounts(id, name, created_at, period_start, period_end) VALUES(?,?,?,?,?)",
                  (acct, "Test", now, now - 3600, now + 30 * 86400))
        c.execute("INSERT INTO indexes(id, account_id, name, created_at) VALUES(?,?,?,?)", (idx, acct, "Main", now))
        c.execute("INSERT INTO credit_grants(id, account_id, amount_micro, category, name, created_at) VALUES(?,?,?,?,?,?)",
                  (new_id("cg"), acct, 5_000_000, "promotional", "Signup credit", now))
        c.execute("INSERT INTO videos(id, account_id, index_id, title, duration_s, media_path, status, segments, created_at)"
                  " VALUES(?,?,?,?,?,?, 'ready', 10, ?)", (vid, acct, idx, "Video", 80.0, str(media_file), now))

    monkeypatch.setattr(engine_retrieve, "retrieve",
                        lambda a, i, q, limit=10, video_id=None: {"moments": [_moment(n, vid) for n in range(1, 8)][:limit],
                                                                 "took_ms": 12, "language": "en"})

    def fake_stream(question, moments, cancel):
        for w in ["The ", "answer ", "is ", "here [1]."]:
            if cancel.is_set():
                return
            yield {"type": "delta", "text": w}
        yield {"type": "done", "text": "The answer is here [1].", "citations": [1], "model": "fake", "first_token_ms": 5, "total_ms": 9}

    monkeypatch.setattr(engine_answer, "stream_answer", fake_stream)

    def fake_export(src: Path, a: float, b: float, dest: Path) -> int:
        dest.write_bytes(b"\1" * 4096)
        return 4096

    monkeypatch.setattr(media, "export_clip", fake_export)

    from momentsearch.api.app import app
    from momentsearch.api.deps import console_token

    client = TestClient(app)
    return {"acct": acct, "idx": idx, "vid": vid, "client": client, "h": {"Authorization": f"Bearer {console_token(acct)}"}}


def _events(text: str) -> list[tuple[str, dict]]:
    out = []
    for block in text.strip().split("\n\n"):
        lines = dict(l.split(": ", 1) for l in block.splitlines() if ": " in l and not l.startswith(":"))
        if "event" in lines:
            out.append((lines["event"], json.loads(lines["data"])))
    return out


def _usage(acct: str) -> list[dict]:
    return [dict(r) for r in db.all_("SELECT meter, value, cost_micro, status FROM usage_events WHERE account_id=?", (acct,))]


def test_ask_bills_retrieval_and_answer(env):
    r = env["client"].post("/v1/ask", json={"question": "what happened"}, headers=env["h"])
    assert r.status_code == 200
    ev = _events(r.text)
    kinds = [e for e, _ in ev]
    assert kinds[0] == "retrieval" and kinds[-1] == "answer.done"
    assert sum(1 for k in kinds if k == "answer.delta") == 4
    done = ev[-1][1]
    assert done["usage"]["meter"] == "answers_generated" and done["citations"] == [1]
    meters = sorted(u["meter"] for u in _usage(env["acct"]))
    assert meters == ["answers_generated", "retrievals"]
    row = db.one("SELECT status, answer_text, kept_json FROM answers WHERE id=?", (done["answer_id"],))
    # Scores fall 0.9, 0.8, 0.7...: only clips within 80% of the best one go into the answer.
    assert ev[0][1]["used"] == [1, 2]
    assert row["status"] == "done" and "[1]" in row["answer_text"] and json.loads(row["kept_json"]) == [1, 2]


def test_clips_only_bills_one_retrieval(env):
    r = env["client"].post("/v1/ask", json={"question": "laughing", "mode": "clips"}, headers=env["h"])
    kinds = [e for e, _ in _events(r.text)]
    assert kinds == ["retrieval", "done"]
    assert [u["meter"] for u in _usage(env["acct"])] == ["retrievals"]


def test_cancelled_answer_is_not_billed(env):
    cancel = threading.Event()
    kinds = []
    for event, data in actions.ask_events(env["acct"], question="q", cancel=cancel):
        kinds.append(event)
        if event == "retrieval":
            cancel.set()
    assert kinds[-1] == "answer.cancelled"
    assert [u["meter"] for u in _usage(env["acct"])] == ["retrievals"]


def test_402_before_stream_when_credit_is_short(env):
    with db.tx() as c:  # leave $0.010
        c.execute("UPDATE credit_grants SET amount_micro=10000 WHERE account_id=?", (env["acct"],))
    r = env["client"].post("/v1/ask", json={"question": "q"}, headers=env["h"])
    assert r.status_code == 402
    err = r.json()["error"]
    assert err["type"] == "insufficient_credit"
    assert err["message"] == "This question needs $0.022 and $0.01 of credit is left." or "needs $0.022" in err["message"]
    assert err["topup_url"]
    assert _usage(env["acct"]) == []
    # Clips only still fits ($0.002)
    r = env["client"].post("/v1/ask", json={"question": "q", "mode": "clips"}, headers=env["h"])
    assert r.status_code == 200


def test_reanswer_from_kept_clips_bills_only_the_answer(env):
    r = env["client"].post("/v1/retrieve", json={"question": "q", "limit": 7}, headers=env["h"])
    assert r.status_code == 200 and len(r.json()["moments"]) == 7
    rid = r.json()["id"]
    r = env["client"].post("/v1/answer", json={"answer_id": rid, "keep": [2, 6]}, headers=env["h"])
    ev = _events(r.text)
    assert ev[0][0] == "retrieval" and ev[0][1]["usage"] is None and ev[-1][0] == "answer.done"
    assert sorted(u["meter"] for u in _usage(env["acct"])) == ["answers_generated", "retrievals"]
    kept = json.loads(db.scalar("SELECT kept_json FROM answers WHERE id=?", (ev[-1][1]["answer_id"],)))
    assert kept == [2, 6]


def test_clip_repeat_same_day_is_free(env):
    body = {"video": env["vid"], "start_s": 16, "end_s": 24}
    a = env["client"].post("/v1/clips", json=body, headers=env["h"]).json()
    b = env["client"].post("/v1/clips", json=body, headers=env["h"]).json()
    assert a["reused"] is False and b["reused"] is True and a["ledger_id"] == b["ledger_id"]
    assert [u["meter"] for u in _usage(env["acct"])] == ["clip_exports"]
    assert db.scalar("SELECT downloads FROM clips WHERE id=?", (a["id"],)) == 2


def test_idempotency_key_replays(env):
    h = {**env["h"], "Idempotency-Key": "abc-123"}
    a = env["client"].post("/v1/retrieve", json={"question": "q"}, headers=h)
    b = env["client"].post("/v1/retrieve", json={"question": "q"}, headers=h)
    assert a.json() == b.json() and b.headers.get("idempotent-replayed") == "true"
    assert len(_usage(env["acct"])) == 1


def test_bad_key_is_401(env):
    r = env["client"].get("/v1/videos", headers={"Authorization": "Bearer ms_test_nope"})
    assert r.status_code == 401 and r.json()["error"]["type"] == "authentication_error"


def test_state_snapshot_shape(env):
    env["client"].post("/v1/ask", json={"question": "q"}, headers=env["h"])
    st = env["client"].get("/v1/console/state", headers=env["h"]).json()
    assert st["account"]["id"] == env["acct"]
    assert {"ledger", "grants", "videos", "answers", "sync", "credit", "prices", "fastForward"} <= set(st)
    assert st["credit"]["balanceMicro"] == pytest.approx(5_000_000 - 22_000)
    assert st["answers"][0]["moments"][0]["n"] == 1
