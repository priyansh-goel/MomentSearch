from __future__ import annotations

from pathlib import Path
from fastapi import APIRouter, Depends, File, Form, Query as QueryParam, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from .. import actions, db, operation_records, pitches, workspaces as ws
from .deps import Caller, authenticate

router = APIRouter(prefix="/v1/workspace", tags=["Company workspaces"])


@router.get("")
def workspace(caller: Caller = Depends(authenticate)):
    if (ws.profile(caller.account_id) or {}).get("pitches"):
        pitches.index_ready(caller.account_id)
    return ws.view(caller.account_id)


@router.get("/documents")
def documents(caller: Caller = Depends(authenticate)):
    rows = db.all_(
        """SELECT s.title,s.publisher,s.edition,s.kind,COUNT(e.id) AS pages,
                        (SELECT id FROM workspace_evidence WHERE source_id=s.id ORDER BY page LIMIT 1) AS first_page
                        FROM workspace_sources s JOIN workspace_evidence e ON e.source_id=s.id
                        WHERE s.account_id=? AND s.kind IN ('deck','filing','guide','image') AND e.image_path IS NOT NULL"""
        + ws.CURRENT_EDITION
        + " GROUP BY s.id ORDER BY s.title",
        (caller.account_id,),
    )
    return {"documents": [dict(r) for r in rows]}


@router.post("/operations-logs")
def import_operations_log(
    file: UploadFile = File(...),
    name: str = Form(""),
    publisher: str = Form(""),
    caller: Caller = Depends(authenticate),
):
    filename = Path(file.filename or "operations.csv").name
    if Path(filename).suffix.lower() not in {".csv", ".json"}:
        raise actions.BadRequest("Choose a CSV or JSON event log.")
    content = file.file.read(8 * 1024 * 1024 + 1)
    if len(content) > 8 * 1024 * 1024:
        raise actions.BadRequest("Choose a log of at most 8 MB.")
    return operation_records.ingest(
        caller.account_id,
        name or filename,
        publisher,
        operation_records.read_file(content, filename),
    )


@router.get("/operations-logs")
def logs(caller: Caller = Depends(authenticate)):
    sources = db.all_(
        "SELECT s.id,s.title,s.publisher,count(*) AS records FROM workspace_sources s JOIN workspace_event_records r ON r.source_id=s.id AND r.active=1 WHERE s.account_id=? GROUP BY s.id ORDER BY s.title",
        (caller.account_id,),
    )
    return {"logs": [dict(s) for s in sources]}


@router.get("/operations-logs/{source_id}")
def log_rows(
    source_id: str,
    offset: int = QueryParam(0, ge=0),
    caller: Caller = Depends(authenticate),
):
    if not db.scalar(
        "SELECT 1 FROM workspace_sources WHERE account_id=? AND id=? AND kind='operations_log'",
        (caller.account_id, source_id),
    ):
        raise actions.NotFound("No such log in this workspace.")
    rows = operation_records.current(
        caller.account_id, source_id, offset=offset, limit=51
    )
    return {
        "rows": [operation_records.citation(r) for r in rows[:50]],
        "more": len(rows) > 50,
    }


@router.post("/briefs/{brief_id}/save")
def save_brief(brief_id: str, caller: Caller = Depends(authenticate)):
    return ws.save_brief(caller.account_id, brief_id)


class Output(BaseModel):
    evidence_id: str
    decision: str
    title: str = Field(default="", max_length=250)
    rationale: str = Field(default="", max_length=2000)
    thesis: str = Field(default="", max_length=2000)
    start_s: float | None = None
    end_s: float | None = None


@router.post("/outputs")
def save(body: Output, caller: Caller = Depends(authenticate)):
    return {
        "id": ws.save(
            caller.account_id,
            body.evidence_id,
            body.decision,
            body.title.strip(),
            body.rationale.strip(),
            body.thesis.strip(),
            body.start_s,
            body.end_s,
        )
    }


@router.post("/pitches")
def submit(
    startup: str = Form(min_length=1, max_length=140),
    deck: UploadFile | None = File(None),
    recording: UploadFile | None = File(None),
    video_id: str | None = Form(None),
    caller: Caller = Depends(authenticate),
):
    if not (ws.profile(caller.account_id) or {}).get("pitches"):
        raise actions.NotFound("No pitch inbox in this workspace.")
    if not startup.strip():
        raise actions.BadRequest("Enter the startup name.")
    pitches.submit(caller.account_id, startup.strip(), deck, recording, video_id)
    return {"startup": startup.strip()}


@router.get("/pages/{evidence_id}")
def page(evidence_id: str, caller: Caller = Depends(authenticate)):
    row = db.one(
        "SELECT e.image_path FROM workspace_evidence e JOIN workspace_sources s ON s.id=e.source_id "
        "WHERE e.id=? AND s.account_id=?",
        (evidence_id, caller.account_id),
    )
    if not row or not row["image_path"] or not Path(row["image_path"]).is_file():
        raise actions.NotFound("This evidence image is unavailable.")
    return FileResponse(
        row["image_path"],
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/episodes/{source_id}/sheets/{number}")
def episode_sheet(source_id: str, number: int, caller: Caller = Depends(authenticate)):
    row = db.one(
        "SELECT source_key FROM workspace_sources WHERE id=? AND account_id=?",
        (source_id, caller.account_id),
    )
    if not row or number < 0 or Path(row["source_key"]).name != row["source_key"]:
        raise actions.NotFound("No episode preview in this workspace.")
    path = ws.ASSETS / "episodes" / row["source_key"] / f"{number}.webp"
    if not path.is_file():
        raise actions.NotFound("No such preview sheet.")
    return FileResponse(
        path,
        media_type="image/webp",
        headers={"Cache-Control": "private, max-age=3600"},
    )
