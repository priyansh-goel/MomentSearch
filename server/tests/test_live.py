"""Live monitoring: the alert rules, and per-minute billing through the usage ledger."""

from __future__ import annotations

import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from momentsearch import db, live
from momentsearch.billing import ledger
from momentsearch.billing.provider import set_provider
from momentsearch.ids import new_id
from test_billing import FakeProvider, make_account  # the shared fake Stripe


def det(label: str, box: list[float], conf: float = 0.8, **kw) -> dict:
    return {"label": label, "conf": conf, "box": box, **kw}


def rules(**patch) -> list[dict]:
    return live.merge_rules(live.default_rules(), patch)


# ---------------------------------------------------------------- rules


def test_phone_rule_says_when_the_phone_is_in_someones_hand():
    person = det("person", [0.2, 0.1, 0.6, 0.95])
    phone = det("cell phone", [0.35, 0.45, 0.42, 0.55], 0.7)
    out = live.evaluate(rules(), [person, phone], time.time(), {})
    assert "phone" in out and "in someone's hand" in out["phone"]["detail"]
    assert phone["rule"] == "phone"


def test_weak_phone_guesses_are_ignored():
    out = live.evaluate(rules(), [det("cell phone", [0.1, 0.1, 0.2, 0.2], 0.2)], time.time(), {})
    assert "phone" not in out


def test_zone_needs_a_real_overlap_and_a_drawn_zone():
    person = det("person", [0.0, 0.0, 0.3, 1.0])
    assert "zone" not in live.evaluate(rules(zone={"enabled": True}), [person], time.time(), {})  # no zone drawn yet
    r = rules(zone={"enabled": True, "zone": [0.25, 0.0, 1.0, 1.0]})
    assert "zone" not in live.evaluate(r, [person], time.time(), {})  # a sliver over the line doesn't count
    r = rules(zone={"enabled": True, "zone": [0.1, 0.0, 1.0, 1.0]})
    assert "zone" in live.evaluate(r, [person], time.time(), {})


def test_crowd_counts_people_over_the_limit():
    people = [det("person", [i * 0.2, 0.1, i * 0.2 + 0.15, 0.9]) for i in range(3)]
    assert "crowd" not in live.evaluate(rules(), people, time.time(), {})
    assert "crowd" in live.evaluate(rules(crowd={"enabled": True, "max": 2}), people, time.time(), {})
    assert "crowd" not in live.evaluate(rules(crowd={"enabled": False, "max": 2}), people, time.time(), {})


def test_unattended_fires_after_the_wait():
    r = rules(unattended={"enabled": True, "after_s": 5})
    states: dict = {}
    t = 1000.0
    assert "unattended" not in live.evaluate(r, [], t, states)
    assert "unattended" not in live.evaluate(r, [], t + 4, states)
    assert "unattended" in live.evaluate(r, [], t + 6, states)
    assert "unattended" not in live.evaluate(r, [det("person", [0.1, 0.1, 0.5, 0.9])], t + 7, states)


def test_custom_watch_words_only_match_open_vocab_boxes():
    r = rules(custom={"enabled": True, "prompts": ["Hard Hat", "hard hat", "  ", "safety vest"]})
    assert next(x for x in r if x["id"] == "custom")["prompts"] == ["hard hat", "safety vest"]
    out = live.evaluate(r, [det("hard hat", [0.1, 0.1, 0.2, 0.2], 0.5, custom=True)], time.time(), {})
    assert out["custom"]["detail"] == "hard hat"


def test_disabled_rules_stay_quiet_and_bad_input_is_clamped():
    r = rules(phone={"enabled": False}, crowd={"max": 999}, zone={"zone": [0.5, 0.5, 0.505, 0.9]})
    assert "phone" not in live.evaluate(r, [det("cell phone", [0.1, 0.1, 0.2, 0.2])], time.time(), {})
    assert next(x for x in r if x["id"] == "crowd")["max"] == 50
    assert next(x for x in r if x["id"] == "zone").get("zone") is None  # too thin to be a zone


# ---------------------------------------------------------------- billing


@pytest.fixture()
def fake():
    db.init()
    p = FakeProvider()
    set_provider(p)  # type: ignore[arg-type]
    yield p
    set_provider(None)


