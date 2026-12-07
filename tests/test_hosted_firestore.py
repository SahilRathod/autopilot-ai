"""Optional transaction check against a real local Firestore emulator."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import os
import unittest
from uuid import uuid4

from hosted import workflow as flow


@unittest.skipUnless(os.environ.get("FIRESTORE_EMULATOR_HOST"),"Local Firestore emulator not running")
class FirestorePilotTests(unittest.TestCase):
    def test_only_one_claim_and_terminal_drafts_disappear_from_due_query(self):
        from hosted.adapters import FirestoreJobs

        store=FirestoreJobs(os.environ.get("GCLOUD_PROJECT","demo-autopilot-pilot"))
        uid,job="owner-"+uuid4().hex,str(uuid4())
        self.addCleanup(store.docs.document(job).delete)
        now=flow.utcnow()
        flow.intake(store,uid,job,"gameplay.mp4",lambda:now)
        flow.queue_uploaded(store,uid,job,7,lambda:now)
        self.assertIn(job,store.due(now))
        with ThreadPoolExecutor(max_workers=2) as pool:
            claims=list(pool.map(lambda _:flow.claim(store,job,lambda:now),range(2)))
        claimed=[x for x in claims if x]
        self.assertEqual(len(claimed),1)
        self.assertNotIn(job,store.due(now))
        later=now+timedelta(seconds=flow.LEASE_SECONDS+1)
        second=flow.claim(store,job,lambda:later)
        self.assertEqual(second["attempts"],2)
        flow.finish(store,claimed[0],result=("old",1),now=lambda:later)
        self.assertEqual(store.get(job)["lease"],second["lease"])
        flow.finish(store,second,result=("new",2),now=lambda:later)
        self.assertNotIn(job,store.due(later))
        self.assertEqual(store.recent(uid)[0]["output"],"new")
