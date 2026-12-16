"""Exercise the opt-in Angular loopback HTTP entry point with a synthetic clip."""
import shutil
import sqlite3
from threading import Event
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import editor, platform_core as core, render_queue
from apps.api import angular_timeline
from apps.api.angular_preview import app


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
class TimelineAPI(unittest.TestCase):
    def test_poller_survives_sqlite_contention(self):
        reached = Event()
        busy = sqlite3.OperationalError("database is locked")
        busy.sqlite_errorcode = sqlite3.SQLITE_BUSY

        def resume_once():
            if not reached.is_set():
                reached.set()
                raise busy

        with tempfile.TemporaryDirectory() as tmp, patch.object(core, "DB", Path(tmp) / "test.sqlite"):
            with patch.object(angular_timeline, "resume_one", side_effect=resume_once), \
                    self.assertLogs("apps.api.angular_preview", level="WARNING"), \
                    TestClient(app, base_url="http://localhost:8000") as client:
                self.assertTrue(reached.wait(2), "Poller did not start")
                self.assertEqual(client.get("/api/v1/workspaces").status_code, 200)

    def test_manual_trim_round_trip_and_scope(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            raw = folder / "raw"
            raw.mkdir()
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=32x32:d=1",
                "-f", "lavfi", "-i", "color=lime:s=32x32:d=1", "-f", "lavfi", "-i", "color=blue:s=32x32:d=1",
                "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]",
                "-c:v", "libx264", str(raw / "fixture.mp4")], check=True)
            with patch.object(core, "DB", folder / "platform.sqlite3"), patch.object(editor, "RAW", raw), \
                    patch.object(editor, "OUT", folder / "exports"), TestClient(app, base_url="http://localhost:8000") as client:
                w = core.new_workspace("Test")
                c = core.new_channel(w, "First", "gaming")
                other = core.new_channel(w, "Second", "gaming")
                base = f"/api/v1/workspaces/{w}/channels/{c}/media"
                blocked = client.post(base + "/import", json={"filename":"fixture.mp4"}, headers={"Origin":"https://example.com"})
                self.assertEqual(blocked.status_code, 403)
                response = client.post(base + "/import", json={"filename":"fixture.mp4"})
                self.assertEqual(response.status_code, 201, response.text)
                asset = response.json()["id"]
                preview = client.get(f"{base}/assets/{asset}/preview", headers={"Range":"bytes=0-15"})
                self.assertEqual(preview.status_code, 206)
                self.assertEqual(preview.headers["Cross-Origin-Resource-Policy"], "same-origin")
                trims = f"{base}/assets/{asset}/manual-trims"
                response = client.post(trims, json={"start_seconds":1.2,"end_seconds":1.8,"footage_confirmed":False})
                self.assertGreaterEqual(response.status_code, 400)
                response = client.post(trims, json={"start_seconds":1.2,"end_seconds":1.8,"footage_confirmed":True})
                self.assertEqual(response.status_code, 201, response.text)
                trim = response.json()["id"]
                exact = client.post(trims, json={"start_seconds":.2,"end_seconds":.3,"footage_confirmed":True})
                self.assertEqual(exact.status_code, 201, exact.text)
                too_short = client.post(trims, json={"start_seconds":.2,"end_seconds":.2999,"footage_confirmed":True})
                self.assertEqual(too_short.status_code, 422, too_short.text)
                self.assertEqual(client.get(trims).json()[0]["id"], trim)
                self.assertEqual(client.get(trims.replace(f"/channels/{c}/", f"/channels/{other}/")).status_code, 404)
                url = f"{trims}/{trim}/export"
                response = client.post(url, json={"format":"long"})
                self.assertEqual(response.status_code, 202, response.text)
                job = response.json()["job_id"]
                self.assertEqual(client.post(url, json={"format":"long"}).json()["job_id"], job)
                self.assertEqual(response.json()["state"], "pending")
                self.assertEqual(client.get(base + "/render-tasks").json()[0]["state"], "ready")
                clip = client.get(f"{base}/exports/{job}/preview")
                self.assertEqual(clip.status_code, 200)
                self.assertGreater(len(clip.content), 500)

                self.assertEqual(clip.headers["Cross-Origin-Resource-Policy"], "same-origin")

                # Queue contention leaves a durable pending Studio job. Recovery must not
                # claim or transition legacy jobs, even if they were queued earlier.
                legacy = core.add_job(w, c, "Legacy", "long")
                with render_queue.worker_lock(), core.connect() as db:
                    db.execute("""INSERT INTO render_tasks(job_id,workspace_id,channel_id,state,request_json)
                                  VALUES(?,?,?,'running','{}')""", (legacy, w, c))
                    db.commit()
                    pending = client.post(url, json={"format":"short"}).json()["job_id"]
                    self.assertEqual(client.get(base + "/render-tasks").json()[0]["state"], "pending")
                with patch.object(render_queue.assembly, "export_job", side_effect=ValueError("Synthetic failure")):
                    angular_timeline.resume_one()
                self.assertEqual(client.get(base + "/render-tasks").json()[0]["state"], "failed")
                retry = f"{base}/render-tasks/{pending}/retry"
                self.assertEqual(client.post(retry.replace(f"/channels/{c}/", f"/channels/{other}/"), json={}).status_code, 404)
                self.assertEqual(client.post(f"{base}/render-tasks/{legacy}/retry", json={}).status_code, 404)
                self.assertEqual(client.post(retry, json={}).status_code, 202)
                self.assertEqual(client.get(base + "/render-tasks").json()[0]["state"], "ready")
                with core.connect() as db:
                    self.assertEqual(db.execute("SELECT state FROM render_tasks WHERE job_id=?", (legacy,)).fetchone()["state"], "running")
                    db.execute("UPDATE render_tasks SET state='running' WHERE job_id=?", (pending,))
                angular_timeline.resume_one()
                self.assertEqual(client.get(base + "/render-tasks").json()[0]["state"], "ready")
