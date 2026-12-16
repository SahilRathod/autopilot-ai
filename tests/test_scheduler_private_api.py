"""Offline route contract: every transfer stays queued in a temporary DB."""
from datetime import datetime, timedelta, timezone
import shutil
import subprocess
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from threading import Event

import httpx
from fastapi.testclient import TestClient
from app import video_assembly
import test_scheduler_private_queue as fixture

_validate_output=video_assembly.validate_output


class PrivateAPIContractTests(unittest.TestCase):
    setUp=fixture.PrivateQueueTests.setUp
    export=fixture.PrivateQueueTests.export
    submit=fixture.PrivateQueueTests.submit
    assert_no_upload=fixture.PrivateQueueTests.assert_no_upload

    def test_api_disabled_by_default_in_angular_preview(self):
        with patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":""}):
            client=self.client()
            self.assertEqual(client.get(self.url()).status_code,404)
            self.assertEqual(client.post(self.url("queue"),json=self.approval()).status_code,404)
        self.assert_no_upload()

    def client(self):
        from apps.api.angular_preview import app
        return TestClient(app,base_url="http://127.0.0.1",client=("127.0.0.1",12000))

    def url(self,action=None, channel=None):
        root=f"/api/v1/workspaces/{self.w}/channels/{channel or self.c}/scheduler/private/{self.plan}"
        return root+("/"+action if action else "")

    def approval(self):
        return {"review":self.dto,"expected_remote_channel_id":self.remote,"private_upload_approved":True}

    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":"1"})
    def test_contract_scoped_review_queue_cancel_and_async_status(self):
        c=self.client()
        self.assertEqual(c.get(self.url()).json()["state"],"not_queued")
        self.assertEqual(c.post(self.url("review"),json={"made_for_kids":"false","category_id":"20"}).status_code,422)
        review=c.post(self.url("review"),json={"made_for_kids":False,"category_id":"20"})
        self.assertEqual(review.status_code,200)
        self.assertEqual(review.json(),self.dto)
        self.assert_no_upload()
        self.assertEqual(c.post(self.url("queue"),json=self.approval()|{"private_upload_approved":"true"}).status_code,422)
        self.assertEqual(c.post(self.url("queue"),json=self.approval()|{"expected_remote_channel_id":"wrong"}).status_code,409)
        self.assertEqual(c.post(self.url("queue"),json=self.approval(),headers={"Origin":"https://different.invalid"}).status_code,403)
        result=c.post(self.url("queue"),json=self.approval())
        self.assertEqual(result.status_code,202)
        self.assertEqual(result.json()["state"],"pending")
        self.assertIsNone(result.json()["publish_at_utc"])
        self.assertIn("transfer_at_utc",result.json())
        self.assertNotIn("grant_generation",result.json())
        self.assertEqual(c.get(self.url(channel=999)).status_code,404)
        self.assertEqual(c.get(self.url()).json(),result.json())
        self.assertEqual(c.post(self.url("queue"),json=self.approval()).status_code,409)
        local_cancel=self.url().replace("/private/","/plans/")+"/cancel"
        conflict=c.post(local_cancel,json={})
        self.assertEqual(conflict.status_code,409)
        self.assertEqual(c.get(self.url()).json()["state"],"pending")
        self.assertEqual(c.post(self.url("cancel"),json={}).json()["state"],"cancelled")
        self.assertEqual(c.post(self.url("cancel"),json={}).status_code,409)
        self.network.assert_not_called()

    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":"1"})
    def test_review_required_state_has_no_retry_and_does_not_expose_provider_details(self):
        from app import platform_core as core
        self.submit()
        with core.connect() as db:
            db.execute("UPDATE youtube_uploads SET state='review_required',error='sensitive fixture'")
        c=self.client()
        result=c.get(self.url()).json()
        self.assertEqual(result["state"],"review_required")
        self.assertNotIn("sensitive fixture",str(result))
        self.assertEqual(c.post(self.url("cancel"),json={}).status_code,409)
        self.assertEqual(c.post(self.url("retry"),json={}).status_code,404)
        self.network.assert_not_called()

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "Requires FFmpeg and FFprobe")
    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":"1",
                             "AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_WORKER":""})
    def test_approved_queue_pauses_by_default_then_transfers_exact_bytes_once(self):
        from app import scheduler_drafts as drafts, youtube_upload as upload
        folder=self.path.parent
        self.path=folder/"synthetic-short.mp4"
        subprocess.run([
            "ffmpeg","-nostdin","-v","error","-f","lavfi","-i","color=c=purple:s=720x1280:r=30",
            "-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t","1","-c:v","libx264",
            "-threads","2","-pix_fmt","yuv420p","-c:a","aac",str(self.path),
        ],check=True,capture_output=True,timeout=30)
        self.job=self.export()
        self.plan=drafts.create(self.w,self.c,self.job,self.due,"Fixture Short","",True,"silent")["id"]
        c=self.client()
        with patch.object(video_assembly,"validate_output",wraps=_validate_output) as validate:
            review=c.post(self.url("review"),json={"made_for_kids":False,"category_id":"20"})
            self.assertEqual(review.status_code,200,review.text)
            self.dto=review.json()
            self.assertEqual(c.post(self.url("queue"),json=self.approval()).status_code,202)
            self.assertEqual(validate.call_count,2)
        after_due=datetime.now(timezone.utc)+timedelta(hours=2)
        with patch.object(upload,"_now",return_value=after_due), patch.object(upload.yt,"config") as config:
            self.assertIsNone(upload.run_once())
            config.assert_not_called()
        self.assertEqual(c.get(self.url()).json()["state"],"pending")
        self.network.assert_not_called()

        session="https://www.googleapis.com/upload/youtube/v3/videos?upload_id=fixture-only"
        self.network.side_effect=[
            httpx.Response(200,headers={"Location":session}),
            httpx.Response(200,json={"id":"simulated-private","snippet":{"channelId":self.remote},
                         "status":{"privacyStatus":"private"}}),
        ]
        payload=self.path.read_bytes()
        with patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_WORKER":"1"}), \
             patch.object(upload,"_now",return_value=after_due), \
             patch.object(upload.yt,"config",return_value={"client_id":"fixture"}), \
             patch.object(upload.yt,"refresh_access",return_value="fixture"), \
             patch.object(upload.yt,"unprotect",return_value="fixture"), \
             patch.object(upload.yt,"protect",return_value=b"fixture"), \
             patch.object(upload.yt,"read_channel",return_value={"id":self.remote}):
            result=upload.run_once()
            self.assertEqual(result["state"],"uploaded",result)
            self.assertIsNone(upload.run_once())
        self.assertEqual(self.network.call_count,2)
        create,send=self.network.call_args_list
        self.assertEqual(create.args[:2],("POST",upload.UPLOAD_URL))
        self.assertEqual(create.kwargs["params"]["notifySubscribers"],"false")
        self.assertEqual(create.kwargs["json"]["status"],
                         {"privacyStatus":"private","selfDeclaredMadeForKids":False})
        self.assertEqual(send.args[:2],("PUT",session))
        self.assertEqual(send.kwargs["content"],payload)
        self.assertEqual(send.kwargs["headers"]["Content-Range"],f"bytes 0-{len(payload)-1}/{len(payload)}")
        receipt=c.get(self.url()).json()
        self.assertEqual(receipt["youtube_video_id"],"simulated-private")
        self.assertEqual(receipt["state"],"uploaded")
        self.assertIsNone(receipt["publish_at_utc"])
        self.assertEqual(c.post(self.url("queue"),json=self.approval()).status_code,409)

    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":"1"})
    def test_interrupted_known_session_recommends_studio_verification(self):
        from app import platform_core as core
        self.submit()
        with core.connect() as db:
            db.execute("UPDATE youtube_uploads SET state='interrupted',encrypted_session=X'00'")
        result=self.client().get(self.url()).json()
        self.assertEqual(result["state"],"interrupted")
        self.assertTrue(result["verify_in_youtube_studio"])
        self.network.assert_not_called()

    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":"1",
                             "AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_WORKER":"1"})
    def test_only_pending_transfer_can_be_cancelled_before_worker_claim(self):
        from app import youtube_upload as upload
        c=self.client()
        self.assertEqual(c.post(self.url("queue"),json=self.approval()).status_code,202)
        active, release=Event(), Event()

        def first_step(_row):
            active.set()
            self.assertTrue(release.wait(5))
            raise RuntimeError("Simulated stop before provider")

        due=datetime.now(timezone.utc)+timedelta(hours=2)
        with patch.object(upload,"_now",return_value=due), patch.object(upload,"_execute",side_effect=first_step):
            with ThreadPoolExecutor(max_workers=1) as worker:
                task=worker.submit(upload.run_once)
                try:
                    self.assertTrue(active.wait(5))
                    self.assertEqual(c.get(self.url()).json()["state"],"uploading")
                    self.assertEqual(c.post(self.url("cancel"),json={}).status_code,409)
                finally:
                    release.set()
                self.assertEqual(task.result(timeout=5)["state"],"failed")
        self.network.assert_not_called()


    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_API":"1"})
    def test_list_reports_authorization_and_scoped_plan_state(self):
        from app import platform_core as core
        c=self.client()
        url=self.url().rsplit("/",1)[0]
        result=c.get(url)
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(result.json(),{"upload_authorized":True,"plans":[c.get(self.url()).json()]})
        self.submit()
        self.assertEqual(c.get(url).json()["plans"][0]["state"],"pending")
        with core.connect() as db:
            db.execute("UPDATE youtube_links SET upload_authorized=0")
        self.assertFalse(c.get(url).json()["upload_authorized"])
        self.assertEqual(c.get(url.replace(f"/channels/{self.c}/","/channels/999/")).status_code,404)
        self.network.assert_not_called()
