"""Regression tests for account-scoped evidence, intake, screening and saved decisions."""

import io
import json
import time
import numpy as np
import pytest
from PIL import Image
from fastapi.testclient import TestClient

from momentsearch import actions, agent, corpus, db, evidence_metrics, handover, pitch_facts, search_plan, workspaces as ws
from momentsearch.api.app import app
from momentsearch.api.deps import console_token
from momentsearch.engine import embed, retrieve
from momentsearch.ids import new_id
from tests.conftest import plan


@pytest.fixture
def accounts(monkeypatch):
    db.init()
    prior = db.kv_get("console_presets", {})
    titan, hotel = (new_id("acct") for _ in range(2))
    with db.tx() as c:
        for aid in (titan, hotel):
            c.execute(
                "INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)",
                (aid, aid, time.time()),
            )
            c.execute(
                "INSERT INTO indexes(id,account_id,name,created_at) VALUES(?,?,?,?)",
                (new_id("idx"), aid, "Default", time.time()),
            )
        db.kv_set("console_presets", {"titan": titan, "makemytrip": hotel})

    def unit(items, *args):
        result = np.zeros((len(items), 768), dtype=np.float32)
        result[:, 0] = 1
        return result

    monkeypatch.setattr(embed, "embed_segments", unit)
    monkeypatch.setattr(embed, "embed_queries", unit)
    monkeypatch.setattr(retrieve, "retrieve", lambda *args, **kwargs: {"moments": []})
    monkeypatch.setattr(actions, "retrieve", lambda *args, **kwargs: {"moments": []})
    yield titan, hotel
    with db.tx():
        db.kv_set("console_presets", prior)


def auth(aid):
    return {"Authorization": "Bearer " + console_token(aid)}


