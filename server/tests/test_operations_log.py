import json
import time
import pytest
from fastapi.testclient import TestClient
from momentsearch import db, operation_records, timing, workspaces
from momentsearch.api.app import app
from momentsearch.api.deps import console_token
from momentsearch.ids import new_id


@pytest.fixture
def tenants(monkeypatch):
    db.init()
    accounts = [new_id("acct"), new_id("acct")]
    with db.tx() as conn:
        for aid in accounts:
            conn.execute(
                "INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)",
                (aid, aid, time.time()),
            )
    return accounts


def request(account, method, path, **kwargs):
    return TestClient(app).request(
        method,
        path,
        headers={"Authorization": "Bearer " + console_token(account)},
        **kwargs,
    )


def submit(account, rows, name="Operations"):
    return request(
        account,
        "POST",
        "/v1/workspace/operations-logs",
        data={"name": name},
        files={"file": ("log.json", json.dumps(rows), "application/json")},
    )


def answers(model, **spec):
    """Script the model's reading of the next timing question."""
    model.on(timing.PLAN, [{"mode": "rank", "direction": "all", **spec}])


LATE = dict(direction="late")
FIFTEEN = dict(direction="late", threshold={"op": "ge", "minutes": 15})


def test_revision_timezone_missing_data_and_saved_audit(tenants, model):
    account, other = tenants
    row = dict(
        operation_id="AL 858",
        event="Dispatch",
        scheduled_at="2026-06-11T23:55:00+05:30",
        actual_at="2026-06-11T18:42:00Z",
        source_ref="Dispatch docket B",
        raw={"released": "18:42Z"},
    )
    assert submit(account, [row]).json()["changed"] == 1
    assert submit(account, [row]).json()["changed"] == 0
    assert submit(other, [{**row, "cause": "Maintenance check"}]).is_success
    q = "Which dispatches were at least 15 minutes late?"
    answers(model, **FIFTEEN)
    result = timing.review(account, q)
    item = result["groups"][0]["items"][0]
    assert item["seconds"] == 1020
    cite = result["citations"][item["proof"][0]]
    assert cite["record"]["raw"] == row["raw"]
    assert request(other, "GET", "/v1/workspace/operations-logs/" + cite["source_id"]).status_code == 404
    assert request(other, "POST", "/v1/workspace/briefs/" + result["brief_id"] + "/save").status_code == 404
    workspaces.save_brief(account, result["brief_id"])
    amended = {**row, "actual_at": "2026-06-11T18:26:00Z", "raw": {"released": "18:26Z"}}
    assert submit(account, [amended]).json()["changed"] == 1
    # The same plan over corrected data gives a different answer: the numbers come from the records.
    assert timing.review(account, q)["count"] == 0
    answers(model, **LATE)
    assert timing.review(account, "Which dispatches ran late?")["groups"][0]["items"][0]["seconds"] == 60
    assert timing.review(other, "Which dispatches ran late?")["groups"][0]["items"][0]["seconds"] == 1020
    # An identifier the log does not hold is reported, never matched to a near neighbour.
    answers(model, unknown=["AB 9999"], **LATE)
    missing = timing.review(account, "Was flight AB 9999 late?")
    assert missing["count"] == 0 and "AB 9999" in missing["headline"]
    # An identifier the question never mentions is ignored.
    answers(model, unknown=["ZZ 1"], **LATE)
    assert timing.review(account, "Which dispatches ran late?")["count"] == 1
    saved = json.loads(db.scalar("SELECT report FROM workspace_briefs WHERE id=? AND saved_at IS NOT NULL", (result["brief_id"],)))
    assert saved["citations"][cite["id"]]["record"]["raw"] == row["raw"]
    rows = request(account, "GET", "/v1/workspace/operations-logs/" + cite["source_id"]).json()["rows"]
    assert rows[0]["record"]["raw"] == amended["raw"]
    assert submit(account, [{**row, "actual_at": None, "status": "Cancelled"}]).is_success
    assert timing.review(account, "Which dispatches ran late?")["comparable"] == 0