def _session(account_id: str) -> live.Session:
    row = {"id": new_id("live"), "account_id": account_id, "name": "Line 2", "source": "phone", "started_at": time.time(),
           "rules_json": "{}"}
    with db.tx() as c:
        c.execute("INSERT INTO live_sessions(id, account_id, name, source, status, rules_json, started_at) VALUES(?,?,?,?, 'live', ?, ?)",
                  (row["id"], account_id, row["name"], row["source"], row["rules_json"], row["started_at"]))
    return live.Session(row, publish_token="t")


def _rows(sid: str) -> list:
    return db.all_("SELECT id, meter, value FROM usage_events WHERE source_type='live' AND source_id=? ORDER BY created_at", (sid,))


def test_each_watched_minute_is_one_usage_row_and_the_rest_rounds_up(fake):
    aid = make_account()
    s = _session(aid)
    s.active_s = 130.0
    s._bill_full_minutes()
    s._bill_full_minutes()  # a second tick bills nothing new
    rows = _rows(s.id)
    assert [(r["meter"], r["value"]) for r in rows] == [("live_minutes", 1.0), ("live_minutes", 1.0)]
    assert [r["id"] for r in rows] == [f"use_live_{s.id}_1", f"use_live_{s.id}_2"]
    s.status = "stopped"
    s._bill_rest()
    rows = _rows(s.id)
    assert rows[-1]["value"] == pytest.approx(0.2)  # 10 s rounds up to 0.2 min (ceil to 0.1)
    assert db.one("SELECT status, billed_s FROM live_sessions WHERE id=?", (s.id,))["status"] == "stopped"


def test_running_out_of_credit_cuts_the_camera_off_with_a_topup_link(fake, monkeypatch):
    aid = make_account()
    monkeypatch.setattr(live, "_price_micro", lambda: 6_000_000.0)  # the next minute costs more than the $5 left
    monkeypatch.setattr("momentsearch.billing.checkout.create_topup_session", lambda *a, **k: "https://checkout.test/x")
    s = _session(aid)
    s.active_s = 61.0
    s._bill_full_minutes()
    assert s.cutoff and s.cutoff["error"]["type"] == "insufficient_credit"
    assert s.cutoff["error"]["topup_url"] == "https://checkout.test/x"
    assert len(_rows(s.id)) == 1


def test_a_restart_bills_the_leftover_and_closes_the_session(fake):
    aid = make_account()
    s = _session(aid)
    with db.tx() as c:
        c.execute("UPDATE live_sessions SET active_s=95, billed_s=60 WHERE id=?", (s.id,))
    assert live.recover_on_startup() >= 1
    row = db.one("SELECT status, stop_reason FROM live_sessions WHERE id=?", (s.id,))
    assert (row["status"], row["stop_reason"]) == ("stopped", "restart")
    assert _rows(s.id)[-1]["value"] == pytest.approx(0.6)


# ---------------------------------------------------------------- API


def test_start_needs_credit_and_returns_a_phone_link(fake, monkeypatch):
    from momentsearch.api.app import app
    from momentsearch.api.deps import console_token

    monkeypatch.setenv("MS_API_LOOPS", "0")
    monkeypatch.setenv("MS_WARM", "0")
    aid = make_account()
    with TestClient(app) as client:
        h = {"Authorization": f"Bearer {console_token(aid)}"}
        r = client.post("/v1/live/sessions", json={"name": "Line 2", "source": "phone"}, headers=h)
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["status"] == "live" and "/cam/" in out["phone_url"] and "k=" in out["phone_url"]
        assert client.get("/v1/live/sessions", headers=h).json()["data"][0]["id"] == out["id"]
        r = client.patch(f"/v1/live/sessions/{out['id']}", json={"rules": {"crowd": {"max": 1}}}, headers=h)
        assert next(x for x in r.json()["rules"] if x["id"] == "crowd")["max"] == 1
        r = client.post(f"/v1/live/sessions/{out['id']}/stop", headers=h)
        assert r.json()["status"] == "stopped"

        broke = make_account()
        with db.tx() as c:
            c.execute("DELETE FROM credit_grants WHERE account_id=?", (broke,))
        r = client.post("/v1/live/sessions", json={}, headers={"Authorization": f"Bearer {console_token(broke)}"})
        assert r.status_code == 402 and r.json()["error"]["type"] == "insufficient_credit"


