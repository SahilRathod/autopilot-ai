"""Unwired localhost-only prototype. Never mount in hosted/service instances."""
import os
import re
import sqlite3
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import Field, StrictBool, StrictInt, StrictStr

from app import platform_core as core, scheduler_private_queue as queue
from app import scheduler_private_review as review, youtube_upload as uploads
from apps.api.media_routes import Strict


def _enabled(request:Request, response:Response):
    if os.getenv("AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API") != "1":
        raise HTTPException(404,"Not found")
    host=request.headers.get("host","")
    if (not request.client or request.client.host not in ("127.0.0.1","::1")
            or not re.fullmatch(r"(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?",host)
            or request.headers.get("sec-fetch-site") in ("same-site","cross-site")
            or request.headers.get("origin") not in (None, f"http://{host}",f"https://{host}")):
        raise HTTPException(403,"Local same-origin access is required")
    if request.method == "POST" and request.headers.get("content-type","").split(";",1)[0].strip().lower()!="application/json":
        raise HTTPException(415,"Use application/json")
    response.headers["Cache-Control"]="no-store"


router=APIRouter(prefix="/api/v1/workspaces/{w}/channels/{c}/scheduler/private",
                 dependencies=[Depends(_enabled)])


class ReviewRequest(Strict):
    made_for_kids:StrictBool
    category_id:StrictStr=Field(pattern=r"^[1-9][0-9]{0,2}$")


class ReviewDTO(ReviewRequest):
    plan_id:StrictInt
    job_id:StrictInt
    workspace_id:StrictInt
    local_channel_id:StrictInt
    remote_channel_id:StrictStr=Field(max_length=128)
    channel_title:StrictStr=Field(max_length=200)
    export_filename:StrictStr=Field(max_length=255)
    export_sha256:StrictStr=Field(pattern=r"^[0-9a-f]{64}$")
    export_bytes:StrictInt
    title:StrictStr=Field(max_length=100)
    description:StrictStr=Field(max_length=5000)
    transfer_at_utc:StrictStr=Field(max_length=64)
    visibility:Literal["private"]
    video_rights_confirmed:StrictBool
    audio_basis:Literal["owned","licensed","silent"]
    audio_rights_confirmed:StrictBool
    execution_enabled:StrictBool
    review_digest:StrictStr=Field(pattern=r"^[0-9a-f]{64}$")


class Approve(Strict):
    review:ReviewDTO
    expected_remote_channel_id:StrictStr=Field(min_length=1,max_length=128)
    private_upload_approved:StrictBool


def _plan_and_claim(w,c,plan_id):
    with core.connect() as db:
        table=db.execute("SELECT 1 FROM sqlite_master WHERE name='scheduler_drafts' AND type='table'").fetchone()
        plan=db.execute("""SELECT state,scheduled_at FROM scheduler_drafts WHERE workspace_id=? AND channel_id=? AND id=?""",
                        (w,c,plan_id)).fetchone() if table else None
        if not plan:
            raise HTTPException(404,"Plan not found")
        exists=db.execute("SELECT 1 FROM sqlite_master WHERE name='scheduler_private_claims' AND type='table'").fetchone()
        claim=db.execute("""SELECT u.* FROM scheduler_private_claims s JOIN youtube_uploads u USING(job_id)
                    WHERE s.plan_id=? AND u.workspace_id=? AND u.channel_id=?""",(plan_id,w,c)).fetchone() if exists else None
        return plan,claim


def _status(plan_id,plan,claim):
    return {"plan_id":plan_id,"state":claim["state"] if claim else ("cancelled" if plan["state"]=="cancelled" else "not_queued"),
            "visibility":"private","transfer_at_utc":claim["upload_at"] if claim else plan["scheduled_at"],
            "publish_at_utc":None,"youtube_video_id":claim["video_id"] if claim else None,
            "verify_in_youtube_studio":bool(claim and (claim["state"] in ("review_required","interrupted") or
                (claim["state"]=="cancelled" and claim["error"])))}


@router.get("")
def statuses(w: int=Path(ge=1), c: int=Path(ge=1)):
    with core.connect() as db:
        db.execute("BEGIN")
        if not db.execute("SELECT 1 FROM channels WHERE id=? AND workspace_id=?", (c,w)).fetchone():
            raise HTTPException(404,"Channel not found")
        tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        link=db.execute("""SELECT upload_authorized FROM youtube_links
            WHERE workspace_id=? AND local_channel_id=?""",(w,c)).fetchone() if "youtube_links" in tables else None
        plans=db.execute("""SELECT id,state,scheduled_at FROM scheduler_drafts
            WHERE workspace_id=? AND channel_id=? ORDER BY id DESC LIMIT 100""",(w,c)).fetchall() if "scheduler_drafts" in tables else []
        claims={}
        if plans and "scheduler_private_claims" in tables:
            ids=[p["id"] for p in plans]
            args=",".join("?" for _ in ids)
            claims={r["plan_id"]:r for r in db.execute(f"""SELECT s.plan_id,u.* FROM scheduler_private_claims s
                JOIN youtube_uploads u USING(job_id) WHERE u.workspace_id=? AND u.channel_id=? AND s.plan_id IN ({args})""",(w,c,*ids))}
        return {"upload_authorized":bool(link and link["upload_authorized"]),
                "plans":[_status(p["id"],p,claims.get(p["id"])) for p in plans]}


@router.get("/{plan_id}")
def status(w:int=Path(ge=1),c:int=Path(ge=1),plan_id:int=Path(ge=1)):
    return _status(plan_id,*_plan_and_claim(w,c,plan_id))


@router.post("/{plan_id}/review")
def prepare(body:ReviewRequest,w:int=Path(ge=1),c:int=Path(ge=1),plan_id:int=Path(ge=1)):
    _plan_and_claim(w,c,plan_id)
    try:
        return review.prepare(w,c,plan_id,**body.model_dump())
    except (ValueError,RuntimeError,sqlite3.Error,OSError):
        raise HTTPException(409,"Unable to review this plan; check the current connection, export and upload status")


@router.post("/{plan_id}/queue", status_code=202)
def approve(body:Approve,w:int=Path(ge=1),c:int=Path(ge=1),plan_id:int=Path(ge=1)):
    _plan_and_claim(w,c,plan_id)
    try:
        claim=queue.submit(w,c,plan_id,review_dto=body.review.model_dump(),
            expected_remote_channel_id=body.expected_remote_channel_id,
            private_upload_approved=body.private_upload_approved)
    except (ValueError,RuntimeError,sqlite3.Error,OSError):
        raise HTTPException(409,"This review cannot be queued. Recheck the exact channel, export and existing upload status")
    return _status(plan_id,None,claim)


@router.post("/{plan_id}/cancel")
def cancel(_body:Strict,w:int=Path(ge=1),c:int=Path(ge=1),plan_id:int=Path(ge=1)):
    plan,claim=_plan_and_claim(w,c,plan_id)
    if not claim or claim["state"]!="pending":
        raise HTTPException(409,"Only a pending private transfer can be cancelled here")
    try:
        cancelled=uploads.cancel(w,c,claim["job_id"])
    except (ValueError,sqlite3.Error):
        raise HTTPException(409,"Transfer state changed. Check its status and YouTube Studio before continuing")
    return _status(plan_id,plan,cancelled)
