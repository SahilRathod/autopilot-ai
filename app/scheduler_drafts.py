"""Local scheduling notes only. Nothing in this module can transfer media."""
from datetime import datetime, timedelta, timezone
import json
import re
import shutil
import subprocess

from app import media_intelligence as media, platform_core as core
from app import video_assembly as assembly, youtube_connection as youtube
from app import youtube_upload as uploads

UTC_INSTANT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")


def _utc(value):
    now = datetime.now(timezone.utc)
    if not isinstance(value, str) or UTC_INSTANT.fullmatch(value) is None:
        raise ValueError("Invalid date: use YYYY-MM-DDTHH:MM:SSZ in UTC")
    try:
        due = datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValueError("Invalid UTC date or time") from exc
    if not now < due <= now + timedelta(days=365):
        raise ValueError("Invalid date: choose a future time within one year")
    return value


def _probe_silent(path):
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise RuntimeError("FFprobe is required to verify a silent export")
    try:
        output = subprocess.run([ffprobe, "-v", "error", "-show_entries", "stream=codec_type",
                                 "-of", "json", str(path)], check=True, capture_output=True,
                                text=True, timeout=15)
        streams = [s["codec_type"] for s in json.loads(output.stdout)["streams"]]
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        raise ValueError("Invalid export: could not verify its audio streams") from exc
    if "video" not in streams:
        return False
    if "audio" not in streams:
        return True
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("FFmpeg is required to verify digital silence")
    try:
        result = subprocess.run([ffmpeg, "-nostdin", "-v", "info", "-i", str(path), "-map", "0:a",
                                 "-af", "astats=metadata=0:reset=0", "-f", "null", "-"],
                                check=True, capture_output=True, text=True, timeout=45)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError("Invalid export: could not verify digital silence") from exc
    peaks = re.findall(r"Peak level dB:\s*([^\s]+)", result.stderr)
    return len(peaks) >= streams.count("audio") and all(peak == "-inf" for peak in peaks)


