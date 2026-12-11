"""Account-owned operations logs with immutable, inspectable record revisions."""

from __future__ import annotations

import csv
import io
import json
import math
from datetime import datetime
from urllib.parse import urlsplit

from . import actions, db
from . import workspaces as ws


def _timestamp(value):
    if value in ("", None):
        return None
    try:
        date = datetime.fromisoformat(str(value))
        if date.utcoffset() is None:
            raise ValueError
    except (TypeError, ValueError):
        raise ValueError("Use an ISO date and time with a UTC offset.") from None
    return date.isoformat()


def _string(row, key, limit=256):
    value = row.get(key)
    if value is None:
        return ""
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise ValueError(f"Invalid {key}.")
    return value.strip()


def _url(value):
    if value and (
        urlsplit(value).scheme not in {"http", "https"} or not urlsplit(value).hostname
    ):
        raise ValueError("Use an HTTP or HTTPS publisher URL.")
    return value


def _video(aid, row):
    vid = _string(row, "video_id")
    if not vid:
        if any(
            row.get(k) not in (None, "")
            for k in ("offset_s", "continuous_start_s", "continuous_end_s")
        ):
            raise ValueError("A recording reference needs a video ID.")
        return None
    video = db.one(
        "SELECT id,title,duration_s,media_path,status FROM videos WHERE account_id=? AND id=?",
        (aid, vid),
    )
    if not video or video["status"] != "ready" or not video["media_path"]:
        raise ValueError("Choose an indexed recording in this account.")
    try:
        offset, start, end = (
            float(row[k])
            for k in ("offset_s", "continuous_start_s", "continuous_end_s")
        )
    except (KeyError, ValueError, TypeError):
        raise ValueError(
            "Provide the event offset and both bounds of the reviewed continuous shot."
        ) from None
    if (
        not all(map(math.isfinite, (offset, start, end)))
        or not (0 <= start <= offset <= end <= video["duration_s"])
        or start >= end
    ):
        raise ValueError(
            "The event and its continuous shot must lie inside the recording."
        )
    return {
        "id": vid,
        "title": video["title"],
        "offset_s": offset,
        "start_s": start,
        "end_s": end,
    }


def read_file(content, name):
    try:
        text = content.decode("utf-8-sig")
        if name.lower().endswith(".csv"):
            reader = csv.DictReader(io.StringIO(text, newline=""), strict=True)
            if not reader.fieldnames or len(set(reader.fieldnames)) != len(
                reader.fieldnames
            ):
                raise ValueError("Include one named column per field.")
            rows = list(reader)
            if any(None in row for row in rows):
                raise ValueError("A CSV row has more columns than the header.")
        else:
            rows = json.loads(text)
    except (UnicodeDecodeError, ValueError, csv.Error) as exc:
        raise actions.BadRequest(f"Could not read the operations log. {exc}") from None
    if not isinstance(rows, list) or not 0 < len(rows) <= 10000:
        raise actions.BadRequest(
            "Choose a CSV or JSON array containing 1 to 10,000 event rows."
        )
    return rows


