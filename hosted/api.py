"""Owner-only FastAPI entry point for the hosted footage pilot."""
import os
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from hosted import workflow as flow


class Intake(BaseModel):
    model_config=ConfigDict(extra="forbid")
    id: UUID
    filename: str = Field(min_length=5,max_length=180,pattern=r"^[^/\\\x00-\x1f]+\.[mM][pP]4$")
    own_and_can_publish: StrictBool


def create_app(jobs, media, verify, owner):
    if not owner:
        raise RuntimeError("Set AP_PILOT_UID before starting the hosted API")
    app=FastAPI(title="Autopilot hosted pilot",docs_url=None,redoc_url=None,openapi_url=None)

    @app.middleware("http")
    async def private_cache(request,call_next):
        response=await call_next(request)
        response.headers["Cache-Control"]="private, no-store"
        response.headers["X-Content-Type-Options"]="nosniff"
        return response

    def user(authorization: str = Header(default="")):
        scheme,_,token=authorization.partition(" ")
        if scheme.lower()!="bearer" or not token:
            raise HTTPException(401,"Sign into the pilot")
        try:
            uid=verify(token)
        except Exception:
            raise HTTPException(401,"Sign-in expired; sign in again") from None
        if uid!=owner:
            raise HTTPException(403,"This pilot is restricted to its owner")
        return uid

    def owned(uid, job):
        row=jobs.get(str(job))
        if not row or row["owner"]!=uid:
            raise HTTPException(404,"Run not found")
        return row

    def public(row):
        return {k:row.get(k) for k in ("id","filename","state","created","attempts","error")}

    @app.get("/runs")
    def recent(uid=Depends(user)):
        return [public(row) for row in jobs.recent(uid)]

    @app.post("/runs")
    def intake(body:Intake,uid=Depends(user)):
        if body.own_and_can_publish is not True:
            raise HTTPException(422,"Confirm rights to your recording and its audio")
        try:
            row=flow.intake(jobs,uid,str(body.id),body.filename.strip())
        except ValueError as exc:
            raise HTTPException(409,str(exc)) from exc
        result=public(row)
        if row["state"]=="awaiting_upload":
            result["upload"]=media.upload_form(row["source"],flow.MAX_BYTES)
        return result

    @app.post("/runs/{job}/finalize")
    def finalize(job:UUID,uid=Depends(user)):
        row=owned(uid,job)
        if row["state"]!="awaiting_upload":
            return public(row)
        blob=media.inspect(row["source"])
        if not blob:
            raise HTTPException(409,"Recording hasn't reached storage yet")
        size,content_type,generation=blob
        if size is None or not 0<size<=flow.MAX_BYTES or content_type!="video/mp4" or not generation:
            raise HTTPException(422,"Upload a valid MP4 within the 32 MiB pilot limit")
        return public(flow.queue_uploaded(jobs,uid,str(job),generation))

    @app.get("/runs/{job}/preview")
    def preview(job:UUID,uid=Depends(user)):
        row=owned(uid,job)
        if row["state"]!="ready":
            raise HTTPException(409,"The draft isn't ready yet")
        return JSONResponse({"url":media.preview(row["output"],row["output_generation"])})

    return app


def app_factory():
    import firebase_admin
    from firebase_admin import auth
    from hosted.adapters import CloudMedia,FirestoreJobs
    if os.environ.get("K_SERVICE") and os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
        raise RuntimeError("Do not use Firebase Auth Emulator on Cloud Run")
    project=os.environ["AP_FIREBASE_PROJECT"]
    firebase=firebase_admin.initialize_app(options={"projectId":project})
    return create_app(FirestoreJobs(project),
                      CloudMedia(project,os.environ["AP_MEDIA_BUCKET"],os.environ["AP_MEDIA_SIGNER"]),
                      lambda token: auth.verify_id_token(token,app=firebase,check_revoked=True)["uid"],
                      os.environ["AP_PILOT_UID"])
