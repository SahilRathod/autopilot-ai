"""Local-only Scheduler contract using fixture exports and a seeded local link."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from app import editor, platform_core as core, scheduler_drafts as drafts
from apps.api.scheduler_routes import router


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg and FFprobe required")
class SchedulerDraftTests(unittest.TestCase):
    def test_scoped_private_plan_round_trip_and_duplicate_prevention(self):
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td)
            with patch.object(core, "DB", folder / "test.db"), patch.object(editor, "OUT", folder):
                core.initialize()
                drafts.initialize()
                w = core.new_workspace("Synthetic")
                c = core.new_channel(w,"Gaming","game")
                other = core.new_channel(w,"Other","game")
                job = core.add_job(w,c,"Video","short")
                core.transition(w,job,"ready_for_review")
                core.transition(w,job,"approved")
                path=folder/"silent.mp4"
                tone=folder/"tone.mp4"
                for file,audio in ((path,"anullsrc=r=48000:cl=mono"),(tone,"sine=frequency=440:sample_rate=48000")):
                    subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","color=green:s=48x48:d=0.5",
                        "-f","lavfi","-i",audio,"-c:v","libx264","-c:a","aac","-shortest",str(file)], check=True)
                self.assertTrue(drafts._probe_silent(path))
                self.assertFalse(drafts._probe_silent(tone))
                with core.connect() as db:
                    db.execute("""INSERT INTO youtube_links (local_channel_id,workspace_id,remote_channel_id,
                        profile_json,encrypted_refresh,client_id) VALUES (?,?,?,'{}',X'00','fixture')""",(c,w,"fixture-remote"))
                    db.execute("""INSERT INTO assembly_exports (job_id,workspace_id,channel_id,state,candidate_ids_json,
                        caption_lines_json,caption_mode,audio_mode,quality,output_path,total_seconds)
                        VALUES (?,?,?,'ready','[]','[]','none','mute','fast',?,0.5)""",(job,w,c,str(path)))
                app=FastAPI()
                app.include_router(router)
                base=f"/api/v1/workspaces/{w}/channels/{c}/scheduler"
                other_base=base.replace(f"/channels/{c}/",f"/channels/{other}/")
                due=(datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
                body=dict(job_id=job,scheduled_at=due,title="Reviewed video",description="Example",
                    video_rights_confirmed=True,audio_basis="silent")
                with TestClient(app) as client:
                    self.assertEqual(client.get(base+"/eligible-exports").json()[0]["job_id"],job)
                    self.assertEqual(client.get(other_base+"/eligible-exports").json(),[])
                    self.assertEqual(client.post(base+"/plans",json=body|dict(scheduled_at=due[:-1]+" ")).status_code,422)
                    self.assertEqual(client.post(base+"/plans",json=body|dict(audio_basis="licensed")).status_code,422)
                    result=client.post(base+"/plans",json=body)
                    self.assertEqual(result.status_code,201,result.text)
                    plan=result.json()
                    self.assertEqual(plan["visibility"],"private")
                    self.assertFalse(plan["execution_enabled"])
                    self.assertEqual(len(plan["export_sha256"]),64)
                    self.assertEqual(client.post(base+"/plans",json=body).json()["id"],plan["id"])
                    self.assertEqual(client.post(base+"/plans",json=body|dict(title="New")).status_code,409)
                    cancel=f"/plans/{plan['id']}/cancel"
                    self.assertEqual(client.post(other_base+cancel,json={}).status_code,404)
                    self.assertEqual(client.post(base+cancel,json={}).json()["state"],"cancelled")
                    self.assertNotEqual(client.post(base+"/plans",json=body).json()["id"],plan["id"])