def test_other_accounts_cant_see_a_session(fake, monkeypatch):
    from momentsearch.api.app import app
    from momentsearch.api.deps import console_token

    monkeypatch.setenv("MS_API_LOOPS", "0")
    monkeypatch.setenv("MS_WARM", "0")
    a, b = make_account(), make_account()
    with TestClient(app) as client:
        sid = client.post("/v1/live/sessions", json={}, headers={"Authorization": f"Bearer {console_token(a)}"}).json()["id"]
        r = client.get(f"/v1/live/sessions/{sid}", headers={"Authorization": f"Bearer {console_token(b)}"})
        assert r.status_code == 404
        client.post(f"/v1/live/sessions/{sid}/stop", headers={"Authorization": f"Bearer {console_token(a)}"})


def test_ledger_balance_counts_live_minutes(fake):
    aid = make_account()
    before = ledger.balance(aid)["balance_micro"]
    s = _session(aid)
    s.active_s = 60.0
    s._bill_full_minutes()
    assert ledger.balance(aid)["balance_micro"] < before


def test_blades_need_a_confident_detection():
    weak = det("scissors", [0.3, 0.3, 0.4, 0.4], 0.42)
    assert "blade" not in live.evaluate(rules(), [weak], time.time(), {})
    assert "blade" in live.evaluate(rules(), [det("knife", [0.3, 0.3, 0.4, 0.4], 0.7)], time.time(), {})


def test_a_dropped_camera_closes_its_open_alerts(fake):
    import asyncio

    aid = make_account()
    s = _session(aid)
    inc = {"id": new_id("inc"), "session_id": s.id, "rule": "phone", "title": "Phone use", "detail": "1 phone in view",
           "severity": "high", "started_at": time.time() - 5, "ended_at": None, "peak_conf": 0.8, "snapshot": None}
    with db.tx() as c:
        c.execute("INSERT INTO live_incidents(id, session_id, account_id, rule, title, detail, severity, started_at, peak_conf)"
                  " VALUES(?,?,?,?,?,?,?,?,?)", (inc["id"], s.id, aid, "phone", inc["title"], inc["detail"], "high", inc["started_at"], 0.8))
    st = s.states.setdefault("phone", live.RuleState())
    st.incident, st.last_true = inc, time.time() - 3
    asyncio.run(s._close_open_incidents(time.time()))
    assert st.incident is None
    assert db.scalar("SELECT ended_at FROM live_incidents WHERE id=?", (inc["id"],)) is not None


# ---------------------------------------------------------------- feeds: at most 3, added by QR, kept until removed


def _client_for(monkeypatch):
    from momentsearch.api.app import app

    monkeypatch.setenv("MS_API_LOOPS", "0")
    monkeypatch.setenv("MS_WARM", "0")
    return TestClient(app)


def test_an_account_has_five_cameras_at_most(fake, monkeypatch):
    from momentsearch.api.deps import console_token

    assert live.MAX_FEEDS == 5
    aid = make_account()
    h = {"Authorization": f"Bearer {console_token(aid)}"}
    with _client_for(monkeypatch) as client:
        made = [client.post("/v1/live/sessions", json={}, headers=h).json() for _ in range(5)]
        assert [m["name"] for m in made] == [f"Camera {i}" for i in range(1, 6)]
        r = client.post("/v1/live/sessions", json={}, headers=h)
        assert r.status_code == 409 and r.json()["error"]["type"] == "feeds_full" and r.json()["error"]["max"] == 5
        client.post(f"/v1/live/sessions/{made[1]['id']}/stop", headers=h)
        again = client.post("/v1/live/sessions", json={}, headers=h).json()
        assert again["name"] == "Camera 2"  # the freed name comes back
        for m in (made[0], *made[2:], again):
            client.post(f"/v1/live/sessions/{m['id']}/stop", headers=h)


