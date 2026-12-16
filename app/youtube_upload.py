"""Explicit private YouTube uploads using durable resumable sessions.

No automatic public publishing. Ambiguous session expiry requires human review.
"""
import argparse
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re
import os
import shutil
import tempfile
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx

from app import platform_core as core, video_assembly as assembly, youtube_connection as yt, editor
from app.render_queue import worker_lock
from app.scheduler_upload_grants import claimed_link

UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
CHUNK = 8 * 1024 * 1024
MAX_SNAPSHOT_BYTES = 20 * 1024 ** 3
MIN_SNAPSHOT_FREE_BYTES = 64 * 1024 ** 2
SCHEDULER_WORKER_FLAG = "AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_WORKER"


class ReviewRequired(RuntimeError):
    pass


def initialize():
    yt.initialize()
    assembly.initialize()
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS youtube_uploads (
            job_id INTEGER PRIMARY KEY REFERENCES production_jobs(id),
            workspace_id INTEGER NOT NULL REFERENCES workspaces(id),
            channel_id INTEGER NOT NULL REFERENCES channels(id),
            remote_channel_id TEXT NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('pending','uploading','uploaded','failed','interrupted','review_required','cancelled')),
            title TEXT NOT NULL, description TEXT NOT NULL, category_id TEXT NOT NULL,
            made_for_kids INTEGER NOT NULL,
            file_sha256 TEXT NOT NULL, file_bytes INTEGER NOT NULL,
            encrypted_session BLOB, bytes_uploaded INTEGER NOT NULL DEFAULT 0,
            video_id TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )""")
        if "upload_at" not in {r["name"] for r in db.execute("PRAGMA table_info(youtube_uploads)")}:
            db.execute("ALTER TABLE youtube_uploads ADD COLUMN upload_at TEXT")
        db.execute("CREATE INDEX IF NOT EXISTS idx_youtube_uploads_due ON youtube_uploads(state,upload_at,job_id)")


def _public(row):
    return {k: row[k] for k in ("job_id","workspace_id","channel_id","remote_channel_id",
        "state","title","file_bytes","bytes_uploaded","video_id","error","attempts","created_at","updated_at","upload_at")}


def tasks(w,c):
    yt._link(w,c)
    initialize()
    with core.connect() as db:
        return [_public(r) for r in db.execute("""SELECT * FROM youtube_uploads WHERE workspace_id=?
            AND channel_id=? ORDER BY created_at DESC,job_id DESC LIMIT 100""",(w,c))]


def _fingerprint(path):
    before=path.stat()
    with path.open("rb") as f:
        digest=hashlib.file_digest(f,"sha256").hexdigest()
    after=path.stat()
    if before.st_size != after.st_size or before.st_mtime_ns != after.st_mtime_ns:
        raise ValueError("Export changed while being checked")
    if after.st_size <= 0:
        raise ValueError("Export file is empty")
    return digest,after.st_size,after.st_mtime_ns


def _export(w,c,job):
    with core.connect() as db:
        row=db.execute("""SELECT a.*,j.format,j.state AS job_state FROM assembly_exports a
            JOIN production_jobs j ON j.id=a.job_id WHERE a.job_id=? AND a.workspace_id=?
            AND a.channel_id=? AND a.state='ready'""",(job,w,c)).fetchone()
    if not row or not row["output_path"]:
        raise ValueError("Export not found in this channel")
    if row["job_state"] not in ("approved","completed"):
        raise ValueError("Only an approved, finished local export can be uploaded")
    path=Path(row["output_path"]).resolve()
    if path.parent!=editor.OUT.resolve() or path.suffix.lower()!=".mp4" or not path.is_file():
        raise ValueError("Export file not found")
    return path,row


def _now():
    return datetime.now(timezone.utc)


def _validate_upload_time(value):
    if value is None:
        return None
    try:
        due = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if due.utcoffset() is None:
            raise ValueError()
        due = due.astimezone(timezone.utc)
    except (ValueError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError("Choose an upload time with a timezone") from exc
    now = _now()
    if due <= now or due > now + timedelta(days=365):
        raise ValueError("Schedule a future upload time within one year")
    return due.isoformat(timespec="microseconds")


def enqueue(w,c,job,title,description,category_id,made_for_kids,consent,expected_output=None,upload_at=None):
    initialize()
    if consent is not True:
        raise ValueError("Explicit private upload approval is required")
    upload_at = _validate_upload_time(upload_at)
    if not isinstance(made_for_kids,bool):
        raise ValueError("Select whether the video is made for kids")
    if not isinstance(title,str) or not title.strip() or len(title.strip())>100 or any(ch in title for ch in "<>"):
        raise ValueError("YouTube title must be 1–100 characters without angle brackets")
    if not isinstance(description,str) or len(description.encode("utf-8"))>5000 or any(ch in description for ch in "<>"):
        raise ValueError("Description must fit 5000 UTF-8 bytes without angle brackets")
    if not isinstance(category_id,str) or not re.fullmatch(r"[0-9]{1,3}",category_id):
        raise ValueError("Choose a valid YouTube category")
    link=yt._link(w,c)
    if not link or not link["upload_authorized"]:
        raise ValueError("Authorize YouTube uploads for this channel first")
    path,export=_export(w,c,job)
    if expected_output is not None and expected_output!=export['output_path']:
        raise ValueError('Export version changed; preview and approve the newest video')
    assembly.validate_output(path,export["format"],export["quality"],export["caption_mode"],export["total_seconds"])
    digest,size,_=_fingerprint(path)
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        current=db.execute("""SELECT 1 FROM youtube_links WHERE local_channel_id=? AND workspace_id=?
            AND remote_channel_id=? AND upload_authorized=1""",(c,w,link["remote_channel_id"])).fetchone()
        if not current:
            raise ValueError("YouTube authorization changed; review and approve again")
        if db.execute("SELECT 1 FROM youtube_uploads WHERE job_id=?",(job,)).fetchone():
            raise ValueError("This job already has an upload record")
        scheduler_claims = db.execute("""SELECT 1 FROM sqlite_master
            WHERE type='table' AND name='scheduler_private_claims'""").fetchone()
        if scheduler_claims and db.execute("""SELECT 1 FROM youtube_uploads u
            JOIN scheduler_private_claims c ON c.job_id=u.job_id
            WHERE u.remote_channel_id=? AND u.file_sha256=?""",(link["remote_channel_id"],digest)).fetchone():
            raise ValueError("These exact bytes already have a Scheduler private upload claim")
        latest=db.execute("SELECT output_path FROM assembly_exports WHERE job_id=? AND state='ready'",(job,)).fetchone()
        if not latest or latest["output_path"]!=export["output_path"]:
            raise ValueError("Export changed during upload approval; review the newest video")
        db.execute("""INSERT INTO youtube_uploads
            (job_id,workspace_id,channel_id,remote_channel_id,state,title,description,category_id,made_for_kids,file_sha256,file_bytes,upload_at)
            VALUES(?,?,?,?,'pending',?,?,?,?,?,?,?)""",
            (job,w,c,link["remote_channel_id"],title.strip(),description,category_id,int(made_for_kids),digest,size,upload_at))
        db.execute("""INSERT INTO audit_log(workspace_id,channel_id,job_id,action)
            VALUES(?,?,?,'youtube_private_upload_approved')""",(w,c,job))
        return _public(db.execute("SELECT * FROM youtube_uploads WHERE job_id=?",(job,)).fetchone())


def retry(w,c,job):
    initialize()
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row=db.execute("SELECT * FROM youtube_uploads WHERE job_id=? AND workspace_id=? AND channel_id=?",(job,w,c)).fetchone()
        if not row or row["state"] not in ("failed","interrupted"):
            raise ValueError("Only failed or interrupted uploads can be retried")
        claimed, link = claimed_link(db,row)
        if claimed and not link:
            raise ValueError("Scheduler upload authorization changed; review in YouTube Studio before continuing")
        if not claimed and not db.execute("""SELECT 1 FROM youtube_links WHERE local_channel_id=? AND workspace_id=?
                AND remote_channel_id=? AND upload_authorized=1""",(c,w,row["remote_channel_id"])).fetchone():
            raise ValueError("Reconnect the original YouTube channel before retrying")
        db.execute("UPDATE youtube_uploads SET state='pending',error=NULL,updated_at=CURRENT_TIMESTAMP WHERE job_id=?",(job,))
        return _public(db.execute("SELECT * FROM youtube_uploads WHERE job_id=?",(job,)).fetchone())


def cancel(w,c,job):
    initialize()
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row=db.execute("SELECT * FROM youtube_uploads WHERE job_id=? AND workspace_id=? AND channel_id=?",(job,w,c)).fetchone()
        if not row or row["state"]!="pending":
            raise ValueError("Only pending upload tasks can be cancelled")
        # A resumed pending task can already have bytes on Google; retain its session
        # and tell the creator to check Studio rather than claiming remote deletion.
        error="Local task cancelled. Check YouTube Studio if a previous transfer started." if row["encrypted_session"] else None
        db.execute("UPDATE youtube_uploads SET state='cancelled',error=?,updated_at=CURRENT_TIMESTAMP WHERE job_id=?",(error,job))
        return _public(db.execute("SELECT * FROM youtube_uploads WHERE job_id=?",(job,)).fetchone())


def validate_session(url):
    parsed=urlsplit(url)
    if (parsed.scheme!="https" or parsed.netloc not in ("www.googleapis.com","youtube.googleapis.com")
            or parsed.path!="/upload/youtube/v3/videos" or not parse_qs(parsed.query).get("upload_id")
            or parsed.fragment):
        raise ValueError("Google returned an invalid upload session")
    return url


def _http(method,url,access,**kwargs):
    try:
        headers={"Authorization":"Bearer "+access} | kwargs.pop("headers",{})
        with httpx.Client(timeout=httpx.Timeout(120,connect=10),follow_redirects=False) as client:
            return client.request(method,url,headers=headers,**kwargs)
    except httpx.HTTPError as exc:
        # Never include resumable URL or credentials in logs or status.
        raise RuntimeError("YouTube upload network request failed; retry the existing session") from exc


def initiate(row,access):
    response=_http("POST",UPLOAD_URL,access,
        params={"part":"snippet,status","uploadType":"resumable","notifySubscribers":"false"},
        headers={"X-Upload-Content-Type":"video/mp4","X-Upload-Content-Length":str(row["file_bytes"])},
        json={"snippet":{"title":row["title"],"description":row["description"],"categoryId":row["category_id"]},
              "status":{"privacyStatus":"private","selfDeclaredMadeForKids":bool(row["made_for_kids"])}})
    if not response.is_success or not response.headers.get("Location"):
        raise RuntimeError(f"Could not initiate private upload (HTTP {response.status_code})")
    return validate_session(response.headers["Location"])


def query_session(session,access,total):
    return _http("PUT",validate_session(session),access,
                 headers={"Content-Length":"0","Content-Range":f"bytes */{total}"},content=b"")


def send_chunk(session,access,data,offset,total):
    return _http("PUT",validate_session(session),access,content=data,
        headers={"Content-Type":"video/mp4","Content-Length":str(len(data)),
                 "Content-Range":f"bytes {offset}-{offset+len(data)-1}/{total}"})


def next_offset(response,total):
    value=response.headers.get("Range")
    if not value:
        return 0
    m=re.fullmatch(r"bytes=0-([0-9]+)",value)
    if not m or not 0<=int(m[1])<total:
        raise ValueError("Invalid YouTube upload range")
    return int(m[1])+1


def verify_result(result,remote):
    identifier=result.get("id")
    if (not isinstance(identifier,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}",identifier)
            or result.get("snippet",{}).get("channelId")!=remote
            or result.get("status",{}).get("privacyStatus")!="private"):
        raise ValueError("Upload response did not confirm the intended private channel video")
    return identifier


def _update(job,**fields):
    # Field names are supplied only by internal callers.
    fields["updated_at"]=None
    assignments=",".join(k+"=CURRENT_TIMESTAMP" if k=="updated_at" else k+"=?" for k in fields)
    values=[v for k,v in fields.items() if k!="updated_at"]
    with core.connect() as db:
        db.execute("UPDATE youtube_uploads SET "+assignments+" WHERE job_id=?",(*values,job))
        return _public(db.execute("SELECT * FROM youtube_uploads WHERE job_id=?",(job,)).fetchone())


def _linked(row):
    with core.connect() as db:
        claimed, link = claimed_link(db,row)
        if claimed:
            if not link:
                current=db.execute("SELECT encrypted_session FROM youtube_uploads WHERE job_id=?",(row["job_id"],)).fetchone()
                if current and current["encrypted_session"]:
                    raise ReviewRequired("Scheduler upload authorization changed; review in YouTube Studio")
                raise ValueError("Scheduler upload authorization changed; approve again before transferring")
            return link
    link=yt._link(row["workspace_id"],row["channel_id"])
    if not link or not link["upload_authorized"] or link["remote_channel_id"]!=row["remote_channel_id"]:
        raise ValueError("Original YouTube upload authorization is no longer available")
    return link


def _response(response,row):
    if response.status_code in (200,201):
        try:
            identifier=verify_result(response.json(),row["remote_channel_id"])
        except (ValueError,TypeError,AttributeError) as exc:
            raise ReviewRequired("Google may have received the video; verify YouTube Studio before any new upload") from exc
        with core.connect() as db:
            db.execute("""UPDATE youtube_uploads SET state='uploaded',video_id=?,bytes_uploaded=file_bytes,
                encrypted_session=NULL,error=NULL,updated_at=CURRENT_TIMESTAMP WHERE job_id=?""",(identifier,row["job_id"]))
            db.execute("""INSERT INTO audit_log(workspace_id,channel_id,job_id,action,detail)
                VALUES(?,?,?,'youtube_private_uploaded',?)""",(row["workspace_id"],row["channel_id"],row["job_id"],identifier))
            return _public(db.execute("SELECT * FROM youtube_uploads WHERE job_id=?",(row["job_id"],)).fetchone())
    if response.status_code in (404,410):
        raise ReviewRequired("Upload session expired or is unknown. Check YouTube Studio; no second upload will be started.")
    if response.status_code!=308:
        raise RuntimeError(f"YouTube upload request failed (HTTP {response.status_code}); retry same session")
    try:
        offset=next_offset(response,row["file_bytes"])
    except ValueError as exc:
        raise ReviewRequired("Google returned an invalid upload range; verify YouTube Studio") from exc
    _update(row["job_id"],bytes_uploaded=offset)
    return offset


def _source_identity(stat):
    return stat.st_dev,stat.st_ino,stat.st_size,stat.st_mtime_ns,stat.st_ctime_ns


@contextmanager
def _approved_snapshot(path,row):
    """Keep a bounded, automatically discarded, byte-verified handle."""
    total=row["file_bytes"]
    if type(total) is not int or not 1 <= total <= MAX_SNAPSHOT_BYTES:
        raise ValueError("Approved export exceeds the private transfer snapshot size limit")
    tempdir=tempfile.gettempdir()
    try:
        if shutil.disk_usage(tempdir).free < total + MIN_SNAPSHOT_FREE_BYTES:
            raise RuntimeError("Not enough temporary disk space to verify private transfer")
        with tempfile.TemporaryFile(mode="w+b",dir=tempdir) as snapshot:
            with path.open("rb") as original:
                before=_source_identity(os.fstat(original.fileno()))
                if before[2]!=total:
                    raise ValueError("Export changed since private upload approval")
                digest=hashlib.sha256()
                remaining=total
                while remaining:
                    block=original.read(min(CHUNK,remaining))
                    if not block:
                        raise ValueError("Export changed since private upload approval")
                    remaining-=len(block)
                    digest.update(block)
                    snapshot.write(block)
                if original.read(1) or _source_identity(os.fstat(original.fileno()))!=before:
                    raise ValueError("Export changed while creating the private transfer snapshot")
            if digest.hexdigest()!=row["file_sha256"] or _source_identity(path.stat())!=before:
                raise ValueError("Export changed since private upload approval")
            snapshot.flush()
            snapshot.seek(0)
            yield snapshot,before
    except OSError as exc:
        raise ValueError("Approved export or temporary transfer storage is unavailable") from exc


def _ensure_source_identity(path,identity,*,has_session):
    try:
        same=_source_identity(path.stat())==identity
    except OSError:
        same=False
    if not same:
        if has_session:
            raise ReviewRequired("Export changed during transfer; check YouTube Studio")
        raise ValueError("Export changed before opening a private transfer session")


def _execute(row):
    job=row["job_id"]
    path,_=_export(row["workspace_id"],row["channel_id"],job)
    total=row["file_bytes"]
    with _approved_snapshot(path,row) as (source,identity):
        link=_linked(row)
        client=yt.config()
        if client["client_id"]!=link["client_id"]:
            raise ValueError("Use original OAuth client configuration")
        access=yt.refresh_access(yt.unprotect(link["encrypted_refresh"]),client)
        if yt.read_channel(access)["id"]!=row["remote_channel_id"]:
            raise ValueError("Authorized channel does not match reviewed upload")
        _ensure_source_identity(path,identity,has_session=bool(row["encrypted_session"]))
        _linked(row)
        if row["encrypted_session"]:
            session=validate_session(yt.unprotect(row["encrypted_session"]))
            result=_response(query_session(session,access,total),row)
            if isinstance(result,dict):
                return result
            offset=result
        else:
            session=initiate(row,access)
            _update(job,encrypted_session=yt.protect(session))
            offset=0
        while offset<total:
            _linked(row)  # respect revoked local authorization between chunks
            _ensure_source_identity(path,identity,has_session=True)
            source.seek(offset)
            data=source.read(min(CHUNK,total-offset))
            if not data:
                raise ReviewRequired("Verified transfer snapshot became unreadable; check YouTube Studio")
            result=_response(send_chunk(session,access,data,offset,total),row)
            if isinstance(result,dict):
                return result
            if result<=offset or result>offset+len(data):
                raise RuntimeError("YouTube acknowledged an unexpected offset; retry same session")
            offset=result
    raise ReviewRequired("All bytes acknowledged without final video ID; check YouTube Studio")


def run_once():
    initialize()
    with worker_lock(".upload-worker.lock"):
        with core.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""UPDATE youtube_uploads SET state='interrupted',
                error='Upload worker stopped; retry resumes the same session',updated_at=CURRENT_TIMESTAMP
                WHERE state='uploading'""")
            # The HTTP flag controls approvals; worker execution has its own opt-in.
            # Stop selecting Scheduler transfers while off, without changing pending
            # rows or blocking standalone private uploads already supported here.
            exclude_scheduler = ""
            if os.getenv(SCHEDULER_WORKER_FLAG) != "1" and db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduler_private_claims'"
            ).fetchone():
                exclude_scheduler = """AND NOT EXISTS (
                    SELECT 1 FROM scheduler_private_claims s WHERE s.job_id=youtube_uploads.job_id
                )"""
            row=db.execute(f"""SELECT * FROM youtube_uploads WHERE state='pending'
                AND (upload_at IS NULL OR upload_at<=?) {exclude_scheduler}
                ORDER BY COALESCE(upload_at,replace(created_at,' ','T')||'.000000+00:00'),job_id LIMIT 1""",
                (_now().isoformat(timespec="microseconds"),)).fetchone()
            if not row:
                return None
            job=row["job_id"]
            db.execute("""UPDATE youtube_uploads SET state='uploading',attempts=attempts+1,
                updated_at=CURRENT_TIMESTAMP WHERE job_id=?""",(job,))
        try:
            return _execute(row)
        except ReviewRequired as exc:
            return _update(job,state="review_required",error=str(exc))
        except Exception as exc:
            # No arbitrary exception text: it can include a bearer session URL.
            with core.connect() as db:
                saved=db.execute("SELECT encrypted_session FROM youtube_uploads WHERE job_id=?",(job,)).fetchone()
            state="interrupted" if saved and saved["encrypted_session"] else "failed"
            reason=str(exc) if isinstance(exc,(ValueError,RuntimeError)) and not isinstance(exc,httpx.HTTPError) else "Upload failed; review local configuration"
            # Internal known errors are sanitized; protect against unexpected third-party URL strings.
            if "http://" in reason or "https://" in reason:
                reason="Upload failed; review local configuration"
            return _update(job,state=state,error=reason[:400])


def main():
    parser=argparse.ArgumentParser(description="Local private YouTube upload worker")
    parser.add_argument("--once",action="store_true")
    args=parser.parse_args()
    core.initialize()
    while True:
        try:
            result=run_once()
            if result:
                print(f"Upload job {result['job_id']}: {result['state']}",flush=True)
            if args.once:
                return
            if result is None:
                time.sleep(3)
        except KeyboardInterrupt:
            return
        except RuntimeError as exc:
            parser.exit(1,str(exc)+"\n")


if __name__=="__main__":
    main()
