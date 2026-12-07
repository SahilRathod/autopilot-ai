"""Recurring jobs share the same review gate as manually planned jobs."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from app import editor, media_intelligence as media, platform_core as core
from app import production_operator as op, recurring_production as recurring


class RecurringTests(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        raw=root/"raw"
        raw.mkdir()
        self.enterContext(patch.object(core,"DB",root/"platform.sqlite"))
        self.enterContext(patch.object(editor,"RAW",raw))
        self.now=self.enterContext(patch.object(op,"_now",return_value=datetime(2027,1,1,tzinfo=timezone.utc)))
        core.initialize()
        op.initialize()
        self.w=core.new_workspace("Local")
        self.c=core.new_channel(self.w,"Gaming","Gaming")
        self.other=core.new_channel(self.w,"Other","Gaming")
        self.asset=self.record(raw,"one.mp4",b"first")
        self.copy=self.record(raw,"copy.mp4",b"first")
        self.second=self.record(raw,"next.mp4",b"next")

    def record(self,raw,name,content):
        (raw/name).write_bytes(content)
        meta=dict(duration_seconds=35.,width=640,height=360,fps=30.,video_codec="h264",audio_codec=None)
        with patch.object(media,"probe_metadata",return_value=meta):
            return media.import_media(self.w,self.c,name)["id"]

    def save(self,search=False,rights=True):
        return recurring.save(self.w,self.c,"BGMI highlights","short",3,search,
                              [self.asset,self.copy,self.second],rights)

    def test_due_once_then_new_footage_only_and_stays_in_review(self):
        recurring.save(self.w,self.c,"BGMI highlights","both",3,False,[self.asset,self.copy,self.second],True)
        first=recurring.run_once()
        self.assertIsInstance(first,int)
        self.assertIsNone(recurring.run_once())
        with patch.object(op,"_suggest",return_value=[1]):
            task=op.run_once()
        self.assertEqual((task["id"],task["asset_id"],task["state"]),(first,self.asset,"review"))
        self.assertEqual(core.jobs(self.w)[0]["state"],"ready_for_review")
        self.now.return_value+=timedelta(days=12)
        second=recurring.run_once()
        self.assertIsNotNone(second)
        self.assertIsNone(recurring.run_once())
        tasks=op.tasks(self.w,self.c)
        self.assertEqual({task["asset_id"]:task["format"] for task in tasks},
                         {self.asset:"short",self.second:"long"})
        self.now.return_value+=timedelta(days=3)
        self.assertIsNone(recurring.run_once())
        self.assertEqual(recurring.status(self.w,self.c)["state"],"needs_footage")

    def test_combined_approval_and_render_is_scoped_and_nonrepeatable(self):
        self.save()
        with patch.object(media,"detect_changes",return_value=[3,20]):
            task_id=recurring.run_once()
            task=op.run_once()
        with self.assertRaises(ValueError):
            op.queue_recommended(self.w,self.other,task_id,True)
        with self.assertRaises(ValueError):
            op.queue_recommended(self.w,self.c,task_id)
        self.assertEqual(core.jobs(self.w)[0]["state"],"ready_for_review")
        self.assertEqual(op.queue_recommended(self.w,self.c,task_id,True)["state"],"pending")
        self.assertEqual(core.jobs(self.w)[0]["state"],"approved")
        with self.assertRaises(ValueError):
            op.queue_recommended(self.w,self.c,task_id,True)
        self.assertEqual(len(op.render_queue.list_tasks(self.w,self.c)),1)

    def test_search_failure_does_not_consume_asset_and_reference_only(self):
        self.save(search=True)
        with patch.object(recurring.youtube_insights,"discover",side_effect=RuntimeError("unavailable")):
            self.assertIsNone(recurring.run_once())
        self.assertEqual(recurring.status(self.w,self.c)["state"],"youtube_unavailable")
        self.assertEqual(op.tasks(self.w,self.c),[])
        self.now.return_value+=timedelta(hours=6)
        with patch.object(recurring.youtube_insights,"discover",return_value={
            "results":[dict(id="abcdefghijk",title="Do not use this title")]}):
            self.assertIsNotNone(recurring.run_once())
        task=op.tasks(self.w,self.c)[0]
        self.assertEqual(task["asset_id"],self.asset)
        self.assertEqual(task["reference"]["video_id"],"abcdefghijk")
        self.assertEqual(task["topic"],"BGMI highlights")

    def test_pause_during_lookup_discards_in_flight_result(self):
        self.save(search=True)
        def stop(*_):
            recurring.pause(self.w,self.c)
            return {"results":[]}
        with patch.object(recurring.youtube_insights,"discover",side_effect=stop):
            self.assertIsNone(recurring.run_once())
        self.assertFalse(recurring.status(self.w,self.c)["enabled"])
        self.assertEqual(op.tasks(self.w,self.c),[])

    def test_http_consent_and_channel_boundaries(self):
        from fastapi.testclient import TestClient
        from apps.api.main import app
        base=f"/api/v1/workspaces/{self.w}/channels/"
        path=base+f"{self.c}/operator/recurring"
        payload=dict(topic="BGMI",format="short",every_days=3,searches_youtube=False,asset_ids=[self.asset])
        with TestClient(app,base_url="http://127.0.0.1") as client:
            self.assertIsNone(client.get(path).json())
            self.assertEqual(client.put(path,json=payload|{"rights_confirmed":False}).status_code,409)
            self.assertEqual(client.put(path,json=payload|{"rights_confirmed":True}).status_code,200)
            other=base+f"{self.other}/operator/recurring"
            self.assertEqual(client.put(other,json=payload|{"rights_confirmed":True}).status_code,404)
            self.assertFalse(client.post(path+"/pause").json()["enabled"])
