"""Offline confirmation contract; no real accounts or transfer execution."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest
from unittest.mock import patch
from app import scheduler_private_review as review


class PrivateReviewTests(unittest.TestCase):
    def test_exact_export_identity_audience_and_metadata(self):
        due=(datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        plan=dict(job_id=4,scheduled_at=due,title="A clip",description="Notes", audio_basis="silent",
                  audio_rights_confirmed=0,generation="fixture-generation",remote_channel_id="UC_fixture",profile_json='{"id":"UC_fixture","title":"Test"}',
                  export_sha256="a"*64,export_bytes=12,export_filename="fixture.mp4")
        path=Path("/fixture.mp4")
        revision=dict(output_path=str(path),format="short",quality="fast",caption_mode="none",total_seconds=1)
        with patch.object(review.grants,"initialize"), \
             patch.object(review,"_select",return_value=plan) as selected, \
             patch.object(review.uploads,"_export",return_value=(path,revision)), \
             patch.object(review.uploads,"_fingerprint",return_value=("a"*64,12,2)) as fingerprint, \
             patch.object(review.assembly,"validate_output"), \
             patch.object(review.uploads,"enqueue") as send:
            args=dict(made_for_kids=False,category_id="20")
            with self.assertRaisesRegex(ValueError,"Explicitly"):
                review.prepare(1,2,3,**(args|dict(made_for_kids=None)))
            draft=review.prepare(1,2,3,**args)
            self.assertEqual(draft["visibility"],"private")
            self.assertFalse(draft["execution_enabled"])
            self.assertNotIn("generation",draft)
            approved=dict(expected_remote_channel_id="UC_fixture",private_upload_approved=True)
            self.assertEqual(review.recheck(1,2,3,review=draft,**approved),draft)
            with self.assertRaisesRegex(ValueError,"exact remote"):
                review.recheck(1,2,3,review=draft,**(approved|dict(expected_remote_channel_id="OTHER")))
            with self.assertRaisesRegex(ValueError,"no longer matches"):
                review.recheck(1,2,3,review=draft|dict(made_for_kids=True),**approved)
            with self.assertRaisesRegex(ValueError,"reviewed bytes"):
                fingerprint.return_value=("b"*64,12,2)
                review.recheck(1,2,3,review=draft,**approved)
            fingerprint.return_value=("a"*64,12,2)
            selected.side_effect=[plan,ValueError("An upload attempt already exists")]
            with self.assertRaisesRegex(ValueError,"upload attempt"):
                review.prepare(1,2,3,**args)
            selected.side_effect=None
            selected.return_value=plan|dict(scheduled_at="2000-01-01T00:00:00Z")
            with self.assertRaisesRegex(ValueError,"future"):
                review.prepare(1,2,3,**args)
            send.assert_not_called()
