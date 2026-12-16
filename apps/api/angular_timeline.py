"""Local-only timeline routes for the Angular preview, not the legacy job API."""
import json
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException, Path
from pydantic import Field, StrictBool

from app import media_intelligence as media, platform_core as core, render_queue as queue
from apps.api import media_routes

router = APIRouter(prefix=media_routes.router.prefix)
router.add_api_route("/import", media_routes.import_media, methods=["POST"], status_code=201)
router.add_api_route("/assets", media_routes.assets, methods=["GET"])


@router.get("/assets/{asset_id}/preview")
def preview_asset(workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1), asset_id: int = Path(ge=1)):
    response = media_routes.preview_asset(workspace_id, channel_id, asset_id)
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    return response


class Trim(media_routes.Strict):
    start_seconds: float = Field(strict=True, ge=0, allow_inf_nan=False)
    end_seconds: float = Field(strict=True, gt=0, allow_inf_nan=False)
    footage_confirmed: StrictBool


class Export(media_routes.Strict):
    format: Literal["short", "long"]


@router.post("/assets/{asset_id}/manual-trims", status_code=201)
def save_trim(body: Trim, workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1),
              asset_id: int = Path(ge=1)):
    return media_routes.checked(media.save_manual_trim, workspace_id, channel_id, asset_id,
                                body.start_seconds, body.end_seconds, footage_confirmed=body.footage_confirmed)


@router.get("/assets/{asset_id}/manual-trims")
def trims(workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1), asset_id: int = Path(ge=1)):
    return media_routes.checked(media.manual_trims, workspace_id, channel_id, asset_id)


def _initialize():
    media.initialize()
    queue.initialize()
    with core.connect() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS angular_trim_exports (
            job_id INTEGER PRIMARY KEY REFERENCES render_tasks(job_id),
            candidate_id INTEGER NOT NULL REFERENCES manual_media_trims(candidate_id),
            format TEXT NOT NULL CHECK(format IN ('short','long')),
            UNIQUE(candidate_id, format)
        )""")


def _enqueue(workspace_id, channel_id, asset_id, trim_id, fmt):
    record = media.asset(workspace_id, channel_id, asset_id)
    rows = media.manual_trims(workspace_id, channel_id, asset_id)
    chosen = next((trim for trim in rows if trim["id"] == trim_id), None)
    if chosen is None:
        raise ValueError("Manual trim not found for this asset")
    if chosen["source_sha256"] != record["sha256"]:
        raise ValueError("Reviewed trim no longer matches its imported source")
    try:
        media.preview_source(record)
    except OSError as exc:
        raise ValueError("Imported media is missing; import again") from exc
    _initialize()
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        found = db.execute("""SELECT r.* FROM render_tasks r JOIN angular_trim_exports a ON r.job_id=a.job_id
                            WHERE a.candidate_id=? AND a.format=? AND r.workspace_id=? AND r.channel_id=?""",
                           (trim_id, fmt, workspace_id, channel_id)).fetchone()
        if found:
            return queue._record(found)
        job_id = db.execute("""INSERT INTO production_jobs(workspace_id,channel_id,title,format,state)
            VALUES(?,?,?,?,'approved')""", (workspace_id, channel_id, f"Timeline trim #{trim_id}", fmt)).lastrowid
        request = dict(candidate_ids=[trim_id], quality="fast", audio_mode="mute",
                       caption_mode="none", caption_lines=[])
        db.execute("""INSERT INTO render_tasks(job_id,workspace_id,channel_id,state,request_json)
            VALUES(?,?,?,'pending',?)""", (job_id, workspace_id, channel_id, json.dumps(request)))
        db.execute("INSERT INTO angular_trim_exports(job_id,candidate_id,format) VALUES(?,?,?)",
                   (job_id, trim_id, fmt))
        db.execute("""INSERT INTO audit_log(workspace_id,channel_id,job_id,action)
            VALUES(?,?,?,'timeline_muted_export_approved')""", (workspace_id, channel_id, job_id))
        return queue._record(db.execute("SELECT * FROM render_tasks WHERE job_id=?", (job_id,)).fetchone())


@router.post("/assets/{asset_id}/manual-trims/{trim_id}/export", status_code=202)
def enqueue(body: Export, background: BackgroundTasks, workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1),
            asset_id: int = Path(ge=1), trim_id: int = Path(ge=1)):
    record = media_routes.checked(_enqueue, workspace_id, channel_id, asset_id, trim_id, body.format)
    if record["state"] == "pending":
        background.add_task(_render_selected, record["job_id"])
    return record


def resume_one():
    """Reconcile stale Studio claims and resume one explicitly approved Studio task."""
    _initialize()
    try:
        with queue.worker_lock(), core.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""UPDATE render_tasks SET state='ready',error=NULL,updated_at=CURRENT_TIMESTAMP
                WHERE state='running' AND job_id IN (SELECT job_id FROM angular_trim_exports)
                AND EXISTS (SELECT 1 FROM assembly_exports e WHERE e.job_id=render_tasks.job_id AND e.state='ready')""")
            db.execute("""UPDATE render_tasks SET state='interrupted',
                error='Worker stopped before completion; review before retry',updated_at=CURRENT_TIMESTAMP
                WHERE state='running' AND job_id IN (SELECT job_id FROM angular_trim_exports)""")
            pending = db.execute("""SELECT r.job_id FROM render_tasks r JOIN angular_trim_exports a ON r.job_id=a.job_id
                                  WHERE r.state='pending' ORDER BY r.created_at,r.job_id LIMIT 1""").fetchone()
    except RuntimeError:
        return
    if pending:
        _render_selected(pending["job_id"])


@router.post("/render-tasks/{job_id}/retry", status_code=202)
def retry(_body: media_routes.Strict, background: BackgroundTasks,
          workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1), job_id: int = Path(ge=1)):
    _initialize()
    with core.connect() as db:
        found = db.execute("""SELECT 1 FROM render_tasks r JOIN angular_trim_exports a ON r.job_id=a.job_id
            WHERE r.job_id=? AND r.workspace_id=? AND r.channel_id=?""", (job_id, workspace_id, channel_id)).fetchone()
    if not found:
        raise HTTPException(404, "Timeline export not found")
    record = media_routes.checked(queue.retry, workspace_id, channel_id, job_id)
    background.add_task(_render_selected, job_id)
    return record


def _render_selected(job_id):
    try:
        queue.run_once(selected_job_id=job_id)
    except RuntimeError:
        # An active local renderer holds the shared lock. The job remains pending.
        return


@router.get("/render-tasks")
def list_tasks(workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1)):
    media_routes.checked(media._channel, workspace_id, channel_id)
    _initialize()
    with core.connect() as db:
        return [queue._record(row) for row in db.execute("""
            SELECT r.* FROM render_tasks r JOIN angular_trim_exports a ON r.job_id=a.job_id
            WHERE r.workspace_id=? AND r.channel_id=? ORDER BY r.job_id DESC LIMIT 100
        """, (workspace_id, channel_id))]


@router.get("/exports/{job_id}/preview")
def preview_export(workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1), job_id: int = Path(ge=1)):
    _initialize()
    with core.connect() as db:
        exists = db.execute("""SELECT 1 FROM render_tasks r JOIN angular_trim_exports a ON r.job_id=a.job_id
            WHERE r.workspace_id=? AND r.channel_id=? AND r.job_id=? AND r.state='ready'""",
                            (workspace_id, channel_id, job_id)).fetchone()
    if not exists:
        raise HTTPException(404, "Timeline export not found or not ready")
    response = media_routes.preview_assembled_export(workspace_id, channel_id, job_id)
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    return response
