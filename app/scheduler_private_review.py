"""Prepare and recheck a private-upload review without queue or network writes.

A successful recheck is not permission to upload. A future explicit submit
must repeat validation and atomically claim both the plan and legacy queue.
"""
import hmac
import json
import re
import hashlib

from app import platform_core as core, scheduler_drafts as drafts, scheduler_upload_grants as grants
from app import video_assembly as assembly, youtube_upload as uploads


def _token(dto, generation):
    canonical = json.dumps({"data":dto,"generation":generation}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _select(w,c,plan_id,digest=None):
    with core.connect() as db:
        plan = db.execute("""SELECT s.*,l.remote_channel_id AS current_remote,l.profile_json,l.upload_authorized,g.generation
            FROM scheduler_drafts s LEFT JOIN youtube_links l ON l.workspace_id=s.workspace_id
            AND l.local_channel_id=s.channel_id LEFT JOIN scheduler_upload_grants g
            ON g.local_channel_id=l.local_channel_id WHERE s.workspace_id=? AND s.channel_id=? AND s.id=?""",
                          (w,c,plan_id)).fetchone()
        if not plan or plan["state"] != "draft":
            raise ValueError("No active Scheduler plan in this channel")
        if plan["visibility"] != "private" or not plan["upload_authorized"] or plan["current_remote"] != plan["remote_channel_id"] or not plan["generation"]:
            raise ValueError("Private upload authorization and the exact linked channel are required")
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='youtube_uploads'").fetchone():
            collision = db.execute("""SELECT 1 FROM youtube_uploads WHERE job_id=? OR
                (remote_channel_id=? AND file_sha256=?)""", (plan["job_id"],plan["remote_channel_id"],digest)).fetchone()
            if collision:
                raise ValueError("An upload attempt already exists for this job or exact file; review it before continuing")
        return dict(plan)


def prepare(w,c,plan_id,*,made_for_kids,category_id):
    if type(made_for_kids) is not bool:
        raise ValueError("Explicitly select whether the video is made for kids")
    if not isinstance(category_id,str) or re.fullmatch(r"[1-9][0-9]{0,2}",category_id) is None:
        raise ValueError("Choose a YouTube category")
    grants.initialize()
    plan = _select(w,c,plan_id)
    drafts._utc(plan["scheduled_at"])
    title, description = plan["title"], plan["description"]
    if any(ch in title+description for ch in "<>") or len(description.encode("utf-8"))>5000:
        raise ValueError("Review title and description for YouTube metadata limits")
    path, export = uploads._export(w,c,plan["job_id"])
    fingerprint = uploads._fingerprint(path)
    digest,size,_ = fingerprint
    if (path.name,digest,size) != (plan["export_filename"],plan["export_sha256"],plan["export_bytes"]):
        raise ValueError("The active export no longer matches the reviewed bytes")
    assembly.validate_output(path,export["format"],export["quality"],export["caption_mode"],export["total_seconds"])
    latest, revision = uploads._export(w,c,plan["job_id"])
    if latest != path or revision["output_path"] != export["output_path"] or uploads._fingerprint(latest) != fingerprint:
        raise ValueError("The export changed during review")
    latest_plan = _select(w,c,plan_id,digest)
    if latest_plan != plan:
        raise ValueError("The plan or linked channel changed during review")
    profile = json.loads(plan["profile_json"])
    if not isinstance(profile,dict) or profile.get("id") != plan["remote_channel_id"] or not isinstance(profile.get("title"),str) or not profile["title"].strip():
        raise ValueError("The saved channel identity cannot be verified")
    drafts._utc(plan["scheduled_at"])
    dto = dict(plan_id=plan_id,job_id=plan["job_id"],workspace_id=w,local_channel_id=c,
               remote_channel_id=plan["remote_channel_id"],channel_title=profile["title"],
               export_filename=path.name,export_sha256=digest,export_bytes=size,
               title=title,description=description,transfer_at_utc=plan["scheduled_at"],
               visibility="private",made_for_kids=made_for_kids,category_id=category_id,
               video_rights_confirmed=True,audio_basis=plan["audio_basis"],
               audio_rights_confirmed=bool(plan["audio_rights_confirmed"]),execution_enabled=False)
    return dto | {"review_digest":_token(dto,plan["generation"])}


def recheck(w,c,plan_id,*,review,expected_remote_channel_id,private_upload_approved):
    if private_upload_approved is not True or not isinstance(review,dict):
        raise ValueError("Explicit approval of this private upload review is required")
    if not isinstance(expected_remote_channel_id,str) or not expected_remote_channel_id or review.get("remote_channel_id") != expected_remote_channel_id:
        raise ValueError("Confirm the exact remote channel ID shown in this review")
    presented = review.get("review_digest")
    if not isinstance(presented,str) or re.fullmatch(r"[0-9a-f]{64}",presented) is None:
        raise ValueError("Review digest is missing or invalid")
    fresh = prepare(w,c,plan_id,made_for_kids=review.get("made_for_kids"),category_id=review.get("category_id"))
    if not hmac.compare_digest(presented,fresh["review_digest"]) or review != fresh:
        raise ValueError("The review no longer matches; prepare and confirm again")
    return fresh
