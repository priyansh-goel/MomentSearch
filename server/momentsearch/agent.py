"""The Ask agent: plan from the account's own catalog, scope follow-ups, then run one tool.

Company workspaces differ only in their data and their profile (web/lib/company-workspaces.json).
No branch here depends on a company name or on the wording of a question.
"""

from __future__ import annotations

from . import (
    corpus,
    db,
    evidence_metrics,
    handover,
    operation_records,
    pitch_facts,
    pitches,
    scene_search,
    search_plan,
    timing,
    workspaces as ws,
)
from .engine import vectors

VIEW_TITLES = {
    "saved": "Saved decisions",
    "library": "Evidence library",
    "episodes": "Pitch episodes",
    "intake": "Add a pitch",
    "theses": "Saved investment theses",
}


def report(kind, title, headline, scope, groups=None, citations=None, **extra):
    groups, citations = groups or [], citations or {}
    count = sum(len(g["items"]) for g in groups)
    return {
        "kind": kind,
        "title": title,
        "headline": headline,
        "scope": scope,
        "groups": groups,
        "citations": citations,
        "count": count,
        "reviewed": count,
        "unit": "matches",
        "sources": len({e["source_id"] for e in citations.values()}),
        "method": "Indexed evidence",
        "note": "",
        **extra,
    }


def clarification(question, text):
    return report("clarification", "Could you clarify your request?", text, "", search_question=question)


def ranked_report(hits, q, *, title="Matching evidence", scope="Indexed scenes and pages"):
    citations, items = {}, []
    for hit in hits:
        citations[hit["id"]] = hit
        items.append({"entity": hit["entity"], "reason": hit["observation"][:640], "proof": [hit["id"]]})
    lead = f"{items[0]['entity']} · {items[0]['reason']}" if items else "The indexed evidence does not establish a match."
    return report("scene", title, lead, scope, [{"label": "Supported matches", "items": items}], citations, search_question=q)


# ---------------------------------------------------------------- catalog


def catalog(aid, rows, profile):
    """What this account's data can answer. A tool is offered only when its data exists."""
    tools = ["clarify", "answer"]
    if rows:
        tools += ["find", "screen", "calculate"]
    # Scene lists work on any playable footage: new recordings get visual observations on demand.
    if any(r["basis"] in corpus.VISUAL and r["local_playback"] for r in rows) or db.scalar(
        "SELECT 1 FROM videos WHERE account_id=? AND status='ready' AND media_path IS NOT NULL LIMIT 1", (aid,)
    ):
        tools.append("find_many")
    has_pitches = any(r["pitch_fact_json"] for r in rows) or bool(
        db.scalar("SELECT 1 FROM pitch_recordings WHERE account_id=? LIMIT 1", (aid,))
    )
    if has_pitches:
        tools += ["thesis", "compare"]
    if db.scalar("SELECT 1 FROM live_sessions WHERE account_id=? LIMIT 1", (aid,)) or any(
        r["basis"] == "Camera alert" for r in rows
    ):
        tools.append("brief")
    if operation_records.current(aid, limit=1):
        tools.append("timing")
    views = []
    if profile:
        tools += ["browse", "save"]
        views = ["saved", "library"]
        if ws.episodes(aid, rows):
            views.append("episodes")
        if has_pitches:
            views += ["intake", "theses"]
    facets = {}
    for name in ("context", "edition", "publisher", "kind"):
        values = sorted({r[name] for r in rows if r[name]})
        if 1 < len(values) <= 40:
            facets[name] = values
    subjects = sorted({r["entity"].strip() for r in rows if r["entity"].strip()}, key=str.casefold)
    if subjects:
        facets["subjects"] = subjects[:90]
    theses = [r["thesis"] for r in db.all_(
        "SELECT thesis FROM workspace_theses WHERE account_id=? ORDER BY updated_at DESC LIMIT 4", (aid,))]
    return {
        "tools": list(dict.fromkeys(tools)),
        "views": views,
        "facets": facets,
        "decisions": (profile or {}).get("decisions", []),
        "profile": {k: profile[k] for k in ("name", "role", "industry", "task") if k in profile} if profile else {},
        **({"saved_theses": theses} if theses else {}),
    }


def _apply_filters(plan, rows):
    for field, values in plan.filters:
        rows = [r for r in rows if r.get(field) in values]
    if plan.subjects:
        named = {s.casefold() for s in plan.subjects}
        rows = [r for r in rows if r["entity"].strip().casefold() in named]
    return rows


# ---------------------------------------------------------------- follow-ups


def _previous_items(previous):
    return [i for g in previous.get("groups", []) for i in g["items"]]


def _focus(plan, previous, selected):
    """The previous results a follow-up refers to, as chosen by the planner."""
    items = _previous_items(previous)
    if plan.scope == "items":
        items = [items[n - 1] for n in plan.items if n <= len(items)]
    elif plan.scope in ("selected", "before", "after"):
        items = [i for i in items if selected in i["proof"]] or items[:1]
    return items


