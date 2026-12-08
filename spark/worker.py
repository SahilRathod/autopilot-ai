"""Outbound-only Spark worker. Never sends footage or YouTube requests."""
import argparse
from getpass import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

import httpx

from hosted.workflow import render_preview

ROOT = Path(__file__).resolve().parents[1]
INBOX = ROOT / "media" / "raw" / "spark"
OUTPUT = ROOT / "media" / "output" / "spark"
CONFIG = ROOT / "data" / "spark-worker.json"
JOB_ID = re.compile(r"[0-9a-f]{32}", re.ASCII)
FILENAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _.-]{0,119}[.]mp4", re.ASCII)
MAX_INPUT = 512 * 1024 * 1024


class SparkStore:
    def __init__(self, client, project, token):
        self.client = client
        self.root = f"https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents"
        self.document = f"projects/{project}/databases/(default)/documents/spark/current"
        self.header = {"Authorization": f"Bearer {token}"}

    def get(self):
        response = self.client.get(self.root + "/spark/current", headers=self.header)
        if response.status_code == 404:
            return None
        response.raise_for_status()
        row = response.json()
        return {k: next(iter(v.values())) for k, v in row["fields"].items()}, row["updateTime"]

    def update(self, version, timestamp, **fields):
        response = self.client.post(self.root + ":commit", headers=self.header, json={
            "writes": [{
                "update": {"name": self.document, "fields": {
                    k: {"stringValue": v} for k, v in fields.items()
                }},
                "updateMask": {"fieldPaths": list(fields)},
                "updateTransforms": [{"fieldPath": timestamp, "setToServerValue": "REQUEST_TIME"}],
                "currentDocument": {"updateTime": version},
            }]
        })
        if not response.is_success and response.json().get("error", {}).get("status") in {
            "ABORTED", "FAILED_PRECONDITION"
        }:
            return None
        response.raise_for_status()
        return response.json()["writeResults"][0]["updateTime"]


def _copy_input(source, temporary):
    if source.is_symlink() or source.resolve(strict=True).parent != source.parent.resolve():
        raise ValueError("Use a regular recording directly in the Spark inbox")
    before = source.stat()
    if not source.is_file() or not 0 < before.st_size <= MAX_INPUT:
        raise ValueError("Recording is too large or invalid")
    with source.open("rb") as raw, temporary.open("wb") as copy:
        # Bound even a recording still being written while it is copied.
        written = 0
        while chunk := raw.read(1024 * 1024):
            written += len(chunk)
            if written > MAX_INPUT:
                raise ValueError("Recording grew beyond the limit")
            copy.write(chunk)
    with source.open("rb") as raw, temporary.open("rb") as copy:
        # Bound both file reads even if recording continued during hashing.
        expected = hashlib.sha256()
        remaining = before.st_size
        while remaining and (chunk := raw.read(min(1024 * 1024, remaining))):
            expected.update(chunk)
            remaining -= len(chunk)
        if remaining or raw.read(1) or expected.digest() != hashlib.file_digest(copy, "sha256").digest():
            raise ValueError("Recording changed while it was copied")
    after = source.stat()
    if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
        raise ValueError("Recording changed while it was copied")


def process_once(store, inbox=INBOX, output=OUTPUT, encoder=render_preview):
    entry = store.get()
    if not entry:
        return None
    row, version = entry
    if row.get("state") != "queued":
        return None
    job, name = row.get("id", ""), row.get("filename", "")
    if not JOB_ID.fullmatch(job) or not FILENAME.fullmatch(name):
        raise ValueError("Invalid Spark request")
    version = store.update(version, "claimedAt", state="running")
    if not version:
        return None
    try:
        output.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".render-", dir=output) as folder:
            local = Path(folder) / "source.mp4"
            _copy_input(inbox / name, local)
            draft = Path(folder) / "preview.mp4"
            encoder(local, draft)
            if not draft.is_file() or not draft.stat().st_size:
                raise ValueError("Empty output")
            os.replace(draft, output / f"{job}.mp4")
    except FileNotFoundError:
        state = {"state": "failed", "error": "missing" if not (inbox / name).exists() else "render"}
    except ValueError:
        state = {"state": "failed", "error": "invalid"}
    except (OSError, subprocess.SubprocessError):
        state = {"state": "failed", "error": "render"}
    else:
        state = {"state": "ready"}
    return state["state"] if store.update(version, "finishedAt", **state) else None


def main():
    from app.youtube_connection import protect, unprotect  # Reuse Windows DPAPI, not YouTube credentials.
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["pair", "run", "once"])
    parser.add_argument("--project")
    parser.add_argument("--api-key")
    parser.add_argument("--email")
    args = parser.parse_args()
    if os.name != "nt":
        parser.error("Pair and run on Windows under the same Windows account")
    with httpx.Client(timeout=15) as client:
        if args.command == "pair":
            if not args.project or not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", args.project) or not args.api_key or not args.email:
                parser.error("Supply --project, --api-key and --email from your Spark project")
            response = client.post(
                "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword",
                params={"key": args.api_key},
                json={"email": args.email, "password": getpass("Dedicated Firebase worker password: "),
                      "returnSecureToken": True},
            )
            if not response.is_success:
                parser.exit(1, "Worker sign-in failed. Check the dedicated Firebase Auth account.\n")
            data = response.json()
            SparkStore(client, args.project, data["idToken"]).get()
            CONFIG.parent.mkdir(parents=True, exist_ok=True)
            staged = CONFIG.with_suffix(".tmp")
            staged.write_text(json.dumps({"project": args.project, "api_key": args.api_key,
                                          "refresh": protect(data["refreshToken"]).hex()}), encoding="utf-8")
            staged.replace(CONFIG)
            INBOX.mkdir(parents=True, exist_ok=True)
            print(f"Worker paired. Spark inbox: {INBOX}")
            return
        if not CONFIG.is_file() or not all(shutil.which(tool) for tool in ("ffmpeg", "ffprobe")):
            parser.exit(1, "Pair the worker first and put FFmpeg and FFprobe on PATH.\n")
        config = json.loads(CONFIG.read_text(encoding="utf-8"))
        refresh = unprotect(bytes.fromhex(config["refresh"]))
        token = None
        expires = 0
        delay = 60
        while True:
            try:
                if not token or time.monotonic() >= expires:
                    response = client.post("https://securetoken.googleapis.com/v1/token",
                                           params={"key": config["api_key"]},
                                           data={"grant_type": "refresh_token", "refresh_token": refresh})
                    response.raise_for_status()
                    payload = response.json()
                    token, refresh = payload["id_token"], payload["refresh_token"]
                    expires = time.monotonic() + max(0, int(payload["expires_in"]) - 120)
                result = process_once(SparkStore(client, config["project"], token))
                if result:
                    print(f"Spark render: {result}. Local output folder: {OUTPUT}", flush=True)
                delay = 60
            except (httpx.HTTPError, ValueError, OSError, KeyError):
                print("Spark worker unavailable. Check connection and pairing.", flush=True)
                token = None
                if args.command == "once":
                    parser.exit(1)
                delay = min(delay * 2, 900)
            if args.command == "once":
                return
            time.sleep(delay)


if __name__ == "__main__":
    main()