def test_invalid_batch_is_atomic_and_cause_requires_source(tenants, model):
    account, _ = tenants
    row = dict(operation_id="Q7", event="Departure", scheduled_at="2026-06-10T15:00:00Z", actual_at="2026-06-10T15:16:00Z")
    for invalid in [
        {"actual_at": "16:00"},
        {"actual_at": "2026-06-10T15:15"},
        {"status": "estimated"},
        {"source_url": "javascript:alert(1)"},
        {"record_id": "a", "video_id": "missing"},
    ]:
        assert submit(account, [row, {**row, **invalid}]).status_code == 400
        assert operation_records.current(account) == []
    assert submit(account, [row]).is_success
    answers(model, **LATE)
    first = timing.review(account, "Which departures were late?")
    answers(model, mode="cause", **LATE)
    why = timing.review(account, "Does the log give a cause?", previous=first, allowed_ids=set(first["citations"]))
    assert "0 of 1" in why["headline"]
    assert submit(account, [{**row, "cause": "Crew briefing overran"}]).is_success
    why = timing.review(account, "Why was the departure late?")
    assert "Crew briefing overran" in why["groups"][0]["items"][0]["reason"]
    answers(model, mode="count", direction="ontime")
    assert timing.review(account, "How many departures were on time?")["count"] == 0


def test_elapsed_requires_one_operation_and_continuous_clock(tenants, tmp_path, model):
    aid, other = tenants
    idx, vid = new_id("idx"), new_id("vid")
    file = tmp_path / "test.mp4"
    file.touch()
    with db.tx() as c:
        c.execute("INSERT INTO indexes(id,account_id,name,created_at) VALUES(?,?,?,?)", (idx, aid, "Default", time.time()))
        c.execute(
            "INSERT INTO videos(id,account_id,index_id,title,source_kind,source_url,status,duration_s,media_path,created_at) VALUES(?,?,?,'Reviewed shot','upload','upload://test','ready',180,?,?)",
            (vid, aid, idx, str(file), time.time()),
        )

    def mark(name, t, **extra):
        return {"operation_id": "Cycle Q", "event": name, "video_id": vid, "offset_s": t,
                "continuous_start_s": 3, "continuous_end_s": 160, **extra}

    a, b = mark("Docked", 25), mark("Released", 104)
    q = "What was the elapsed time between Docked and Released?"
    answers(model, mode="elapsed", start_event="Docked", end_event="Released")
    assert submit(other, [a, b]).status_code == 400
    assert submit(aid, [a, {**b, "continuous_start_s": 100}]).is_success
    assert timing.review(aid, q)["count"] == 0
    assert submit(aid, [b], name="Different camera log").is_success
    assert timing.review(aid, q)["count"] == 0
    assert submit(aid, [b]).is_success
    result = timing.review(aid, q)
    item = result["groups"][0]["items"][0]
    assert item["seconds"] == 79 and len(item["proof"]) == 2
    assert all(result["citations"][ref]["record"]["video"]["id"] == vid for ref in item["proof"])
    # Milestones outside the log's vocabulary cannot be measured.
    answers(model, mode="elapsed", start_event="Docked", end_event="Towed")
    assert timing.review(aid, q)["count"] == 0
    assert submit(aid, [mark("Invalid", 190)]).status_code == 400


def test_parser_rejects_ambiguous_record_identity(tenants):
    a, _ = tenants
    base = dict(operation_id="QX", event="Arrival", actual_at="2026-05-01T00:00:00Z")
    assert (
        submit(a, [base, {**base, "actual_at": "2026-05-01T00:01:00Z"}]).status_code
        == 400
    )
    assert not operation_records.current(a)
    assert submit(
        a, [{**base, "record_id": "A"}, {**base, "record_id": "B"}]
    ).is_success
    assert len(operation_records.current(a)) == 2


