"""Allowlisted offline Studio actions; included by the Angular loopback host only."""
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, UUID4

from app import studio_scripts as studio

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/channels/{channel_id}/studio/scripts",
                   tags=["Offline Studio scripts"])
ScopeID = Annotated[int, Path(ge=1)]
OutlineBeat = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=350)]
DraftState = Literal["draft", "ready_for_studio"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CreateScript(Strict):
    request_id: UUID4
    topic: str = Field(min_length=3, max_length=180)
    format: Literal["short", "long"] = "short"


class Revision(Strict):
    expected_revision: int = Field(ge=1, strict=True)


class SaveScript(Revision):
    title: str = Field(min_length=1, max_length=100)
    hook: str = Field(min_length=1, max_length=1000)
    script: str = Field(min_length=1, max_length=12_000)
    outline: list[OutlineBeat] = Field(min_length=1, max_length=12)


class Approval(Revision):
    approved: StrictBool


def checked(operation, *args):
    try:
        return operation(*args)
    except studio.Missing as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except studio.Conflict as exc:
        raise HTTPException(409, detail=str(exc)) from exc


@router.get("/drafts")
def drafts(workspace_id: ScopeID, channel_id: ScopeID, state: DraftState | None = Query(None),
           limit: int = Query(20, ge=1, le=50)):
    return checked(studio.list_drafts, workspace_id, channel_id, state, limit)


@router.get("/drafts/{draft_id}")
def draft(workspace_id: ScopeID, channel_id: ScopeID, draft_id: ScopeID):
    return checked(studio.get_draft, workspace_id, channel_id, draft_id)


@router.post("/drafts", status_code=201)
def create(body: CreateScript, workspace_id: ScopeID, channel_id: ScopeID):
    return checked(studio.create, workspace_id, channel_id, str(body.request_id), body.topic, body.format)


@router.post("/drafts/{draft_id}/save")
def save(body: SaveScript, workspace_id: ScopeID, channel_id: ScopeID, draft_id: ScopeID):
    return checked(studio.save, workspace_id, channel_id, draft_id, body.expected_revision,
                   body.title, body.hook, body.script, body.outline)


@router.post("/drafts/{draft_id}/approve")
def approve(body: Approval, workspace_id: ScopeID, channel_id: ScopeID, draft_id: ScopeID):
    if body.approved is not True:
        raise HTTPException(422, detail="Explicit script approval is required")
    return checked(studio.approve, workspace_id, channel_id, draft_id, body.expected_revision)