def _neighbours(plan, previous, selected, rows, limit):
    cites = previous.get("citations", {})
    focus = cites.get(selected) or next(
        (cites[e] for i in _focus(plan, previous, selected) for e in i["proof"] if e in cites), None)
    if not focus or focus.get("start_s") is None:
        return clarification(plan.query, "Select a clip in the previous answer first, then ask what happens before or after it.")
    before = plan.scope == "before"
    near = [
        r for r in rows
        if r["source_id"] == focus["source_id"] and r["start_s"] is not None
        and (r["end_s"] <= focus["start_s"] if before else r["start_s"] >= focus["end_s"])
    ]
    near.sort(key=lambda r: r["end_s"] if before else r["start_s"], reverse=before)
    found = ranked_report([ws.present(r) for r in near[:limit]], plan.query,
                          scope="Earlier in the cited recording" if before else "Later in the cited recording")
    found["context_question"] = previous.get("search_question", "")
    return found


# ---------------------------------------------------------------- tools


def view_report(aid, view):
    data = ws.view(aid)
    labels = {
        "saved": f"{len(data['saved'])} saved decisions and {len(data['briefs'])} saved briefs.",
        "library": f"{data['count']} indexed examples about {data['subjects']} subjects across {data['sources']} sources.",
        "episodes": f"{len(data['episodes'])} indexed episodes. Open a chapter or play the original recording.",
        "intake": "Attach a pitch deck or recording to screen it against an investment thesis.",
        "theses": f"{len(data['theses'])} saved theses. Select one to screen the current pitches.",
    }
    groups, citations = [], {}
    if view == "saved":
        items = []
        for entry in data["saved"]:
            e = entry["evidence"]
            citations[e["id"]] = e
            items.append({"entity": entry["title"], "reason": entry["rationale"], "proof": [e["id"]]})
        if items:
            groups.append({"label": "Saved decisions", "items": items})
    return report("tool", VIEW_TITLES[view], labels[view], "This account", groups, citations, tool=view, resource="/v1/workspace")


def save(aid, plan, previous, selected):
    if not previous or not previous.get("citations"):
        return report("action", "Choose evidence to save", "Ask for a scene, report or pitch first, then select its citation.", "This account")
    heads = [i["proof"][0] for i in _previous_items(previous) if i["proof"]]
    if plan.save_item is not None:
        chosen = heads[plan.save_item - 1] if plan.save_item <= len(heads) else None
    elif selected in previous["citations"]:
        chosen = selected
    elif previous.get("brief_id"):
        ws.save_brief(aid, previous["brief_id"])
        return report("action", (previous.get("title") or "Review") + " saved",
                      "Open Saved work to inspect the brief and its cited sources.", "This account")
    else:
        chosen = heads[0] if len(heads) == 1 else None
    if not chosen:
        return {**previous, "headline": "Select the citation to save, or name the result number in your request."}
    e = previous["citations"][chosen]
    if not db.one(ws.EVIDENCE_SQL + " AND e.id=?", (aid, chosen)):
        return clarification(plan.query, "That citation is no longer in this workspace. Run the search again, then save the result.")
    saved = ws.save(aid, chosen, plan.save_decision, e["entity"], plan.save_note or e["observation"][:1500],
                    previous.get("thesis", ""), e["start_s"], e["end_s"])
    return report("action", f"{plan.save_decision} saved", e["entity"], "This account",
                  [{"label": "Saved evidence", "items": [{"entity": e["entity"], "reason": e["observation"], "proof": [chosen]}]}],
                  {chosen: e}, output_id=saved)


def find(aid, plan, retrieved, rows, limit):
    hits = ws.ranked(aid, plan.query, retrieved=retrieved, rows=rows, visual_only=plan.visual_only)
    if not hits or hits[0]["relevance"] < 0.36:
        return None
    return ranked_report([h for h in hits if h["relevance"] >= hits[0]["relevance"] * 0.48][:limit], plan.query)


def screen_thesis(aid, plan, rows, limit, cancel):
    """Rank only submissions whose cited material establishes the investment brief."""
    candidates = [r for r in rows if r["kind"] in {"video", "deck"}]
    result = corpus.analyse(aid, plan, candidates, cancel=cancel, thesis=True)
    items = [i for g in result["groups"] for i in g["items"]][:limit]
    ws.remember_thesis(aid, plan.query)
    count = len(items)
    result.update({
        "kind": "thesis",
        "title": plan.title or "Pitch matches",
        "headline": f"{count} {'startup has' if count == 1 else 'startups have'} evidence for this thesis."
        if count else "The indexed submissions do not establish a match for this thesis.",
        "scope": "Screened against the current thesis",
        "count": count,
        "thesis": plan.query,
        "groups": [{"label": "Ranked startups", "items": items}],
    })
    keep = {e for i in items for e in i["proof"]}
    result["citations"] = {k: v for k, v in result["citations"].items() if k in keep}
    return pitch_facts.enrich(aid, result)


# ---------------------------------------------------------------- entry point


