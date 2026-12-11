"""A typed calculation tool. The agent selects fields from the caller's evidence catalog."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from statistics import median

from . import db, operation_records, pitch_facts, workspaces as ws
from .engine import answer

# Field definitions are data contracts. Questions, company names and answers are never keys.
@dataclass(frozen=True)
class Measure:
    label: str
    unit: str
    description: str


MEASURES = {
    "pitches": {
        "amount_inr": Measure("opening ask", "INR", "Capital requested in the founder's opening fundraising proposal, in Indian rupees."),
        "equity_pct": Measure("opening equity requested", "%", "Percentage of company equity offered in that proposal."),
    },
    "recordings": {"duration": Measure("recording duration", "s", "Full indexed recording runtime in seconds.")},
    "scenes": {"duration": Measure("scene duration", "s", "End minus start of a distinct indexed visual scene in seconds.")},
    "events": {"variance": Measure("schedule variance", "s", "Recorded minus scheduled event time in seconds. Positive means late.")},
}
OPERATIONS = {"mean": "Average", "median": "Median", "sum": "Total", "min": "Minimum", "max": "Maximum", "count": "Count"}
PLAN = """Select a computation from this catalog to answer the user's question. Return {"items":[{"supported":true,"table":"name","field":"field name","op":"mean|median|sum|min|max|count","filters":[{"field":"facet name","values":["exact available value"],"cue":"the exact words from the question asking for it"}],"reason":""}]}.
Choose the user's actual measurement. A founder's opening funding request, an investor's offer, sales, valuation and average order value are different measurements. Never substitute a nearby measurement. Choose one table and one field, except for a count of records where field may be null. Table grains, field units and the full facet vocabulary are supplied. Filter only criteria the user requested in the question, using exact values from those facets; a word in a facet value that the user did not say is not a request. OR within a facet, AND across facets. If any requested measure, filter, time window, grouping or operation cannot be expressed, respond supported false and say in reason, in one plain sentence addressed to the person, what evidence or clarification is needed. Never quote table or field names. Do not guess a number. The previous result scope is supplied only when the user refers to it."""


def evidence_for_recordings(aid, rows, video_id=None, index_id=None):
    seen = {}
    for r in rows:
        if r.get("video_id") and r.get("local_playback") and r.get("kind") == "video":
            seen.setdefault(r["video_id"], ws.present(r))
    query = "SELECT id,title,channel,duration_s,source_url FROM videos WHERE account_id=? AND status='ready' AND duration_s>0 AND media_path IS NOT NULL"
    args = [aid]
    for column, value in (("id", video_id), ("index_id", index_id)):
        if value:
            query += f" AND {column}=?"
            args.append(value)
    for v in db.all_(query, args):
        evidence = seen.get(v["id"])
        if evidence is None:
            vid = v["id"]
            evidence = {"id": vid, "entity": v["title"], "source_id": vid, "source_key": vid, "video_id": vid,
                        "title": v["title"], "publisher": v["channel"], "kind": "video", "url": v["source_url"],
                        "basis": "Recording metadata", "observation": f"Indexed runtime: {v['duration_s']} seconds.",
                        "start_s": 0, "end_s": v["duration_s"], "duration_s": v["duration_s"], "page": None,
                        "local_playback": True, "thumbnail": f"/thumbs/{vid}/poster.jpg", "exportable": False}
        yield {"entity": v["title"], "facets": {"publisher": v["channel"]}, "evidence": evidence,
               "values": {"duration": (v["duration_s"], evidence)}}


