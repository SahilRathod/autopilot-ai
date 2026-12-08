"""Use demo-autopilot-spark with Firebase Auth and Firestore emulators only."""
import os
from pathlib import Path
import re
import tempfile
import unittest
from uuid import uuid4

import httpx

from spark.worker import SparkStore, process_once

PROJECT = "demo-autopilot-spark"
AUTH = os.environ.get("FIREBASE_AUTH_EMULATOR_HOST", "")
FIRESTORE = os.environ.get("FIRESTORE_EMULATOR_HOST", "")


@unittest.skipUnless(all(re.fullmatch(r"(localhost|127[.]0[.]0[.]1):[0-9]+", v) for v in (AUTH, FIRESTORE)),
                     "requires local Auth and Firestore emulators")
class SparkRulesTests(unittest.TestCase):
    def test_owner_enqueues_and_worker_renders_without_other_access(self):
        with httpx.Client(trust_env=False, timeout=20) as http:
            root = f"http://{FIRESTORE}/v1/projects/{PROJECT}/databases/(default)/documents"
            def signup():
                r = http.post(f"http://{AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
                              json={"email": f"{uuid4().hex}@example.com", "password": uuid4().hex,
                                    "returnSecureToken": True})
                r.raise_for_status()
                return r.json()
            owner, worker, other = signup(), signup(), signup()
            def headers(person):
                return {"Authorization": "Bearer " + person["idToken"]}
            admin = {"Authorization": "Bearer owner"}  # Firestore emulator admin sentinel only.
            http.delete(root + "/spark/current", headers=admin).raise_for_status()
            http.patch(root + "/spark/access", headers=admin, json={"fields": {
                "owner": {"stringValue": owner["localId"]},
                "worker": {"stringValue": worker["localId"]},
            }}).raise_for_status()
            def enqueue(person, filename="play.mp4"):
                return http.post(root + ":commit", headers=headers(person), json={"writes": [{
                    "update": {"name": f"projects/{PROJECT}/databases/(default)/documents/spark/current",
                               "fields": {k: {"stringValue": v} for k, v in {
                                   "id": uuid4().hex, "state": "queued", "filename": filename,
                               }.items()}},
                    "updateTransforms": [{"fieldPath": "queuedAt", "setToServerValue": "REQUEST_TIME"}],
                }]})
            self.assertEqual(enqueue(worker).status_code, 403)
            self.assertEqual(enqueue(owner, "../play.mp4").status_code, 403)
            enqueue(owner).raise_for_status()
            for actor in ({}, headers(other)):
                self.assertEqual(http.get(root + "/spark/current", headers=actor).status_code, 403)
            self.assertEqual(http.get(root + "/spark/access", headers=headers(owner)).status_code, 403)
            self.assertEqual(enqueue(owner).status_code, 403)
            self.assertEqual(http.patch(root + "/spark/current?updateMask.fieldPaths=state",
                                        headers=headers(owner),
                                        json={"fields": {"state": {"stringValue": "ready"}}}).status_code, 403)
            store = SparkStore(http, PROJECT, worker["idToken"])
            store.root = root
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory)
                (path / "play.mp4").write_bytes(b"owned media fixture")
                def encode(source, output):
                    output.write_bytes(source.read_bytes())
                self.assertEqual(process_once(store, path, path / "out", encode), "ready")
                self.assertIsNone(process_once(store, path, path / "out", encode))
                self.assertEqual(len(list((path / "out").glob("*.mp4"))), 1)
            r = http.get(root + "/spark/current", headers=headers(owner))
            r.raise_for_status()
            self.assertEqual(r.json()["fields"]["state"]["stringValue"], "ready")
            enqueue(owner).raise_for_status()


if __name__ == "__main__":
    unittest.main()