def respond(aid, question, retrieved, *, previous=None, selected=None, limit=5, cancel=None,
            scoped_rows=None, focus_ids=None, plan=None, video_id=None, index_id=None, rejected=None):
    """Plan and run one tool. None means: answer from the retrieved clips with the streaming model.

    When a tool reports that the request is outside what it can express, the agent plans once more
    without it, and keeps the first answer unless the second tool finds evidence."""
    kwargs = dict(previous=previous, selected=selected, limit=limit, cancel=cancel, scoped_rows=scoped_rows,
                  focus_ids=focus_ids, video_id=video_id, index_id=index_id)
    replanned = plan is None and rejected is None
    result = _respond(aid, question, retrieved, plan=plan, rejected=rejected, **kwargs)
    if replanned and result and result.get("unsupported"):
        retry = _respond(aid, question, retrieved, plan=None, rejected={
            "tool": result["plan"]["tool"], "reason": result.get("headline", "")}, **kwargs)
        if retry is not None and retry.get("kind") != "clarification" and _found(retry):
            return retry
        # The plain answer path quotes the closest clips. Take it only when everything the first tool
        # could not find is something the indexed evidence does mention.
        if retry is None and retrieved and result.get("unknown") and _mentioned(
                result["unknown"], ws.evidence_rows(aid) if scoped_rows is None else scoped_rows):
            return None
    return result


def _found(result):
    return any(g.get("items") for g in result.get("groups", []))


def _mentioned(terms, rows):
    seen = set()
    for r in rows:
        seen.update(vectors.tokenize(" ".join((r["observation"], r["entity"], r.get("tags") or ""))))
    return all(set(vectors.tokenize(t)) <= seen for t in terms)


def _respond(aid, question, retrieved, *, previous, selected, limit, cancel, scoped_rows, focus_ids, plan,
             video_id, index_id, rejected):
    profile = ws.profile(aid)
    if profile and profile.get("pitches"):
        pitches.index_ready(aid)
        pitch_facts.extract_submissions(aid, cancel)
    rows = ws.evidence_rows(aid) if scoped_rows is None else scoped_rows
    if plan is None:
        plan = search_plan.interpret(question, catalog(aid, rows, profile), previous, cancel, selected, rejected)
    tool = plan.intent
    if tool == "clarify":
        return clarification(question, plan.clarify)
    if tool == "browse":
        return view_report(aid, plan.view)
    if tool == "save":
        return save(aid, plan, previous, selected)
    # A re-answer from kept citations arrives with its scope already chosen (focus_ids).
    follow = bool(previous) and (plan.followup or focus_ids is not None)
    if plan.followup and previous and plan.scope in ("before", "after"):
        return _neighbours(plan, previous, selected, rows, limit)
    if follow and focus_ids is None:
        items = _focus(plan, previous, selected)
        focus_ids = {e for i in items for e in i["proof"]}
        if tool not in ("find_many", "timing", "calculate"):
            entities = {i["entity"].casefold() for i in items} | {
                previous["citations"][e]["entity"].casefold() for e in focus_ids if e in previous.get("citations", {})}
            rows = [r for r in rows if r["id"] in focus_ids or r["entity"].casefold() in entities]
        else:
            rows = [r for r in rows if r["id"] in focus_ids]
    rows = _apply_filters(plan, rows)
    limit = plan.count or limit
    if tool == "answer":
        return None
    if tool == "find":
        return find(aid, plan, retrieved, rows, limit)
    if tool == "find_many":
        if not follow:
            scene_search.observe_new_recordings(aid, retrieved, limit, cancel, include_uploads=scoped_rows is None)
            # Re-read so the observations just written are in scope, within the same recording or index.
            videos = {video_id} if video_id else {r["id"] for r in db.all_(
                "SELECT id FROM videos WHERE account_id=? AND index_id=?", (aid, index_id))} if index_id else None
            if scoped_rows is None or videos is not None:
                rows = _apply_filters(plan, [r for r in ws.evidence_rows(aid) if videos is None or r["video_id"] in videos])
        result = scene_search.search(aid, question, plan, retrieved, rows=rows, limit=limit, cancel=cancel)
    elif tool == "timing":
        result = timing.review(aid, plan, asked=question, previous=previous if follow else None,
                               allowed_ids=focus_ids, cancel=cancel)
    elif tool == "calculate":
        result = evidence_metrics.calculate(aid, plan.query, asked=question, previous=previous if follow else None,
                                            evidence_ids=focus_ids, video_id=video_id, index_id=index_id, cancel=cancel)
    elif tool == "brief":
        result = handover.build(aid, plan, rows, restricted=bool(follow), cancel=cancel)
    elif tool == "compare":
        result = pitch_facts.compare(aid, plan, rows, previous=previous if follow else None, cancel=cancel)
    elif tool == "thesis":
        result = screen_thesis(aid, plan, rows, limit, cancel)
    else:
        result = corpus.analyse(aid, plan, rows, restricted=bool(follow), cancel=cancel)
        result = pitch_facts.enrich(aid, result)
    if follow:
        result.setdefault("context_question", previous.get("search_question", ""))
    result["search_question"] = plan.query if follow else question
    result["plan"] = {"tool": tool, "query": plan.query, "parser": plan.parsed_by,
                      **({"count": plan.count} if plan.count else {}),
                      **({"filters": {f: list(v) for f, v in plan.filters}} if plan.filters else {})}
    return result