def catalog_rows(aid, *, video_id=None, index_id=None, evidence_ids=None):
    query = ws.EVIDENCE_SQL + ws.CURRENT_EDITION + " AND e.basis!='Episode frame'"
    args = [aid]
    for column, value in (("s.video_id", video_id), ("v.index_id", index_id)):
        if value:
            query += f" AND {column}=?"
            args.append(value)
    rows = [dict(r) for r in db.all_(query, args) if evidence_ids is None or r["id"] in evidence_ids]
    tables = {"scenes": [], "recordings": [], "pitches": [], "events": []}
    distinct = set()
    for row in rows:
        if row["start_s"] is None or row["end_s"] is None or not row["local_playback"] or row["basis"] not in ws_visual():
            continue
        key = (row["source_id"], row.get("sequence_name") or (row["start_s"], row["end_s"]))
        if key in distinct:
            continue
        distinct.add(key)
        evidence = ws.present(row)
        tables["scenes"].append({"entity": row.get("sequence_name") or row["entity"],
                                 "facets": {"title": row["entity"], "edition": row["edition"], "publisher": row["publisher"]},
                                 "evidence": evidence, "values": {"duration": (row["end_s"] - row["start_s"], evidence)}})
    if evidence_ids is None:
        tables["recordings"] = list(evidence_for_recordings(aid, rows, video_id, index_id))
    if not video_id and not index_id:
        from .timing import delta
        for r in operation_records.current(aid):
            if evidence_ids is not None and r["id"] not in evidence_ids:
                continue
            proof = operation_records.citation(r)
            tables["events"].append({"entity": r["record"]["operation_id"], "evidence": proof,
                                     "facets": {k: r["record"][k] for k in ("event","station","destination","status")},
                                     "values": {"variance": (delta(r), proof)}})
    # A pitch cohort exists only when these sources actually contain founder submissions or facts.
    has_pitches = any(r.get("pitch_fact_json") or r["context"] == "Founder submission" for r in rows)
    if has_pitches:
        by_name = {}
        for r in rows:
            if r["kind"] in ("deck", "video"):
                by_name.setdefault(r["entity"].casefold(), ws.present(r))
        for field in MEASURES["pitches"]:
            book = pitch_facts.library(aid, video_id, index_id=index_id, evidence_ids=evidence_ids, measure=field)
            if not tables["pitches"]:
                for name, facts in book.items():
                    source = by_name.get(name.casefold())
                    if not source:
                        continue
                    tables["pitches"].append({
                        "entity": name, "evidence": source, "values": {},
                        "facets": {"edition": source["edition"], "publisher": source["publisher"],
                                   "sector": facts.get("product", ({},))[0].get("sectors", []),
                                   "channel": facts.get("channel", ({},))[0].get("routes", [])},
                    })
            for entry in tables["pitches"]:
                terms = book.get(entry["entity"], {}).get("ask")
                if terms:
                    entry["values"][field] = (terms[0].get(field), ws.present(terms[1]))
    return {name: rows for name, rows in tables.items() if rows}


def ws_visual():
    from .corpus import VISUAL
    return VISUAL


def facets(row):
    return {**row["facets"], "entity": row["entity"]}


def values(value):
    return value if isinstance(value, list) else [value] if value else []


def dataset_schema(rows, fields):
    dimensions = {}
    for row in rows:
        for key, value in facets(row).items():
            dimensions.setdefault(key, set()).update(values(value))
    return {"fields": {k: v.description for k,v in fields.items()},
            "facets": {k: sorted(v) for k,v in dimensions.items()}, "population": len(rows)}


def formatted(n, unit):
    if unit == "INR":
        scale, suffix = (10_000_000, " crore") if abs(n)>=10_000_000 else (100_000, " lakh") if abs(n)>=100_000 else (1,"")
        return "₹" + f"{n / scale:,.2f}".rstrip("0").rstrip(".") + suffix
    return f"{n:,.2f}".rstrip("0").rstrip(".") + ("%" if unit=="%" else " " + unit if unit else "")


