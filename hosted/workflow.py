"""Hosted pilot: model and worker independent of the Windows/SQLite runtime."""
import hashlib
import json
import math
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

MAX_BYTES = 32 * 1024 * 1024
LEASE_SECONDS = 300
MAX_ATTEMPTS = 3


def utcnow():
    return datetime.now(timezone.utc)


def prefix(owner, job):
    return "pilot/" + hashlib.sha256(owner.encode()).hexdigest() + "/" + job + "/"


def intake(store, uid, job, filename, now=utcnow):
    def create(item):
        if item is not None:
            if item["owner"] != uid or item["filename"] != filename:
                raise ValueError("Use a new intake ID for a different recording")
            return item
        return dict(id=job, owner=uid, filename=filename, source=prefix(uid, job)+"source.mp4",
                    rights="creator_owned", state="awaiting_upload", attempts=0, created=now())
    return store.change(job, create)


def queue_uploaded(store, uid, job, generation, now=utcnow):
    def queue(row):
        if row is None or row["owner"] != uid:
            return row
        if row["state"] != "awaiting_upload":
            return row
        return row | dict(state="queued", source_generation=generation, due_at=now())
    return store.change(job, queue)


def terminal(row, **changes):
    return {k:v for k,v in row.items() if k not in ('due_at','lease')} | changes


def claim(store, job, now=utcnow):
    token = uuid4().hex
    stamp = now()

    def lease(row):
        if not row or row["state"] not in ("queued","running") or row["due_at"] > stamp:
            return row
        if row["attempts"] >= MAX_ATTEMPTS:
            return terminal(row,state="failed",error="The retry limit was reached")
        return row | dict(state="running", attempts=row["attempts"]+1, lease=token,
                          due_at=stamp+timedelta(seconds=LEASE_SECONDS))
    row = store.change(job, lease)
    return row if row and row.get("lease")==token else None


def finish(store, row, *, result=None, error=None, retry=False, now=utcnow):
    stamp = now()

    def update(current):
        if (not current or current["state"]!="running" or current["lease"]!=row["lease"]
                or current["due_at"]<=stamp):
            return current
        if result:
            return terminal(current,state="ready",error=None,output=result[0],
                            output_generation=result[1],finished=stamp)
        if retry and current["attempts"]<MAX_ATTEMPTS:
            return current | dict(state="queued", due_at=stamp+timedelta(seconds=60), lease=None, error=error)
        return terminal(current,state="failed",error=error)
    return store.change(row["id"], update)


def _probe(path):
    try:
        proc = subprocess.run(["ffprobe","-v","error","-protocol_whitelist","file,pipe","-f","mov",
                               "-show_entries","format=duration:stream=codec_type,width,height",
                               "-of","json",str(path)], capture_output=True, check=True, timeout=15)
        info=json.loads(proc.stdout)
        duration=float(info["format"]["duration"])
        stream=next(s for s in info["streams"] if s["codec_type"]=="video")
        if (not math.isfinite(duration) or not 2<=duration<=1800
                or not 1<=stream.get("width",0)<=3840 or not 1<=stream.get("height",0)<=3840):
            raise ValueError()
        return duration
    except (ValueError,KeyError,StopIteration,subprocess.SubprocessError) as exc:
        raise ValueError("Use a playable MP4 of 2 seconds to 30 minutes, at up to 3840 pixels per side") from exc


def render_preview(source, target):
    duration=min(20,_probe(source))
    try:
        subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-nostdin","-protocol_whitelist","file,pipe",
                        "-f","mov","-threads","2","-i",str(source),"-map","0:v:0","-map","0:a:0?",
                        "-t",str(duration),"-vf",
                        "scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1",
                        "-filter_threads","1","-r","30","-c:v","libx264","-threads","2","-preset","veryfast",
                        "-pix_fmt","yuv420p","-c:a","aac","-movflags","+faststart",str(target)],
                       check=True, capture_output=True, timeout=180)
        if _probe(target)<1.5 or not 0<target.stat().st_size<=MAX_BYTES:
            raise ValueError("The preview did not meet export limits")
    except subprocess.CalledProcessError as exc:
        raise ValueError("FFmpeg could not render this recording") from exc


def work_once(store, media, encoder=render_preview, now=utcnow):
    for job in store.due(now()):
        row=claim(store,job,now)
        if not row:
            continue
        with tempfile.TemporaryDirectory(prefix="ap-pilot-") as tmp:
            source,target = Path(tmp)/"in.mp4",Path(tmp)/"out.mp4"
            try:
                media.download(row["source"],row["source_generation"],source)
                encoder(source,target)
                key=prefix(row["owner"],job)+"attempts/"+row["lease"]+".mp4"
                generation=media.save(key,target)
                return finish(store,row,result=(key,generation),now=now)
            except ValueError as exc:
                return finish(store,row,error=str(exc),now=now)
            except Exception:
                return finish(store,row,error="Temporary worker or storage error",retry=True,now=now)
    return None
