from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import httpx

from spark.worker import SparkStore, process_once


class Slot:
    def __init__(self, filename="play.mp4", lose_claim=False):
        self.row = {"id": "a" * 32, "filename": filename, "state": "queued"}
        self.version = 1
        self.lose_claim = lose_claim

    def get(self):
        return self.row.copy(), self.version

    def update(self, version, timestamp, **fields):
        if version != self.version or self.lose_claim:
            return None
        self.version += 1
        self.row.update(fields)
        return self.version


class SparkWorkerTests(unittest.TestCase):
    def test_owned_recording_commits_one_local_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "play.mp4"
            source.write_bytes(b"original")
            def encode(recording, target):
                self.assertNotEqual(recording, source)
                self.assertEqual(recording.read_bytes(), b"original")
                target.write_bytes(b"draft")
            store = Slot()
            self.assertEqual(process_once(store, root, root / "out", encode), "ready")
            self.assertIsNone(process_once(store, root, root / "out", encode))
            self.assertEqual(source.read_bytes(), b"original")
            self.assertEqual(list((root / "out").iterdir()), [root / "out" / ("a" * 32 + ".mp4")])

    def test_missing_invalid_or_lost_claim_create_no_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            encoder = lambda *_: self.fail("Must not render")
            pending = Slot(lose_claim=True)
            self.assertIsNone(process_once(pending, root, root / "out", encoder))
            missing = Slot()
            self.assertEqual(process_once(missing, root, root / "out", encoder), "failed")
            self.assertEqual(missing.row["error"], "missing")
            with self.assertRaises(ValueError):
                process_once(Slot("../play.mp4"), root, root / "out", encoder)
            self.assertEqual(list((root / "out").iterdir()), [])

    def test_firestore_exchanges_metadata_only_and_fences_claim(self):
        import json
        requests = []
        def respond(request):
            requests.append(request)
            return httpx.Response(200, json={"writeResults": [{"updateTime": "new"}]})
        with httpx.Client(transport=httpx.MockTransport(respond)) as client:
            store = SparkStore(client, "demo-spark", "fake-id-token")
            self.assertEqual(store.update("old", "claimedAt", state="running"), "new")
        body = json.loads(requests[0].content)["writes"][0]
        self.assertEqual(body["currentDocument"], {"updateTime": "old"})
        self.assertEqual(body["updateTransforms"], [{"fieldPath": "claimedAt", "setToServerValue": "REQUEST_TIME"}])
        self.assertEqual(body["update"]["fields"], {"state": {"stringValue": "running"}})
        self.assertEqual(requests[0].url.host, "firestore.googleapis.com")
        self.assertEqual(requests[0].headers["authorization"], "Bearer fake-id-token")

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs FFmpeg")
    def test_real_ffmpeg_makes_portrait_mp4(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=3",
                            "-c:v", "libx264", str(root / "play.mp4")], check=True, timeout=20)
            result = process_once(Slot(), root, root / "out")
            self.assertEqual(result, "ready")
            output = root / "out" / ("a" * 32 + ".mp4")
            info = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
                                            "-show_entries", "stream=width,height", "-of", "csv=p=0",
                                            str(output)], timeout=10)
            self.assertEqual(info.strip(), b"720,1280")


if __name__ == "__main__":
    unittest.main()