def calculate(aid, question, *, asked=None, previous=None, evidence_ids=None, video_id=None, index_id=None, cancel=None):
    """`question` is the planner's description of what to compute; `asked` is what the person typed,
    and every filter must be named there."""
    from .agent import report
    from .search_plan import grounded_filters
    asked = asked or question
    tables = catalog_rows(aid, video_id=video_id, index_id=index_id, evidence_ids=evidence_ids)
    if previous:
        subjects = {i["entity"].casefold() for g in previous.get("groups", []) for i in g["items"]}
        cited = set(previous.get("citations", {}))
        tables = {k:[r for r in rows if r["entity"].casefold() in subjects or r["evidence"]["id"] in cited] for k,rows in tables.items()}
    schema = {name:dataset_schema(rows,MEASURES[name]) for name,rows in tables.items()}
    unclear = report("clarification", "More evidence is needed", "Which measurement and group should I calculate from the indexed evidence?", "", search_question=question)
    if not schema:
        unclear["headline"] = "There are no comparable measurements in this selection. Which source contains the figures you want to use?"
        return unclear
    try:
        (plan,) = answer.screen_passages(PLAN, {"question": asked, "catalog": schema,
              "previous_question": (previous or {}).get("search_question")}, cancel)
    except InterruptedError:
        raise
    except (ValueError, TypeError, IndexError, KeyError, RuntimeError):
        return unclear
    if not isinstance(plan, dict) or plan.get("supported") is not True:
        if isinstance(plan,dict) and isinstance(plan.get("reason"),str) and plan["reason"].strip():
            unclear["headline"] = plan["reason"][:450]
        return {**unclear, "unsupported": True}
    table, field, op = plan.get("table"), plan.get("field"), plan.get("op")
    if not isinstance(table,str) or table not in tables or not isinstance(op,str) or op not in OPERATIONS:
        return unclear
    metric = MEASURES[table].get(field) if isinstance(field,str) else None
    if not metric and (op != "count" or field not in (None, "")):
        return unclear
    rows = tables[table]
    filters = plan.get("filters", [])
    if not isinstance(filters,list):
        return unclear
    vocabulary = {k: [str(x) for x in v] for k, v in schema[table]["facets"].items() if k != "entity"}
    vocabulary["subject"] = [str(x) for x in schema[table]["facets"].get("entity", [])]
    for f in filters:
        if isinstance(f, dict) and f.get("field") == "entity":
            f["field"] = "subject"
    for dimension, wanted in grounded_filters(filters, vocabulary, asked):
        dimension = "entity" if dimension == "subject" else dimension
        rows = [r for r in rows if set(map(str, values(facets(r).get(dimension)))) & set(wanted)]
    items, citations, numbers = [], {}, []
    for row in sorted(rows, key=lambda v: v["entity"].casefold()):
        value, proof = row["values"].get(field, (None, None)) if metric else (1, row["evidence"])
        if value is None or proof is None:
            continue
        n = Decimal(str(value))
        if not n.is_finite():
            continue
        numbers.append(n)
        eid = proof["id"]
        citations[eid] = proof
        items.append({"entity": row["entity"], "reason": proof["observation"], "proof":[eid],
                      "facts":[{"kind": field or "record", "label": metric.label.capitalize() if metric else "Source",
                                "evidence_id": eid, "quote": formatted(n, metric.unit) if metric else row["entity"]}]})
    count, total = len(numbers), sum(numbers, Decimal(0))
    value = Decimal(count) if op=="count" else None
    if count and op!="count":
        value = {"mean": total/count, "median":median(numbers), "min":min(numbers), "max":max(numbers), "sum":total}[op]
    unit = metric.unit if metric and op!="count" else ""
    title = OPERATIONS[op] + " " + (metric.label if metric else "of " + table)
    headline = f"{formatted(value, unit)} across {count} of {len(rows)} {table} with comparable evidence." if value is not None else f"No comparable {metric.label if metric else 'records'} in this selection."
    if count>1 and op=="mean":
        headline += f" Median {formatted(median(numbers), unit)}. Range {formatted(min(numbers),unit)} to {formatted(max(numbers),unit)}."
    note = f"Calculation: {formatted(total,unit)} ÷ {count}. " if op=="mean" and count else ""
    if len(rows)>count:
        note += f"{len(rows)-count} excluded because a comparable value was missing or ambiguous. "
    result = report("statistic", title, headline, "Current " + table, [{"label":"Evidence used", "items":items}] if items else [], citations,
                    reviewed=len(rows), unit=table, method="Calculated from cited measurements", note=note.strip(), search_question=question,
                    statistic={"table":table,"field":field,"operator":op,"included":count,"population":len(rows),
                               "value":float(value) if value is not None else None, "sum":float(total)})
    if previous:
        result["context_question"] = previous.get("search_question","")
    return result
