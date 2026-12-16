"""Unwired atomic Scheduler-to-private-upload queue adapter.

Do not expose or launch this adapter until the exact confirmation UI is in use.
This module never contacts YouTube and doesn't start an upload worker.
"""
import hmac
import json
from pathlib import Path

from app import editor, platform_core as core, scheduler_private_review as review
from app import scheduler_upload_grants as grants, youtube_upload as uploads


def initialize():
    uploads.initialize()
    grants.initialize()
    with core.connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS scheduler_private_claims (
                plan_id INTEGER PRIMARY KEY REFERENCES scheduler_drafts(id),
                job_id INTEGER NOT NULL UNIQUE REFERENCES youtube_uploads(job_id),
                review_digest TEXT NOT NULL,
                grant_generation TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TRIGGER IF NOT EXISTS scheduler_claimed_plan_cancel_guard
            BEFORE UPDATE OF state ON scheduler_drafts
            WHEN NEW.state='cancelled' AND EXISTS (
                SELECT 1 FROM scheduler_private_claims WHERE plan_id=OLD.id
            )
            BEGIN
                SELECT RAISE(ABORT, 'Plan already claimed; review its private upload record');
            END;
        """)
        db.execute("BEGIN IMMEDIATE")
        if "grant_generation" not in {r["name"] for r in db.execute("PRAGMA table_info(scheduler_private_claims)")}:
            db.execute("ALTER TABLE scheduler_private_claims ADD COLUMN grant_generation TEXT")


def submit(w,c,plan_id,*,review_dto,expected_remote_channel_id,private_upload_approved):
    confirmed=review.recheck(w,c,plan_id,review=review_dto,expected_remote_channel_id=expected_remote_channel_id,
                             private_upload_approved=private_upload_approved)
    initialize()
    job=confirmed["job_id"]
    remote=confirmed["remote_channel_id"]
    digest=confirmed["export_sha256"]
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        plan=db.execute("""SELECT * FROM scheduler_drafts WHERE id=? AND workspace_id=? AND channel_id=?
            AND state='draft' AND visibility='private'""",(plan_id,w,c)).fetchone()
        binding=dict(job_id=job,remote_channel_id=remote,export_filename=confirmed["export_filename"],
                     export_sha256=digest,export_bytes=confirmed["export_bytes"],
                     scheduled_at=confirmed["transfer_at_utc"],title=confirmed["title"],
                     description=confirmed["description"],video_rights_confirmed=1,
                     audio_basis=confirmed["audio_basis"],audio_rights_confirmed=int(confirmed["audio_rights_confirmed"]))
        if not plan or any(plan[key]!=value for key,value in binding.items()):
            raise ValueError("Plan changed or was cancelled during private upload confirmation")
        link=db.execute("""SELECT l.profile_json,g.generation FROM youtube_links l
            JOIN scheduler_upload_grants g USING (local_channel_id) WHERE workspace_id=? AND local_channel_id=?
            AND remote_channel_id=? AND upload_authorized=1""",(w,c,remote)).fetchone()
        profile=json.loads(link["profile_json"]) if link else {}
        if not isinstance(profile,dict) or profile.get("id")!=remote or profile.get("title")!=confirmed["channel_title"]:
            raise ValueError("Linked channel or upload authorization changed during confirmation")
        generation=link["generation"]
        payload={key:value for key,value in confirmed.items() if key!="review_digest"}
        if not hmac.compare_digest(confirmed["review_digest"], review._token(payload,generation)):
            raise ValueError("Linked channel or upload authorization changed during confirmation")
        if db.execute("""SELECT 1 FROM scheduler_private_claims WHERE plan_id=? OR job_id=?""",(plan_id,job)).fetchone():
            raise ValueError("This plan already has a private upload claim")
        if db.execute("""SELECT 1 FROM youtube_uploads WHERE job_id=? OR (remote_channel_id=? AND file_sha256=?)""",
                      (job,remote,digest)).fetchone():
            raise ValueError("A private upload record already exists for this job or exact file")
        export=db.execute("""SELECT a.output_path FROM assembly_exports a JOIN production_jobs j ON j.id=a.job_id
            WHERE a.workspace_id=? AND a.channel_id=? AND a.job_id=? AND a.state='ready'
                AND j.workspace_id=a.workspace_id AND j.channel_id=a.channel_id AND j.state IN ('approved','completed')""",
            (w,c,job)).fetchone()
        path=Path(export["output_path"]).resolve() if export and export["output_path"] else None
        if not path or path.parent!=editor.OUT.resolve() or path.suffix.lower()!=".mp4" or path.name!=confirmed["export_filename"] or not path.is_file():
            raise ValueError("The active export changed during private upload confirmation")
        # Hash under the database claim lock. The worker independently rechecks bytes before transfer.
        actual,size,_=uploads._fingerprint(path)
        if actual!=digest or size!=confirmed["export_bytes"]:
            raise ValueError("Export bytes changed during private upload confirmation")
        when=uploads._validate_upload_time(confirmed["transfer_at_utc"])
        db.execute("""INSERT INTO youtube_uploads
            (job_id,workspace_id,channel_id,remote_channel_id,state,title,description,category_id,made_for_kids,file_sha256,file_bytes,upload_at)
            VALUES(?,?,?,?,'pending',?,?,?,?,?,?,?)""",
            (job,w,c,remote,confirmed["title"],confirmed["description"],confirmed["category_id"],int(confirmed["made_for_kids"]),digest,size,when))
        db.execute("INSERT INTO scheduler_private_claims (plan_id,job_id,review_digest,grant_generation) VALUES(?,?,?,?)",
                   (plan_id,job,confirmed["review_digest"],generation))
        db.execute("""INSERT INTO audit_log (workspace_id,channel_id,job_id,action)
                   VALUES(?,?,?,'scheduler_private_upload_explicitly_confirmed')""",(w,c,job))
        return uploads._public(db.execute("SELECT * FROM youtube_uploads WHERE job_id=?",(job,)).fetchone())