def test_pdf_intake_is_repeatable_and_account_scoped(accounts):
    titan, hotel = accounts
    client = TestClient(app)
    pdf = io.BytesIO()
    Image.new("RGB", (140, 100), "white").save(
        pdf, "PDF", save_all=True, append_images=[Image.new("RGB", (140, 100), "blue")]
    )
    args = {
        "data": {"startup": "Example Labs"},
        "files": {"deck": ("deck.pdf", pdf.getvalue(), "application/pdf")},
    }
    for _ in range(2):
        result = client.post("/v1/workspace/pitches", headers=auth(titan), **args)
        assert result.status_code == 200, result.text
    view = client.get("/v1/workspace", headers=auth(titan)).json()
    assert view["count"] == 2 and view["subjects"] == 1
    assert sorted(r["page"] for r in view["examples"]) == [1, 2]
    page = view["examples"][1]
    assert client.get(page["thumbnail"], headers=auth(titan)).content.startswith(
        b"\xff\xd8"
    )
    assert client.get(page["thumbnail"], headers=auth(hotel)).status_code == 404
    assert (
        client.post("/v1/workspace/pitches", headers=auth(hotel), **args).status_code
        == 404
    )
    assert (
        client.post(
            "/v1/workspace/outputs",
            headers=auth(hotel),
            json={"evidence_id": page["id"], "decision": "Verified room asset"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/v1/console/session", json={"preset": "missing-company"}
        ).status_code
        == 404
    )


def test_room_decision_and_source_range(accounts, tmp_path):
    _, hotel = accounts
    idx = db.scalar("SELECT id FROM indexes WHERE account_id=?", (hotel,))
    vid = new_id("vid")
    with db.tx() as c:
        c.execute(
            "INSERT INTO videos(id,account_id,index_id,title,media_path,duration_s,status,created_at) VALUES(?,?,?,?,?,?,'ready',?)",
            (vid, hotel, idx, "Hotel tour", str(tmp_path / "v.mp4"), 10, time.time()),
        )
        sid = ws.source(
            hotel, "hotel", vid, title="Hotel tour", publisher="Hotel", kind="video"
        )
        eid = ws.evidence(
            sid,
            "Lake suite",
            "The room opens onto the lake.",
            basis="Visual observation",
            start=2,
            end=7,
        )
    with pytest.raises(actions.BadRequest):
        ws.save(hotel, eid, "Verified room asset", "", "", start=9, end=12)
    ws.save(hotel, eid, "Needs another angle", "", "Pool visible only from grounds.")
    ws.save(
        hotel,
        eid,
        "Verified room asset",
        "",
        "Correct room angle supplied.",
        start=3,
        end=6,
    )
    saved = ws.view(hotel)["saved"]
    assert len(saved) == 1 and saved[0]["start_s"] == 3 and saved[0]["end_s"] == 6
    assert saved[0]["decision"] == "Verified room asset"
    with pytest.raises(actions.BadRequest):
        actions.export_clip(hotel, vid, 2, 7)


def test_combined_intake_rolls_back_and_groups_video_with_deck(accounts, monkeypatch):
    from momentsearch.billing import ledger
    from momentsearch.engine import vectors

    titan, hotel = accounts
    client = TestClient(app)
    monkeypatch.setattr(ledger, "require_affordable", lambda *args, **kwargs: None)
    pdf = io.BytesIO()
    Image.new("RGB", (100, 80), "white").save(pdf, "PDF")
    files = {
        "deck": ("deck.pdf", pdf.getvalue(), "application/pdf"),
        "recording": ("invalid.mp4", b"unreadable file", "video/mp4"),
    }
    data = {"startup": "Depot Tools"}
    invalid = client.post(
        "/v1/workspace/pitches", headers=auth(titan), data=data, files=files
    )
    assert invalid.status_code == 400
    assert ws.view(titan)["count"] == 0
    source = ws.ASSETS.parent / "sample_cameras" / "1-desk-phone.mp4"
    files["recording"] = ("demo.mp4", source.read_bytes(), "video/mp4")
    for _ in range(2):
        accepted = client.post(
            "/v1/workspace/pitches", headers=auth(titan), data=data, files=files
        )
        assert accepted.status_code == 200, accepted.text
    rows = db.all_("SELECT video_id FROM pitch_recordings WHERE account_id=?", (titan,))
    assert len(rows) == 1
    video = rows[0]["video_id"]
    assert client.get(f"/media/{video}.mp4", headers=auth(hotel)).status_code == 404
    assert (
        client.get(f"/media/{video}.mp4", headers=auth(titan)).content
        == source.read_bytes()
    )
    assert ws.view(titan)["pending"] == 1
    monkeypatch.setattr(
        vectors,
        "video_segments",
        lambda _: [
            {
                "start_s": 0,
                "end_s": 6,
                "transcript": "The retailer prints a billing receipt.",
            }
        ],
    )
    with db.tx() as c:
        c.execute("UPDATE videos SET status='ready',segments=1 WHERE id=?", (video,))
    from momentsearch import pitches

    pitches.index_ready(titan)
    matches = ws.ranked(titan, "retailer billing", retrieved=[])
    assert matches[0]["entity"] == "Depot Tools" and matches[0]["basis"] == "Founder claim"
    assert client.get("/v1/workspace", headers=auth(titan)).json()["pending"] == 0
    conflict = client.post(
        "/v1/workspace/pitches",
        headers=auth(titan),
        data={"startup": "Another company", "video_id": video},
        files={"deck": files["deck"]},
    )
    assert conflict.status_code == 400 and ws.view(titan)["subjects"] == 1


def test_full_episode_speech_stays_within_its_pitch(accounts, monkeypatch, tmp_path):
    from momentsearch import pitches
    from momentsearch.engine import vectors

    titan, _ = accounts
    idx = db.scalar("SELECT id FROM indexes WHERE account_id=?", (titan,))
    vid = new_id("vid")
    episode = "UCB2JCbk06c"
    with db.tx() as c:
        c.execute(
            "INSERT INTO videos(id,account_id,index_id,media_path,duration_s,status,segments,created_at) "
            "VALUES(?,?,?,?,?,'ready',3,?)",
            (vid, titan, idx, str(tmp_path / "episode.mp4"), 3100, time.time()),
        )
        sid = ws.source(
            titan,
            episode,
            vid,
            kind="video",
            title="Shark Tank India",
            edition="Season 3 episode 47",
        )
    monkeypatch.setattr(
        vectors,
        "video_segments",
        lambda _: [
            {"start_s": 64, "end_s": 72, "transcript": "Local retailer order taking."},
            {"start_s": 1008, "end_s": 1016, "transcript": "Between the pitches."},
            {"start_s": 1160, "end_s": 1168, "transcript": "Astrological forecast."},
        ],
    )
    for _ in range(2):
        pitches.index_catalog_recordings(titan, "titan")
    facts = db.all_(
        "SELECT entity,start_s,observation FROM workspace_evidence WHERE source_id=? ORDER BY start_s",
        (sid,),
    )
    assert [(r["entity"], r["start_s"]) for r in facts] == [
        ("Kiko Live", 64),
        ("Melooha", 1160),
    ]
    assert facts[1]["observation"] == "Astrological forecast."


def test_refining_a_source_range_preserves_the_saved_review(
    accounts, tmp_path, monkeypatch
):
    import json
    from momentsearch.workspace_seed import seed_sources

    _, owner = accounts
    monkeypatch.setattr(ws, "ASSETS", tmp_path)
    folder = tmp_path / "stills" / "walkthrough"
    folder.mkdir(parents=True)
    for t in [10, 6]:
        Image.new("RGB", (25, 20), "green").save(folder / f"{t}.jpg")
    source = {
        "id": "walkthrough",
        "entity": "Bay view patio",
        "title": "Property walkthrough",
        "publisher": "Property",
        "edition": "Room tour",
        "context": "Goa",
        "duration": 35,
        "moments": [
            {
                "at": 10,
                "range": [9, 12],
                "observation": "The bay is visible from the patio.",
                "basis": "Visual observation",
            }
        ],
    }
    catalog = tmp_path / "makemytrip.json"
    catalog.write_text(json.dumps([source]))
    seed_sources("makemytrip", owner)
    eid = ws.view(owner)["examples"][0]["id"]
    ws.save(owner, eid, "Verified room asset", "", "Continuous room-to-patio angle.")
    source["moments"][0].update(at=6, range=[5, 8], original_range=[9, 12])
    catalog.write_text(json.dumps([source]))
    for _ in range(2):
        seed_sources("makemytrip", owner)
    view = ws.view(owner)
    assert view["count"] == 1
    assert view["examples"][0]["id"] == eid
    assert (view["saved"][0]["start_s"], view["saved"][0]["end_s"]) == (5, 8)
    assert view["saved"][0]["rationale"] == "Continuous room-to-patio angle."




# ---------------------------------------------------------------- the Ask agent


def ask(aid, q, model, reply, **kwargs):
    """Run one Ask turn through the agent with the planner's reply scripted."""
    model.on(search_plan.INSTRUCTIONS, reply)
    return agent.respond(aid, q, [], **kwargs)


def names(report):
    return {i["entity"] for g in report["groups"] for i in g["items"]}


def quote_all(packet):
    """A screening reply that cites every passage verbatim, as a well-behaved model would."""
    return [{"subject": s["subject"], "reason": "Supported.",
             "proof": [{"ref": p["ref"], "quote": p["text"]} for p in s["passages"]]} for s in packet["subjects"]]


def test_planner_keeps_only_what_the_input_and_catalog_support():
    catalog = {"tools": ["clarify", "answer", "find", "find_many", "screen"], "views": [],
               "facets": {"context": ["Hindi", "Tamil"], "subjects": ["Gully Boy", "Vikram"]}, "decisions": ["Editorial cut"]}
    prior = {"search_question": "Top 10 dance scenes", "kind": "scene_list",
             "groups": [{"items": [{"entity": "Gully Boy", "proof": ["a"]}]}], "citations": {}}

    def check(q, reply, previous=prior):
        return search_plan.validate(reply, q, catalog, previous)

    # Noise cannot start a workflow: the tool must be justified by words the person typed.
    result = check("yyhh", {"tool": "brief", "cue": "shift handover", "clarify": "What should I look for?"})
    assert result.intent == "clarify" and result.clarify == "What should I look for?"
    # A tool the account's data cannot serve is never chosen.
    assert check("Prepare the handover", {"tool": "brief", "cue": "handover"}).intent == "clarify"
    # A follow-up needs a referring expression that is actually in the input.
    fresh = check("Show the operator measuring a part.", {"tool": "find", "cue": "Show", "followup": True, "reference": "those"})
    assert fresh.intent == "find" and not fresh.followup and fresh.scope == "all"
    narrowed = check("Only the Tamil ones", {"tool": "find_many", "cue": "Tamil", "followup": True, "reference": "the Tamil ones",
                                              "filters": [{"field": "context", "values": ["Tamil", "Klingon"], "cue": "Tamil"},
                                                          {"field": "edition", "values": ["Song · Tamil"], "cue": "Tamil"},
                                                          {"field": "publisher", "values": ["Sun TV"], "cue": "Sun TV"},
                                                          {"field": "title", "values": ["x"], "cue": "Only"}]})
    # Only restrictions asked for in the person's words survive, and one phrase restricts one facet.
    assert narrowed.followup and narrowed.scope == "previous" and narrowed.filters == (("context", ("Tamil",)),)
    counted = check("Top 10 dance secens from Gully Boy", {"tool": "find_many", "cue": "dance secens", "count": 10, "distinct_works": True,
                                             "subjects": ["Gully Boy", "Nonexistent"]}, None)
    assert counted.count == 10 and counted.distinct_works and counted.subjects == ("Gully Boy",)
    assert check("Show 900 clips", {"tool": "find_many", "cue": "clips", "count": 900}, None).count is None
    # Titles are sentence case; names from the question or the account's data keep their capitals.
    assert check("Top 10 dance secens", {"tool": "find_many", "cue": "dance secens", "title": "Top Tamil Dance Scenes In DTC Films"},
                 None).title == "Top Tamil dance scenes in DTC films"
    # The cue is the person's words in any order; a cue with no content words cannot start a tool.
    assert check("Which departures were late?", {"tool": "find", "cue": "late departures"}, None).intent == "find"
    assert check("yyhh the", {"tool": "find", "cue": "the"}, None).intent == "clarify"
    assert check("Save the second one", {"tool": "save", "cue": "Save"}).intent == "clarify"


def test_pitch_comparison_parses_terms_from_the_question_and_keeps_citations_in_scope(accounts, tmp_path, model):
    titan, hotel = accounts
    frame = tmp_path / "pitch.jpg"
    Image.new("RGB", (8, 8)).save(frame)

    def pitch(account, name, amount, equity, sector, route, sales=None):
        with db.tx() as conn:
            sid = ws.source(account, name, title=name, publisher="Studio", kind="video", edition="Shark Tank")
            facts = [
                ("product", "Demonstrated", "Branded packets on the table.", {"sectors": [sector]}),
                ("ask", "Opening ask", f"Founder proposes {equity}% equity.", {"amount_inr": amount, "equity_pct": equity}),
                ("channel", "Reported distribution", "Founder names a sales channel.", {"routes": [route]}),
            ]
            if sales:
                facts.append(("sales", "Reported sales", sales, {"period": "latest month"}))
            for index, (kind, basis, observation, data) in enumerate(facts, 1):
                eid = ws.evidence(sid, name, observation, basis=basis, start=index * 10, end=index * 10 + 2, path=frame)
                conn.execute("INSERT INTO workspace_pitch_facts VALUES(?,?)", (eid, json.dumps({"kind": kind, **data})))
            ws.evidence(sid, name, "A shark counteroffers ₹10 lakh.", basis="Pitch discussion", start=100, end=106, path=frame)

    pitch(titan, "Chips", 5_000_000, 2, "snacks", "own website", "₹22 lakh in the latest month.")
    pitch(titan, "Crisps", 4_500_000, 3, "snacks", "marketplaces")
    pitch(titan, "Soda", 12_000_000, 1, "beverages", "own website")
    pitch(titan, "Unpriced", None, 1, "software", "business customers")
    pitch(hotel, "Private submission", 1_000_000, 1, "snacks", "own website")

    def compare(q, spec, previous=None):
        model.on(pitch_facts.COMPARE, [{"supported": True, **spec}])
        reply = plan("compare", q.rstrip("?.").split()[-1], followup=bool(previous), reference=q.split()[0], scope="previous")
        return ask(titan, q, model, reply, previous=previous)

    # The amount is copied verbatim from the question and converted by the unit parser, never by the model.
    for amount in ["₹50,00,000", "₹0.5 crore", "50 lakh", "Rs. 5 million", "INR 5000000"]:
        q = f"Which founders asked for {amount} or less?"
        report = compare(q, {"fields": ["ask"], "ask": {"op": "le", "amount_phrase": amount}})
        assert names(report) == {"Chips", "Crisps"} and "unclear rupee amount" in report["note"]
    # An amount the person never wrote is ignored.
    assert len(names(compare("Which founders asked for money?", {"ask": {"op": "le", "amount_phrase": "₹1 lakh"}}))) == 4
    assert names(compare("Which founders asked for under ₹50 lakh?", {"ask": {"op": "lt", "amount_phrase": "₹50 lakh"}})) == {"Crisps"}
    assert names(compare("Which founders asked for at least 3% equity?",
                         {"equity": {"op": "ge", "percent": 3, "cue": "at least 3% equity"}})) == {"Crisps"}
    q = "Compare snack brands on their product, opening ask and reported sales."
    report = compare(q, {"fields": ["product", "ask", "sales"], "sectors": ["snacks", "lunar"], "sector_cue": "snack"})
    assert names(report) == {"Chips", "Crisps"}
    crisps = next(i for i in report["groups"][0]["items"] if i["entity"] == "Crisps")
    assert "reported sales" in crisps["missing"]
    assert "₹22 lakh in the latest month." in corpus.answer_text(report)
    assert "counteroffers" not in corpus.answer_text(report)
    follow = compare("Which of those sold through their own website?",
                     {"routes": ["own website"], "route_cue": "own website"}, previous=report)
    assert names(follow) == {"Chips"}
    assert all(e["entity"] == "Chips" for e in follow["citations"].values())
    refused = compare("Which founders closed a deal above valuation?", {"supported": False, "reason": "Deal outcomes are not extracted."})
    assert refused["kind"] == "clarification" and refused["headline"] == "Deal outcomes are not extracted."
    assert "Private submission" not in json.dumps(model.calls, ensure_ascii=False)

    # A tool that cannot express the request hands it back: the agent plans once more without it.
    q = "What is the median equity asked by snack brands?"
    model.on(pitch_facts.COMPARE, [{"supported": False, "reason": "I can't compute one number across pitches."}])
    model.on(evidence_metrics.PLAN, [{"supported": True, "table": "pitches", "field": "equity_pct", "op": "median",
                                      "filters": [{"field": "sector", "values": ["snacks"], "cue": "snack"},
                                                  {"field": "edition", "values": ["Shark Tank"], "cue": "asked"}]}])
    planned = ask(titan, q, model, lambda packet: plan("calculate", "median", query="median equity of snack brands")
                  if packet.get("rejected", {}).get("tool") == "compare" else plan("compare", "equity"))
    assert planned["kind"] == "statistic" and planned["plan"]["tool"] == "calculate"
    assert names(planned) == {"Chips", "Crisps"} and "2.5%" in planned["headline"]
    replans = [p for i, p in model.calls if i == search_plan.INSTRUCTIONS][-2:]
    assert "compare" in replans[0]["tools"] and "compare" not in replans[1]["tools"]
    assert replans[1]["rejected"]["reason"] == "I can't compute one number across pitches."


def test_screen_categorizes_from_owned_evidence_and_refreshes_after_intake(accounts, tmp_path, model):
    titan, hotel = accounts
    img = tmp_path / "real-slide.jpg"
    Image.new("RGB", (12, 12)).save(img)

    def page(aid, entity, text):
        with db.tx():
            sid = ws.source(aid, entity, title=entity, publisher=entity, kind="deck", edition="Original publication")
            return ws.evidence(sid, entity, text, basis="Deck page", page=1, path=img)

    consumer = page(titan, "Orchard", "We are a D2C subscription. We ship our fruit to families.")
    vendor = page(titan, "Mail Tools", "We make a design tool for DTC marketers.")
    page(titan, "Plan", "We plan to become a D2C service.")
    page(hotel, "Outside", "We are a D2C subscription.")
    groups = ["Sell directly to consumers", "Serve DTC brands"]
    # The scripted model plays the reader: it may also try to cite a sentence that is not in the passage.
    verdicts = {"Orchard": groups[0], "Mail Tools": groups[1], "Flora": groups[0], "Plan": groups[0]}

    def screen(packet):
        out = []
        for s in packet["subjects"]:
            passage = s["passages"][0]
            quote = "We sell to every consumer" if s["name"] == "Plan" else passage["text"]
            out.append({"subject": s["subject"], "category": verdicts.get(s["name"], "Other"), "reason": "Stated in the deck.",
                        "proof": [{"ref": passage["ref"], "quote": quote}]})
        return out

    model.on(corpus.SCREEN, screen)
    reply = plan("screen", "DTC", categories=groups, noun="startups", title="DTC brands")
    report = ask(titan, "Which brands are DTC, and which serve DTC brands?", model, reply)
    assert [[i["entity"] for i in g["items"]] for g in report["groups"]] == [["Orchard"], ["Mail Tools"]]
    assert set(report["citations"]) == {consumer, vendor} and report["title"] == "DTC brands"
    assert "1 sell directly to consumers" in report["headline"]
    assert all(s["name"] != "Outside" for _, p in model.calls if "subjects" in p for s in p["subjects"])
    page(titan, "Flora", "We sell flowers directly to consumers.")
    update = ask(titan, "Which brands are DTC, and which serve DTC brands?", model, reply)
    assert update["count"] == 3
    model.on(corpus.SCREEN, [])
    empty = ask(titan, "Which brands sell submarines to naval fleets?", model, plan("screen", "submarines"))
    assert empty["count"] == 0 and not empty["citations"]


def test_shift_handover_plans_from_the_accounts_cameras_and_saves(accounts, tmp_path, model, monkeypatch):
    site, hotel = accounts
    db.kv_set("console_presets", {"business": site, "makemytrip": hotel})
    image = tmp_path / "poster.jpg"
    Image.new("RGB", (10, 10)).save(image)
    sid = ws.source(site, "desk", title="Desk", publisher="Training", kind="video", edition="Sample camera cut", duration_s=12)
    ws.evidence(sid, "Desk camera", "A worker holds a phone at the workstation.", basis="Visual observation", start=3, end=6, path=image)
    training = ws.source(site, "class", title="Class", publisher="Trainer", kind="video", edition="Metrology training", duration_s=12)
    ws.evidence(training, "Caliper class", "An instructor reads a caliper.", basis="Visual observation", start=1, end=4, path=image)
    now = time.time()
    cam, video = new_id("live"), new_id("vid")
    index = db.scalar("SELECT id FROM indexes WHERE account_id=?", (site,))
    with db.tx() as c:
        c.execute("INSERT INTO live_sessions(id,account_id,name,source,started_at,status) VALUES(?,?,?,?,?,?)",
                  (cam, site, "Camera 7", "phone", now - 100000, "stopped"))
    reply = plan("brief", "handover")
    model.on(handover.PLAN, [{"footage": ["Sample camera cut"]}])
    model.on(handover.TRIAGE, [{"ref": 1, "priority": "review", "issue": "Phone at workstation",
                                "next_action": "Ask the desk lead how the phone was used."}])
    sample = ask(site, "Prepare the security handover", model, reply)
    assert sample["count"] == 1 and "Site camera footage" in sample["scope"]
    item = sample["groups"][0]["items"][0]
    assert item["next_action"] == "Ask the desk lead how the phone was used." and item["entity"].startswith("Phone at workstation")
    model.on(handover.PLAN, [{"from_hours_ago": 2, "to_hours_ago": 0, "window_cue": "last 2 hours", "footage": ["Sample camera cut"]}])
    reply = plan("brief", "security issues")
    assert ask(site, "Summarize the security issues in the last 2 hours", model, reply)["count"] == 0
    with db.tx() as c:
        c.execute(
            "INSERT INTO videos(id,account_id,index_id,source_kind,source_url,title,status,created_at,duration_s,media_path) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (video, site, index, "upload", "live://" + cam, "Test alert", "ready", now - 30, 10, str(image)),
        )
        for offset in (35, 30):
            c.execute(
                "INSERT INTO live_incidents(id,session_id,account_id,rule,title,detail,severity,started_at,ended_at,video_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (new_id("inc"), cam, site, "blade", "Blade in view", "object in view", "high", now - offset, now - offset + 2, video),
            )
    monkeypatch.setattr(handover.answer, "describe_alert_frames", lambda *args: "A rubber hand exerciser is visible on a desk.")
    model.on(handover.PLAN, [{"cameras": ["Camera 7"], "camera_cue": "Camera 7"}])
    model.on(handover.TRIAGE, [{"ref": 1, "priority": "review", "confirmed": False, "next_action": "Check it."}])
    report = ask(site, "Summarize security issues on Camera 7 this shift", model, reply)
    assert report["count"] == report["sources"] == 1
    item = report["groups"][0]["items"][0]
    assert len(item["proof"]) == 1 and item["evidence_status"] == "Alert needs visual confirmation"
    assert report["citations"][item["proof"][0]]["video_id"] == video
    model.on(handover.PLAN, [{"cameras": ["Camera 9"], "camera_cue": "Camera 9"}])
    missing = ask(site, "Summarize security issues on Camera 9 this shift", model, reply)
    assert missing["count"] == 0 and "Camera 9" in missing["headline"] and "Camera 7" in missing["headline"]
    client = TestClient(app)
    path = "/v1/workspace/briefs/" + report["brief_id"] + "/save"
    assert client.post(path, headers=auth(hotel)).status_code == 404
    for _ in range(2):
        assert client.post(path, headers=auth(site)).status_code == 200
    assert len(ws.view(site)["briefs"]) == 1
    assert ws.view(site)["briefs"][0]["report"]["citations"] == report["citations"]


def test_visual_screen_checks_quotes_and_keeps_source_order(accounts, tmp_path, model):
    _, hotel = accounts
    img = tmp_path / "views.jpg"
    Image.new("RGB", (8, 8)).save(img)
    src = ws.source(hotel, "one", title="Terrace tour", publisher="Hotel", kind="video", edition="Room tour", duration_s=45)
    ws.evidence(src, "Terrace", "The door opens directly onto the pool.", basis="Visual observation", start=10, end=12, path=img)
    ws.evidence(src, "Terrace", "A ladder enters the pool from the terrace.", basis="Visual observation", start=22, end=24, path=img)
    other = ws.source(hotel, "two", title="Balcony tour", publisher="Hotel", kind="video", edition="Room tour", duration_s=45)
    ws.evidence(other, "Balcony", "A balcony railing overlooks the pool.", basis="Visual observation", start=1, end=4, path=img)

    def reversed_terrace(packet):
        out = []
        for s in packet["subjects"]:
            if s["name"] == "Terrace":
                passages = sorted(s["passages"], key=lambda p: -p["at"])
                out.append({"subject": s["subject"], "reason": "Pool access.",
                            "proof": [{"quote": p["text"], "ref": p["ref"]} for p in passages]})
        return out

    model.on(corpus.SCREEN, reversed_terrace)
    reply = plan("screen", "pool access", visual_only=True, sequence=True, noun="rooms")
    report = ask(hotel, "Which rooms show direct pool access? List clips in source order.", model, reply)
    assert report["count"] == 1 and report["kind"] == "sequence"
    assert [c["start_s"] for c in report["citations"].values()] == [10, 22]
    model.on(corpus.SCREEN, [{"subject": 1, "reason": "A made-up feature", "proof": [{"ref": 1, "quote": "a nonexistent quote"}]}])
    assert ask(hotel, "List all rooms with a unicorn.", model, plan("screen", "unicorn"))["count"] == 0


def test_thesis_ranks_only_qualified_startups_and_remembers_the_brief(accounts, tmp_path, model):
    titan, _ = accounts
    for name, observation in (("Orchard", "The founder opens a pouch of dried fruit snacks."),
                              ("Barbershop", "The founder displays a box of shaving products.")):
        source = ws.source(titan, name, title=name, kind="video")
        eid = ws.evidence(source, name, observation, basis="Demonstrated", start=7, end=12, path=tmp_path / "frame.png")
        with db.tx() as c:
            c.execute("INSERT INTO workspace_pitch_facts VALUES(?,?)", (eid, json.dumps({"kind": "product", "sectors": ["food"]})))

    def screen(packet):
        out = []
        for s in packet["subjects"]:
            p = s["passages"][0]
            out.append({"subject": s["subject"], "qualified": s["name"] == "Orchard", "reason": "Shows the product.",
                        "missing": "Commercial traction.", "proof": [{"ref": p["ref"], "quote": p["text"]}]})
        return out

    model.on(corpus.THESIS_SCREEN, screen)
    thesis = "Packaged food brands that show their product."
    result = ask(titan, thesis, model, plan("thesis", "Packaged food", query=thesis))
    assert result["kind"] == "thesis" and result["count"] == 1
    (match,) = result["groups"][0]["items"]
    assert match["entity"] == "Orchard" and match["missing"] == "Commercial traction."
    assert result["citations"][match["proof"][0]]["start_s"] == 7
    assert ws.view(titan)["theses"][0]["thesis"] == thesis


def test_save_uses_the_planned_result_and_profile_decisions(accounts, tmp_path, model):
    titan, other = accounts
    sid = ws.source(titan, "pitch-one", title="Startup pitch", kind="deck")
    eid = ws.evidence(sid, "Corner Shop", "The page shows an itemized receipt.", basis="Deck page", page=1, path=tmp_path / "slide.png")
    prior = agent.ranked_report([ws.present(ws.evidence_rows(titan)[0])], "Billing for retailers")
    prior["thesis"] = "Billing for retailers"
    out_of_range = plan("save", "Shortlist", save={"item": 5, "decision": "Partner shortlist"})
    assert "Select the citation" in ask(titan, "Shortlist the fifth one", model, out_of_range, previous=prior)["headline"]
    assert not ws.view(titan)["saved"]
    first = plan("save", "Shortlist", save={"item": 1, "decision": "Invented label", "note": "receipt"})
    for _ in range(2):
        saved = ask(titan, "Shortlist the first one, note receipt", model, first, previous=prior)
        assert saved["output_id"] and saved["title"] == "Partner shortlist saved"
    (result,) = ws.view(titan)["saved"]
    assert result["thesis"] == "Billing for retailers" and result["rationale"] == "receipt" and result["evidence"]["id"] == eid
    assert not ws.view(other)["saved"]
    with pytest.raises(actions.BadRequest):
        ws.save(titan, eid, "Verified room asset", "", "")


def test_follow_up_scope_reads_only_the_referenced_results(accounts, tmp_path, model):
    _, hotel = accounts
    img = tmp_path / "v.jpg"
    Image.new("RGB", (8, 8)).save(img)
    for name in ("Lake suite", "Garden room", "Sea cottage"):
        src = ws.source(hotel, name, title=name, kind="video", edition="Room tour", duration_s=30)
        ws.evidence(src, name, f"The {name.lower()} has a window seat.", basis="Visual observation", start=1, end=3, path=img)
    model.on(corpus.SCREEN, quote_all)
    first = ask(hotel, "Which rooms have a window seat?", model, plan("screen", "window seat"))
    assert first["count"] == 3
    order = [i["entity"] for i in first["groups"][0]["items"]]
    reply = plan("screen", "first two", followup=True, reference="the first two", scope="items", items=[1, 2])
    narrowed = ask(hotel, "Of the first two, which face water?", model, reply, previous=first)
    assert names(narrowed) == set(order[:2]) and narrowed["context_question"] == "Which rooms have a window seat?"