def initialize():
    assembly.initialize()
    youtube.initialize()
    with core.connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS scheduler_drafts (
                id INTEGER PRIMARY KEY,
                workspace_id INTEGER NOT NULL REFERENCES workspaces(id),
                channel_id INTEGER NOT NULL REFERENCES channels(id),
                job_id INTEGER NOT NULL REFERENCES production_jobs(id),
                remote_channel_id TEXT NOT NULL,
                export_filename TEXT NOT NULL,
                export_sha256 TEXT NOT NULL,
                export_bytes INTEGER NOT NULL CHECK(export_bytes > 0),
                scheduled_at TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility='private'),
                video_rights_confirmed INTEGER NOT NULL CHECK(video_rights_confirmed=1),
                audio_basis TEXT NOT NULL CHECK(audio_basis IN ('owned','licensed','silent')),
                audio_rights_confirmed INTEGER NOT NULL CHECK(audio_rights_confirmed IN (0,1)),
                state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','cancelled')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                cancelled_at TEXT
            );
            CREATE UNIQUE INDEX IF NOT EXISTS scheduler_one_draft_per_job
                ON scheduler_drafts(job_id) WHERE state='draft';
            CREATE UNIQUE INDEX IF NOT EXISTS scheduler_one_draft_per_file
                ON scheduler_drafts(remote_channel_id,export_sha256) WHERE state='draft';
        """)


def _record(row):
    return dict(row) | {"execution_enabled": False, "visibility": "private"}


def create(w, c, job_id, scheduled_at, title, description, video_rights_confirmed, audio_basis, audio_rights_confirmed=False):
    media._channel(w, c)
    initialize()
    scheduled_at = _utc(scheduled_at)
    if not isinstance(title,str) or not 1 <= len(title.strip()) <= 100 or any(ord(c)<32 for c in title):
        raise ValueError("Invalid title")
    if not isinstance(description,str) or len(description) > 5000 or any(ord(c)<32 and c not in "\r\n\t" for c in description):
        raise ValueError("Invalid description")
    title = title.strip()
    if (video_rights_confirmed is not True or type(audio_rights_confirmed) is not bool
            or audio_basis not in ("owned", "licensed", "silent")
            or (audio_basis != "silent") != audio_rights_confirmed):
        raise ValueError("Invalid rights declaration: confirm video and audio rights or verify no audio track")
    with core.connect() as db:
        link = db.execute("SELECT remote_channel_id FROM youtube_links WHERE workspace_id=? AND local_channel_id=?",
                          (w, c)).fetchone()
    if not link:
        raise ValueError("Link a YouTube profile before saving a local plan")
    remote = link["remote_channel_id"]
    path, export = uploads._export(w, c, job_id)
    fp = uploads._fingerprint(path)
    if audio_basis == "silent" and not _probe_silent(path):
        raise ValueError("Invalid silent declaration: this export contains non-silent audio or no readable video stream")
    if uploads._fingerprint(path) != fp:
        raise ValueError("Export changed while checking its audio")
    digest, size, mtime_ns = fp
    values = (w,c,job_id,remote,path.name,digest,size,scheduled_at,title,description,audio_basis,int(audio_rights_confirmed))
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        current = db.execute("""SELECT a.output_path FROM assembly_exports a JOIN production_jobs j ON j.id=a.job_id
            WHERE a.workspace_id=? AND a.channel_id=? AND a.job_id=? AND a.state='ready'
            AND j.state IN ('approved','completed')""", (w,c,job_id)).fetchone()
        stat = path.stat()
        if not current or current["output_path"] != export["output_path"] or (stat.st_size,stat.st_mtime_ns) != (size,mtime_ns):
            raise ValueError("Export changed before the plan was saved")
        if not db.execute("""SELECT 1 FROM youtube_links WHERE workspace_id=?
            AND local_channel_id=? AND remote_channel_id=?""", (w,c,remote)).fetchone():
            raise ValueError("Linked profile changed before the plan was saved")
        old = db.execute("""SELECT * FROM scheduler_drafts WHERE state='draft' AND
            (job_id=? OR (remote_channel_id=? AND export_sha256=?))""", (job_id,remote,digest)).fetchone()
        if old:
            keys = ("workspace_id","channel_id","job_id","remote_channel_id","export_filename","export_sha256",
                    "export_bytes","scheduled_at","title","description","audio_basis","audio_rights_confirmed")
            if tuple(old[key] for key in keys) == values:
                return _record(old)
            raise ValueError("An active plan already exists; cancel it before creating a replacement")
        identifier = db.execute("""INSERT INTO scheduler_drafts (workspace_id,channel_id,job_id,remote_channel_id,
            export_filename,export_sha256,export_bytes,scheduled_at,title,description,audio_basis,audio_rights_confirmed,
            video_rights_confirmed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)""", values).lastrowid
        return _record(db.execute("SELECT * FROM scheduler_drafts WHERE id=?", (identifier,)).fetchone())


def plans(w,c):
    media._channel(w,c)
    initialize()
    with core.connect() as db:
        return [_record(row) for row in db.execute("""SELECT * FROM scheduler_drafts
            WHERE workspace_id=? AND channel_id=? ORDER BY id DESC LIMIT 100""", (w,c))]


def cancel(w,c,identifier):
    media._channel(w,c)
    initialize()
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""UPDATE scheduler_drafts SET state='cancelled',cancelled_at=CURRENT_TIMESTAMP
            WHERE workspace_id=? AND channel_id=? AND id=? AND state='draft'""", (w,c,identifier))
        row = db.execute("SELECT * FROM scheduler_drafts WHERE workspace_id=? AND channel_id=? AND id=?",
                         (w,c,identifier)).fetchone()
        if not row:
            raise ValueError("Plan not found in this channel")
        return _record(row)


def eligible_exports(w,c):
    media._channel(w,c)
    initialize()
    with core.connect() as db:
        rows = db.execute("""SELECT a.job_id,j.title,j.format,a.total_seconds FROM assembly_exports a
                            JOIN production_jobs j ON j.id=a.job_id
                            WHERE a.workspace_id=? AND a.channel_id=? AND a.state='ready'
                            AND j.state IN ('approved','completed') ORDER BY a.job_id DESC LIMIT 100""", (w,c)).fetchall()
    eligible = []
    for row in rows:
        try:
            uploads._export(w,c,row["job_id"])
        except ValueError:
            continue
        eligible.append(dict(row))
    return eligible