def test_departure_review_ranking_date_window_and_on_time(tenants, model):
    a, _ = tenants
    rows = [
        dict(operation_id=f"Shift {i}", event="Departure", scheduled_at=f"2026-04-0{i}T10:00:00Z", actual_at=f"2026-04-0{i}T{clock}:00Z")
        for i, clock in enumerate(["10:17", "10:00", "09:52", "10:05", "10:20"], 1)
    ]
    assert submit(a, rows).is_success
    answers(model, limit=2, **LATE)
    r = timing.review(a, "Which two departures were latest against schedule?")
    assert [i["seconds"] for i in r["groups"][0]["items"]] == [1200, 1020]
    assert "3 of 5 departures" in r["headline"] and "88%" in r["headline"]
    # A date bound applies only when the question names it.
    answers(model, date_from="2026-04-02", date_cue="after 2026-04-01", **LATE)
    assert timing.review(a, "Which departures ran late after 2026-04-01?")["matched"] == 2
    answers(model, date_from="2026-04-02", date_cue="last week", **LATE)
    assert timing.review(a, "Which departures ran late?")["matched"] == 3
    answers(model, direction="ontime")
    assert timing.review(a, "Which departures were on time?")["matched"] == 2
    # A filter the person never asked for is dropped.
    answers(model, filters=[{"field": "operation_id", "values": ["Shift 5"], "cue": "Shift 5"}], **LATE)
    assert timing.review(a, "Which departures ran late?")["matched"] == 3
    assert timing.review(a, "Did Shift 5 run late?")["matched"] == 1
    two = r["groups"][0]["items"][1]["proof"][0]
    answers(model, mode="cause", **LATE)
    focus = timing.review(a, "Why was this flight late?", previous=r, allowed_ids={two})
    assert list(focus["citations"]) == [two]
    correction = {**rows[0], "actual_at": "2026-04-01T10:01:00Z"}
    assert submit(a, [correction]).is_success
    # A follow-up on a corrected record reads its current revision.
    answers(model, **LATE)
    focus = timing.review(a, "Why was the second flight late?", previous=r, allowed_ids={two})
    assert focus["groups"][0]["items"][0]["seconds"] == 60


def test_agent_hands_a_question_the_log_cannot_answer_to_the_footage_only_when_the_footage_mentions_it(tenants, model, tmp_path):
    from PIL import Image
    from momentsearch import agent, search_plan
    from tests.conftest import plan

    frame = tmp_path / "apron.jpg"
    Image.new("RGB", (8, 8)).save(frame)

    account, _ = tenants
    row = dict(operation_id="AL 858", event="Dispatch", scheduled_at="2026-06-11T23:55:00+05:30",
               actual_at="2026-06-11T18:42:00Z", source_ref="Dispatch docket B", raw={"released": "18:42Z"})
    assert submit(account, [row]).is_success
    with db.tx():
        sid = workspaces.source(account, "apron", title="Apron camera", kind="video")
        workspaces.evidence(sid, "Apron", "Baggage carts wait beside the belt loader.", basis="Visual observation", start=0, end=4, path=frame)
    clip = [{"n": 1, "video_id": "v", "title": "Apron camera", "start_s": 0, "end_s": 4}]
    # The planner reaches for the log first; with the log withdrawn it answers from the clips.
    model.on(search_plan.INSTRUCTIONS, lambda packet: plan("answer", "Show") if packet.get("rejected")
             else plan("timing", "transfer" if "transfer" in packet["input"] else "late"))

    model.on(timing.PLAN, [{"mode": "rank", "direction": "all", "unknown": ["carts"]}])
    assert agent.respond(account, "Show the carts before the transfer.", clip) is None

    # A flight the log lacks and the footage never mentions keeps the log's precise answer.
    model.on(timing.PLAN, [{"mode": "rank", "direction": "late", "unknown": ["AB 9999"]}])
    missing = agent.respond(account, "How late was AB 9999?", clip)
    assert missing["kind"] == "timing_review" and "AB 9999" in missing["headline"]
