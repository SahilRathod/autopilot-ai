"""Angular loopback Scheduler planning endpoints (no transfer/scheduling action)."""
import sqlite3
from typing import Literal

from fastapi import APIRouter, HTTPException, Path
from pydantic import Field, StrictBool

from app import scheduler_drafts as drafts
from apps.api.media_routes import Strict, checked

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/channels/{channel_id}/scheduler")


class Draft(Strict):
    job_id: int = Field(strict=True, ge=1)
    scheduled_at: str = Field(min_length=20, max_length=20)
    title: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=5000)
    video_rights_confirmed: StrictBool
    audio_basis: Literal["owned", "licensed", "silent"]
    audio_rights_confirmed: StrictBool = False


@router.get("/plans")
def list_plans(workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1)):
    return checked(drafts.plans, workspace_id, channel_id)


@router.post("/plans", status_code=201)
def save_plan(body: Draft, workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1)):
    return checked(drafts.create, workspace_id, channel_id, body.job_id, body.scheduled_at, body.title, body.description,
                   body.video_rights_confirmed, body.audio_basis, body.audio_rights_confirmed)


@router.post("/plans/{plan_id}/cancel")
def cancel_plan(_body: Strict, workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1), plan_id: int = Path(ge=1)):
    try:
        return checked(drafts.cancel, workspace_id, channel_id, plan_id)
    except sqlite3.IntegrityError as exc:
        if str(exc) != "Plan already claimed; review its private upload record":
            raise
        raise HTTPException(409,"This plan has a private transfer record; use the transfer status to review or cancel it.") from exc


@router.get("/eligible-exports")
def exports(workspace_id: int = Path(ge=1), channel_id: int = Path(ge=1)):
    return checked(drafts.eligible_exports, workspace_id, channel_id)
