"""Atomic SQLite private claims; no credentials or provider calls."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timedelta,timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import sqlite3
import unittest
from unittest.mock import patch

from app import editor, platform_core as core, scheduler_drafts as drafts
from app import scheduler_private_queue as queue, scheduler_private_review as review
from app import youtube_upload as uploads


class PrivateQueueTests(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        folder=Path(tmp.name)
        for target,name,value in ((core,"DB",folder/"test.db"),(editor,"OUT",folder)):
            context=patch.object(target,name,value)
            context.start()
            self.addCleanup(context.stop)
        self.path=folder/"fixture.mp4"
        self.path.write_bytes(b"reviewed video fixture")
        self.due=(datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        core.initialize()
        drafts.initialize()
        uploads.initialize()
        self.w=core.new_workspace("Synthetic")
        self.c=core.new_channel(self.w,"Fixture","gaming")
        self.remote="fixture-account"
        with core.connect() as db:
            db.execute("""INSERT INTO youtube_links (local_channel_id,workspace_id,remote_channel_id,profile_json,
                encrypted_refresh,client_id,upload_authorized) VALUES (?,?,?,?,X'00','fixture',1)""",
                (self.c,self.w,self.remote,json.dumps(dict(id=self.remote,title="Local fixture"))))
        self.job=self.export()
        self.plan=drafts.create(self.w,self.c,self.job,self.due,"A clip","Notes",True,"owned",True)["id"]
        mocked=patch.object(review.assembly,"validate_output")
        mocked.start()
        self.addCleanup(mocked.stop)
        network=patch.object(uploads,"_http",side_effect=AssertionError("Provider calls prohibited"))
        self.network=network.start()
        self.addCleanup(network.stop)
        self.dto=review.prepare(self.w,self.c,self.plan,made_for_kids=False,category_id="20")

    def export(self):
        job=core.add_job(self.w,self.c,"Local clip","short")
        core.transition(self.w,job,"ready_for_review")
        core.transition(self.w,job,"approved")
        with core.connect() as db:
            db.execute("""INSERT INTO assembly_exports (job_id,workspace_id,channel_id,state,candidate_ids_json,
                caption_lines_json,caption_mode,audio_mode,quality,output_path,total_seconds)
                VALUES (?,?,?,'ready','[]','[]','none','mute','fast',?,1)""",(job,self.w,self.c,str(self.path)))
        return job

    def submit(self):
        return queue.submit(self.w,self.c,self.plan,review_dto=self.dto,
                            expected_remote_channel_id=self.remote,private_upload_approved=True)

    def test_concurrent_submit_records_exactly_one_claim_and_legacy_duplicate_rejected(self):
        def attempt():
            try:
                return self.submit()["state"]
            except ValueError:
                return "conflict"
        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(list(pool.map(lambda _:attempt(),range(2))),["pending","conflict"])
        with core.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM scheduler_private_claims").fetchone()[0],1)
            row=db.execute("SELECT * FROM youtube_uploads").fetchone()
            self.assertEqual(row["remote_channel_id"],self.remote)
            self.assertEqual(row["file_sha256"],self.dto["export_sha256"])
            self.assertEqual(row["made_for_kids"],0)
            self.assertIsNone(row["video_id"])
        with self.assertRaisesRegex(sqlite3.IntegrityError,"already claimed"):
            drafts.cancel(self.w,self.c,self.plan)
        with self.assertRaisesRegex(ValueError,"exact bytes"):
            uploads.enqueue(self.w,self.c,self.export(),"Duplicate","","20",False,True)
        self.network.assert_not_called()

    def test_cancellation_after_review_blocks_claim(self):
        def cancel_after_review(*args,**kwargs):
            drafts.cancel(self.w,self.c,self.plan)
            return self.dto
        with patch.object(review,"recheck",side_effect=cancel_after_review):
            with self.assertRaisesRegex(ValueError,"cancelled"):
                self.submit()
        self.assert_no_upload()

    def test_byte_mutation_after_review_blocks_claim(self):
        def mutate_after_review(*args,**kwargs):
            self.path.write_bytes(b"different fixture now")
            return self.dto
        with patch.object(review,"recheck",side_effect=mutate_after_review):
            with self.assertRaisesRegex(ValueError,"bytes changed"):
                self.submit()
        self.assert_no_upload()

    def test_relink_after_review_blocks_claim(self):
        def relink_after_review(*args,**kwargs):
            with core.connect() as db:
                db.execute("UPDATE youtube_links SET remote_channel_id='replacement' WHERE local_channel_id=?",(self.c,))
            return self.dto
        with patch.object(review,"recheck",side_effect=relink_after_review):
            with self.assertRaisesRegex(ValueError,"authorization changed"):
                self.submit()
        self.assert_no_upload()

    def relink_same_channel(self):
        with core.connect() as db:
            db.execute("DELETE FROM youtube_links WHERE local_channel_id=?", (self.c,))
            db.execute("""INSERT INTO youtube_links (local_channel_id,workspace_id,remote_channel_id,
                profile_json,encrypted_refresh,client_id,upload_authorized) VALUES (?,?,?,?,X'00','fixture',1)""",
                (self.c,self.w,self.remote,json.dumps(dict(id=self.remote,title="Local fixture"))))

    def test_same_remote_relink_invalidates_review_before_claim(self):
        self.relink_same_channel()
        with self.assertRaisesRegex(ValueError,"review no longer matches"):
            self.submit()
        self.assert_no_upload()

    def test_same_remote_relink_blocks_claim_in_transaction(self):
        original=review.recheck
        def relink_after_validation(*args,**kwargs):
            checked=original(*args,**kwargs)
            self.relink_same_channel()
            return checked
        with patch.object(review,"recheck",side_effect=relink_after_validation):
            with self.assertRaisesRegex(ValueError,"authorization changed"):
                self.submit()
        self.assert_no_upload()

    def test_profile_sync_does_not_invalidate_but_regrant_blocks_claimed_worker_and_retry(self):
        with core.connect() as db:
            db.execute("UPDATE youtube_links SET profile_json=profile_json WHERE local_channel_id=?",(self.c,))
        self.submit()
        with core.connect() as db:
            row=db.execute("SELECT * FROM youtube_uploads").fetchone()
        self.assertEqual(uploads._linked(row)["remote_channel_id"],self.remote)
        with core.connect() as db:
            db.execute("UPDATE youtube_links SET upload_authorized=upload_authorized WHERE local_channel_id=?",(self.c,))
            db.execute("UPDATE youtube_uploads SET state='interrupted'")
        with self.assertRaisesRegex(ValueError,"authorization changed"):
            uploads._linked(row)
        with self.assertRaisesRegex(ValueError,"authorization changed"):
            uploads.retry(self.w,self.c,self.job)
        self.network.assert_not_called()

    @patch.dict("os.environ",{"AUTOPILOT_EXPERIMENTAL_SCHEDULER_PRIVATE_WORKER":"1"})
    def test_due_worker_rejects_same_remote_relink_before_oauth_or_transfer(self):
        self.submit()
        self.relink_same_channel()
        with core.connect() as db:
            db.execute("UPDATE youtube_uploads SET upload_at='2000-01-01T00:00:00.000000+00:00'")
        with patch.object(uploads.yt,"config") as config, patch.object(uploads,"worker_lock") as lock:
            lock.return_value.__enter__.return_value=None
            result=uploads.run_once()
        self.assertEqual(result["state"],"failed")
        self.assertIn("authorization changed",result["error"])
        config.assert_not_called()
        self.network.assert_not_called()

    def assert_no_upload(self):
        with core.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM youtube_uploads").fetchone()[0],0)
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='scheduler_private_claims'").fetchone():
                self.assertEqual(db.execute("SELECT count(*) FROM scheduler_private_claims").fetchone()[0],0)
        self.network.assert_not_called()