def test_a_sample_feed_plays_a_clip_like_any_camera(fake, monkeypatch):
    from momentsearch import live_samples
    from momentsearch.api.deps import console_token

    assert len(live_samples.clips()) >= 4
    aid = make_account()
    h = {"Authorization": f"Bearer {console_token(aid)}"}

    def wait(ok, s=10.0):
        end = time.time() + s
        while time.time() < end and not ok():
            time.sleep(0.05)
        return ok()

    with _client_for(monkeypatch) as client:
        assert client.get("/v1/live/join", headers=h).json()["samples"] == len(live_samples.clips())
        a = client.post("/v1/live/sample", headers=h).json()
        b = client.post("/v1/live/sample", headers=h).json()
        assert a["source"] == "sample" and [a["name"], b["name"]] == ["Camera 1", "Camera 2"]
        assert live_samples._playing[a["id"]] != live_samples._playing[b["id"]]  # each click shows a new clip
        assert wait(lambda: live.get(a["id"]).camera_connected())  # frames are arriving, like a phone's
        more = [client.post("/v1/live/sample", headers=h).status_code for _ in range(4)]
        assert more == [200, 200, 200, 409]  # samples count toward the 5-camera cap
        ids = [s.id for s in live.live_for(aid)]
        for sid in ids:
            client.post(f"/v1/live/sessions/{sid}/stop", headers=h)
        assert wait(lambda: not any(sid in live_samples._playing for sid in ids))  # removing one stops its clip


def test_default_enabled_alert_rules():
    enabled = {rule["id"] for rule in live.default_rules() if rule["enabled"]}
    assert enabled == {"phone", "drink", "bag", "crowd", "blade"}


def test_a_phone_joins_by_qr_and_gets_its_own_feed_back(fake, monkeypatch):
    from momentsearch.api.deps import console_token

    aid = make_account()
    h = {"Authorization": f"Bearer {console_token(aid)}"}
    with _client_for(monkeypatch) as client:
        info = client.get("/v1/live/join", headers=h).json()
        assert info["max"] == 5 and info["feeds"] == 0 and "/cam/join?j=" in info["url"]
        j = info["url"].split("j=", 1)[1]
        assert client.get("/v1/live/join/qr.svg", headers=h).text.startswith("<svg")

        assert client.post("/v1/live/join", json={"j": j[:-1] + ("0" if j[-1] != "0" else "1")}).status_code == 403
        assert client.post("/v1/live/join", json={"j": f"acct_nope.{j.split('.')[-1]}"}).status_code == 403

        first = client.post("/v1/live/join", json={"j": j}).json()
        assert first["name"] == "Camera 1" and first["k"]
        # The phone went back and scanned again: same feed, no new one.
        back = client.post("/v1/live/join", json={"j": j, "id": first["id"], "k": first["k"]}).json()
        assert back["id"] == first["id"]
        # A wrong key can't take someone else's feed; it just adds a new one.
        other = client.post("/v1/live/join", json={"j": j, "id": first["id"], "k": "guess"}).json()
        assert other["id"] != first["id"]
        rest = [client.post("/v1/live/join", json={"j": j}).json() for _ in range(3)]
        r = client.post("/v1/live/join", json={"j": j})
        assert r.status_code == 409
        assert client.get("/v1/live/join", headers=h).json()["feeds"] == 5
        for f in (first, other, *rest):
            client.post(f"/v1/live/sessions/{f['id']}/stop", headers=h)

        broke = make_account()
        with db.tx() as c:
            c.execute("DELETE FROM credit_grants WHERE account_id=?", (broke,))
        bj = client.get("/v1/live/join", headers={"Authorization": f"Bearer {console_token(broke)}"}).json()["url"].split("j=", 1)[1]
        r = client.post("/v1/live/join", json={"j": bj})
        assert r.status_code == 402 and r.json()["error"]["type"] == "insufficient_credit"


def test_a_new_camera_copies_the_first_cameras_rules_but_not_its_zone(fake, monkeypatch):
    from momentsearch.api.deps import console_token

    aid = make_account()
    h = {"Authorization": f"Bearer {console_token(aid)}"}
    with _client_for(monkeypatch) as client:
        one = client.post("/v1/live/sessions", json={}, headers=h).json()
        client.patch(f"/v1/live/sessions/{one['id']}", headers=h,
                     json={"rules": {"crowd": {"max": 1}, "custom": {"prompts": ["hard hat"]}, "zone": {"zone": [0.1, 0.1, 0.5, 0.5]}}})
        two = client.post("/v1/live/sessions", json={}, headers=h).json()
        by = {r["id"]: r for r in two["rules"]}
        assert by["crowd"]["max"] == 1 and by["custom"]["prompts"] == ["hard hat"] and by["zone"]["zone"] is None
        # The alert log lists every camera's alerts with the camera's name.
        with db.tx() as c:
            c.execute("INSERT INTO live_incidents(id, session_id, account_id, rule, title, detail, severity, started_at, peak_conf)"
                      " VALUES(?,?,?,?,?,?,?,?,?)", (new_id("inc"), two["id"], aid, "phone", "Phone use", "1 phone in view", "high", time.time(), 0.8))
        log = client.get("/v1/live/incidents", headers=h).json()["data"]
        assert log[0]["camera"] == "Camera 2" and log[0]["session_id"] == two["id"]
        assert client.get(f"/v1/live/incidents?session={one['id']}", headers=h).json()["data"] == []
        for s in (one, two):
            client.post(f"/v1/live/sessions/{s['id']}/stop", headers=h)