def ingest(aid, name, publisher, rows, *, url="", edition="Operations log"):
    name = name.strip()
    if not name or len(name) > 180 or len(publisher) > 180:
        raise actions.BadRequest(
            "Enter a log name and publisher of up to 180 characters."
        )
    try:
        url = _url(url)
    except ValueError as exc:
        raise actions.BadRequest(str(exc)) from None
    sid = ws.stable(aid, "log/" + name.casefold())
    existing = db.one(
        "SELECT url,publisher FROM workspace_sources WHERE account_id=? AND id=?",
        (aid, sid),
    )
    if existing:
        url = url or existing["url"]
        publisher = publisher or existing["publisher"]
    prepared = {}
    for n, row in enumerate(rows, 1):
        try:
            if not isinstance(row, dict):
                raise TypeError("Expected an event record.")
            operation, event = _string(row, "operation_id"), _string(row, "event")
            if not (operation and event):
                raise ValueError("Include operation_id and event.")
            scheduled, actual = (
                _timestamp(row.get("scheduled_at")),
                _timestamp(row.get("actual_at")),
            )
            video = _video(aid, row)
            status = _string(row, "status")
            if not any((scheduled, actual, video)):
                raise ValueError(
                    "Provide scheduled_at, actual_at, or a reviewed recording timestamp."
                )
            if actual and status.casefold() in {
                "estimated",
                "scheduled",
                "cancelled",
                "canceled",
            }:
                raise ValueError(
                    "An unconfirmed status cannot supply an actual event time."
                )
            key = _string(row, "record_id") or ws.stable(
                operation.casefold(), event.casefold()
            )
            record = {
                "operation_id": operation,
                "event": event,
                "label": _string(row, "label") or operation,
                "station": _string(row, "station"),
                "destination": _string(row, "destination"),
                "scheduled_at": scheduled,
                "actual_at": actual,
                "status": status,
                "cause": _string(row, "cause", 1500),
                "video": video,
                "ref": _string(row, "source_ref") or f"Row {n}",
                "url": _url(_string(row, "source_url", 2000)) or url,
                "raw": row.get("raw", row),
            }
            data = json.dumps(
                record, sort_keys=True, ensure_ascii=False, allow_nan=False
            )
            if key in prepared and prepared[key][2] != data:
                raise ValueError(
                    "Two rows use the same record ID for different evidence."
                )
            prepared[key] = (n, record, data)
        except (KeyError, TypeError, ValueError) as exc:
            raise actions.BadRequest(f"Row {n}. {exc}") from None
    if not prepared:
        raise actions.BadRequest("The log has no event records.")
    changed = 0
    with db.tx() as conn:
        ws.source(
            aid,
            "log/" + name.casefold(),
            title=name,
            publisher=publisher or "Workspace upload",
            url=url,
            edition=edition,
            context=name,
            kind="operations_log",
        )
        for key, (n, record, data) in prepared.items():
            eid = ws.stable(sid, key, data)
            current = db.scalar(
                "SELECT evidence_id FROM workspace_event_records WHERE source_id=? AND record_key=? AND active=1",
                (sid, key),
            )
            if current == eid:
                continue
            conn.execute(
                "UPDATE workspace_event_records SET active=0 WHERE source_id=? AND record_key=? AND active=1",
                (sid, key),
            )
            label = record["label"] + " · " + record["event"]
            obs = " · ".join(
                str(x)
                for x in (
                    label,
                    record["station"],
                    record["destination"],
                    record["scheduled_at"] and "Scheduled " + record["scheduled_at"],
                    record["actual_at"] and "Recorded " + record["actual_at"],
                    record["status"],
                    record["cause"],
                )
                if x
            )
            ws.evidence(
                sid, label, obs, basis="Operations record", page=n, evidence_id=eid
            )
            conn.execute(
                "INSERT INTO workspace_event_records(evidence_id,source_id,record_key,data) VALUES(?,?,?,?) "
                "ON CONFLICT(evidence_id) DO UPDATE SET active=1",
                (eid, sid, key, data),
            )
            changed += 1
    return {"source_id": sid, "records": len(prepared), "changed": changed}


def current(aid, source_id=None, *, offset=0, limit=None, revisions=None):
    args = [aid]
    scope = " AND r.active=1"
    if revisions is not None:
        if not revisions:
            return []
        scope = " AND e.id IN (" + ",".join("?" for _ in revisions) + ")"
        args.extend(revisions)
    if source_id is not None:
        scope += " AND s.id=?"
        args.append(source_id)
    page = ""
    if limit is not None:
        page = " LIMIT ? OFFSET ?"
        args.extend((limit, offset))
    rows = db.all_(
        "SELECT e.id,e.page,e.observation,s.id AS source_id,s.title,s.publisher,s.url,s.edition,s.context,s.source_key,r.record_key,r.data "
        "FROM workspace_event_records r JOIN workspace_evidence e ON r.evidence_id=e.id "
        "JOIN workspace_sources s ON r.source_id=s.id AND e.source_id=s.id "
        "WHERE s.account_id=? AND (json_extract(r.data,'$.video.id') IS NULL OR EXISTS "
        "(SELECT 1 FROM videos v WHERE v.id=json_extract(r.data,'$.video.id') AND v.account_id=s.account_id AND v.status='ready'))"
        + scope
        + " ORDER BY s.id,e.page,r.record_key"
        + page,
        args,
    )
    return [{**dict(row), "record": json.loads(row["data"])} for row in rows]


def citation(row):
    return {
        k: v
        for k, v in {
            **row,
            "entity": row["record"]["label"],
            "kind": "operations_log",
            "basis": "Operations record",
            "url": row["record"]["url"],
            "video_id": None,
            "start_s": None,
            "end_s": None,
            "duration_s": 0,
            "published": "",
            "reference": "",
            "exportable": 0,
            "local_playback": 0,
            "has_image": 0,
            "thumbnail": "",
        }.items()
        if k != "data"
    }
