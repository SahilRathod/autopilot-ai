"""Offline Studio scripts through the same loopback app the Angular UI uses."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app import ai_director, platform_core as core
from apps.api.angular_preview import app


class StudioScriptAPI(unittest.TestCase):
    def test_template_edit_and_approve_without_external_side_effects(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(core, "DB", Path(tmp) / "studio.sqlite3"),                 patch.object(ai_director, "cloud", side_effect=AssertionError("External generation not allowed")),                 TestClient(app, base_url="http://localhost:8000") as client:
            w = core.new_workspace("My gaming studio")
            c = core.new_channel(w, "Nightmare", "Gaming", "Hinglish")
            other = core.new_channel(w, "Another profile", "Review")
            base = f"/api/v1/workspaces/{w}/channels/{c}/studio/scripts/drafts"
            other_base = f"/api/v1/workspaces/{w}/channels/{other}/studio/scripts/drafts"
            data = {"request_id": str(uuid4()), "topic": "Clean racing lines in Forza", "format": "short"}
            self.assertEqual(client.post(base, json=data | {"provider":"gemini"}).status_code, 422)
            self.assertEqual(client.post(base, json=data | {"topic":"  "}).status_code, 422)
            draft = client.post(base, json=data)
            self.assertEqual(draft.status_code, 201, draft.text)
            result = draft.json()
            self.assertEqual(result["source"], "offline_template")
            self.assertEqual(result["state"], "draft")
            self.assertEqual(result["revision"], 1)
            self.assertIn("Hinglish", result["script"])
            self.assertIn("REQUIRED", result["script"])
            self.assertEqual(client.post(base, json=data).json()["id"], result["id"])
            self.assertEqual(client.post(base, json=data | {"topic":"Unrelated video"}).status_code, 409)
            unused = client.post(base, json=data | {"request_id": str(uuid4()), "format":"long"})
            unused.raise_for_status()
            unfinished = f"{base}/{unused.json()['id']}/approve"
            self.assertEqual(client.post(unfinished, json={"expected_revision":1,"approved":True}).status_code, 409)
            self.assertEqual(len(client.get(base).json()), 2)
            self.assertEqual(client.get(other_base).json(), [])
            item = f"{base}/{result['id']}"
            foreign = f"{other_base}/{result['id']}"
            self.assertEqual(client.get(foreign).status_code, 404)
            edited = {
                "expected_revision": 1, "title": "One cleaner corner", "hook": "Why are you braking here?",
                "outline": ["Show own footage", "Point out the early brake marker"],
                "script": "Here is my test run. Brake just before the marker, then turn in.",
            }
            self.assertEqual(client.post(foreign + "/save", json=edited).status_code, 404)
            denied = client.post(item + "/save", json=edited, headers={"Origin":"https://example.com"})
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(client.post(item + "/save", json=edited | {"outline":[" "]}).status_code, 422)
            self.assertEqual(client.post(item + "/save", json=edited | {"expected_revision":"1"}).status_code, 422)
            saved = client.post(item + "/save", json=edited)
            self.assertEqual(saved.status_code, 200, saved.text)
            self.assertEqual(saved.json()["revision"], 2)
            self.assertEqual(saved.json()["outline"], edited["outline"])
            self.assertEqual(client.post(item + "/save", json=edited).json()["revision"], 2)
            stale = client.post(item + "/save", json=edited | {"hook": "Stale tab overwrite"})
            self.assertEqual(stale.status_code, 409)
            self.assertEqual(client.get(item).json()["hook"], edited["hook"])
            self.assertEqual(client.post(item + "/approve", json={"expected_revision":2,"approved":False}).status_code, 422)
            self.assertEqual(client.post(item + "/approve", json={"expected_revision":2,"approved":"true"}).status_code, 422)
            self.assertEqual(client.post(item + "/approve", json={"expected_revision":1,"approved":True}).status_code, 409)
            self.assertEqual(client.post(foreign + "/approve", json={"expected_revision":2,"approved":True}).status_code, 404)
            approved = client.post(item + "/approve", json={"expected_revision":2,"approved":True})
            self.assertEqual(approved.status_code, 200, approved.text)
            self.assertEqual(approved.json()["state"], "ready_for_studio")
            self.assertEqual(approved.json()["revision"], 3)
            self.assertEqual(approved.json()["source"], "offline_template")
            self.assertEqual(approved.json()["script"], edited["script"])
            self.assertEqual(client.post(item + "/approve", json={"expected_revision":2,"approved":True}).json(), approved.json())
            self.assertEqual(client.post(item + "/save", json=edited | {"expected_revision":3}).status_code, 409)
            self.assertEqual(client.get(base + "?state=ready_for_studio").json(), [approved.json()])
            self.assertEqual(core.jobs(w, c), [])
            with core.connect() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM audit_log WHERE action='studio_script_approved'").fetchone()[0], 1)