# ---------------------------------------------------------------- alert clips: recorded, saved to the Library, indexed


def _jpeg(i: int, w: int = 320, h: int = 180) -> bytes:
    import cv2
    import numpy as np

    img = np.full((h, w, 3), (i * 7) % 255, np.uint8)
    cv2.putText(img, str(i), (20, 100), cv2.FONT_HERSHEY_SIMPLEX, 2, (255, 255, 255), 3)
    return cv2.imencode(".jpg", img)[1].tobytes()


def test_a_clip_encodes_to_a_playable_mp4_even_if_the_size_changes(tmp_path):
    from momentsearch import live_clips
    from momentsearch.engine import media

    t0 = time.time()
    frames = [(t0 + i / 8, _jpeg(i, *((320, 180) if i < 20 else (180, 320)))) for i in range(40)]
    out = live_clips.encode(frames, tmp_path / "c.mp4")
    probe = media.probe_file(tmp_path / "c.mp4")
    assert probe["width"] == 320 and probe["height"] == 180
    assert out["duration_s"] == pytest.approx(5.0, abs=0.3) and probe["duration_s"] == pytest.approx(5.0, abs=0.4)


def test_an_alert_clip_lands_in_the_library_queued_for_indexing(fake):
    from momentsearch import live_clips

    aid = make_account()
    s = _session(aid)
    inc = {"id": new_id("inc"), "session_id": s.id, "title": "Phone use"}
    with db.tx() as c:
        c.execute("INSERT INTO live_incidents(id, session_id, account_id, rule, title, severity, started_at) VALUES(?,?,?,?,?,?,?)",
                  (inc["id"], s.id, aid, "phone", "Phone use", "high", time.time()))
    t0 = time.time()
    vid = live_clips.save(aid, s.id, "Camera 2", [inc], [(t0 + i / 8, _jpeg(i)) for i in range(24)])
    v = db.one("SELECT * FROM videos WHERE id=?", (vid,))
    assert v["source_kind"] == "live" and v["channel"] == "Camera 2" and v["title"].startswith("Phone use at ")
    assert v["status"] == "queued" and Path(v["media_path"]).exists() and v["size_bytes"] > 0
    assert db.scalar("SELECT COUNT(*) FROM jobs WHERE video_id=?", (vid,)) == 1
    assert db.scalar("SELECT video_id FROM live_incidents WHERE id=?", (inc["id"],)) == vid


def test_overlapping_alerts_share_one_clip_that_ends_after_the_last_clears(fake, monkeypatch):
    import asyncio

    from momentsearch import live_clips

    saved = []
    monkeypatch.setattr(live_clips, "save", lambda account_id, sid, cam, incs, frames: saved.append((incs, frames)) or "vid_x")
    aid = make_account()
    s = _session(aid)

    async def run():
        t0 = time.time()
        for i in range(40):  # 5 s of video before anything happens
            s.recent.append((t0 - 5 + i / 8, b"j%d" % i))
        a, b = {"id": "inc_a", "title": "Phone use"}, {"id": "inc_b", "title": "Too many people"}
        s._rec_open(a, t0)
        s._rec_open(b, t0 + 0.5)
        assert len(s.rec["frames"]) == 32  # the last 4 s
        a["ended_at"] = t0 + 1
        s._rec_closed(t0 + 1)
        assert s.rec["until"] is None  # b is still going
        b["ended_at"] = t0 + 2
        s._rec_closed(t0 + 2)
        s._rec_tick(t0 + 2.5)
        assert s.rec is not None  # still inside the post-roll
        s._rec_tick(t0 + 2 + live_clips.POST_S)
        assert s.rec is None
        await asyncio.sleep(0.05)

    asyncio.run(run())
    assert len(saved) == 1 and [i["id"] for i in saved[0][0]] == ["inc_a", "inc_b"]
