"""Hosted API and worker contract tests with real FFmpeg and local test doubles."""
from datetime import timedelta
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from threading import Lock
from uuid import uuid4

from fastapi.testclient import TestClient

from hosted import workflow as flow
from hosted.api import create_app


class Jobs:
    def __init__(self):
        self.rows={}
        self.lock=Lock()

    def change(self,job,fn):
        with self.lock:
            new=fn(self.rows.get(job))
            if new is not None:
                self.rows[job]=new
            return new

    def get(self,job):
        return self.rows.get(job)

    def due(self,stamp):
        return [k for k,v in self.rows.items() if v.get("due_at") and v["due_at"]<=stamp]

    def recent(self,owner):
        return [v for v in self.rows.values() if v["owner"]==owner]


class Media:
    def __init__(self):
        self.objects={}

    def upload_form(self,key,max_bytes):
        return {"url":"https://storage.example/test","fields":{"key":key,"max":str(max_bytes)}}

    def put(self,key,data):
        generation=len(self.objects)+1
        self.objects[key]=data,generation
        return generation

    def inspect(self,key):
        if key in self.objects:
            content,generation=self.objects[key]
            return (len(content),"video/mp4",generation)
        return None

    def download(self,key,generation,path):
        data,current=self.objects[key]
        if current!=generation:
            raise RuntimeError("generation changed")
        path.write_bytes(data)

    def save(self,key,target):
        if key in self.objects:
            raise RuntimeError("duplicate output key")
        return self.put(key,target.read_bytes())

    def preview(self,key,generation):
        assert self.objects[key][1]==generation
        return "https://storage.example/view"


class PilotTests(unittest.TestCase):
    def setUp(self):
        self.jobs,self.media=Jobs(),Media()
        self.client=TestClient(create_app(self.jobs,self.media,
                                         {"valid":"owner","other":"uninvited"}.__getitem__,"owner"))
        self.auth={"Authorization":"Bearer valid"}
        self.body={"id":str(uuid4()),"filename":"gameplay.mp4","own_and_can_publish":True}

    def register(self):
        response=self.client.post("/runs",headers=self.auth,json=self.body)
        self.assertEqual(response.status_code,200,response.text)
        return response.json()["upload"]["fields"]["key"]

    def enqueue(self,data=b"test"):
        key=self.register()
        self.media.put(key,data)
        response=self.client.post("/runs/"+self.body["id"]+"/finalize",headers=self.auth)
        self.assertEqual(response.json()["state"],"queued")
        return key

    def test_auth_scope_and_rights_before_signing(self):
        self.assertEqual(self.client.get("/runs").status_code,401)
        self.assertEqual(self.client.get("/runs",headers={"Authorization":"Bearer other"}).status_code,403)
        self.assertEqual(self.client.post("/runs",headers=self.auth,json=self.body|{"own_and_can_publish":False}).status_code,422)
        self.assertEqual(self.client.post("/runs",headers=self.auth,json=self.body|{"filename":"../game.mp4"}).status_code,422)
        self.assertEqual(self.jobs.rows,{})
        hidden=str(uuid4())
        flow.intake(self.jobs,"external-owner",hidden,"hidden.mp4")
        self.assertEqual(self.client.get(f"/runs/{hidden}/preview",headers=self.auth).status_code,404)
        self.assertEqual(self.client.get("/runs",headers=self.auth).json(),[])

    def test_invalid_unfinished_and_oversized_inputs_do_not_queue(self):
        key=self.register()
        path="/runs/"+self.body["id"]+"/finalize"
        self.assertEqual(self.client.post(path,headers=self.auth).status_code,409)
        self.media.put(key,b"x"*(flow.MAX_BYTES+1))
        self.assertEqual(self.client.post(path,headers=self.auth).status_code,422)
        self.assertIsNone(flow.work_once(self.jobs,self.media))

    def test_finalizing_twice_keeps_one_generation_and_one_due_run(self):
        key=self.enqueue()
        job=self.body["id"]
        first=self.jobs.get(job)["source_generation"]
        self.media.put(key,b"different")
        result=self.client.post(f"/runs/{job}/finalize",headers=self.auth)
        self.assertEqual(result.json()["state"],"queued")
        self.assertEqual(first,self.jobs.get(job)["source_generation"])
        now=flow.utcnow()
        row=flow.work_once(self.jobs,self.media,now=lambda:now)
        self.assertEqual(row["state"],"queued") # retry rather than render changed content
        self.assertEqual(row["attempts"],1)
        self.assertIsNone(flow.work_once(self.jobs,self.media,now=lambda:now))

    def test_expired_lease_is_reclaimed_and_late_completion_ignored(self):
        self.enqueue()
        job=self.body["id"]
        now=flow.utcnow()
        old=flow.claim(self.jobs,job,lambda:now)
        self.assertIsNone(flow.claim(self.jobs,job,lambda:now))
        later=now+timedelta(seconds=flow.LEASE_SECONDS+1)
        current=flow.claim(self.jobs,job,lambda:later)
        self.assertEqual(current["attempts"],2)
        flow.finish(self.jobs,old,result=("old",1),now=lambda:later)
        self.assertEqual(self.jobs.get(job)["lease"],current["lease"])
        flow.finish(self.jobs,current,result=("new",2),now=lambda:later)
        self.assertEqual(self.jobs.get(job)["output"],"new")

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"),"FFmpeg and FFprobe required")
    def test_real_mp4_render_and_authorized_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/"game.mp4"
            subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-f","lavfi","-i",
                            "testsrc2=size=320x180:rate=30","-t","2.5","-c:v","libx264","-threads","2",
                            str(source)],check=True,timeout=15)
            self.enqueue(source.read_bytes())
        job=self.body["id"]
        self.assertEqual(self.client.get(f"/runs/{job}/preview",headers=self.auth).status_code,409)
        row=flow.work_once(self.jobs,self.media)
        self.assertEqual(row["state"],"ready",row)
        with tempfile.TemporaryDirectory() as tmp:
            output=Path(tmp)/"draft.mp4"
            output.write_bytes(self.media.objects[row["output"]][0])
            check=subprocess.check_output(["ffprobe","-v","error","-select_streams","v:0","-show_entries",
                                          "stream=width,height","-of","csv=p=0",str(output)],text=True)
            self.assertEqual(check.strip(),"720,1280")
        self.assertIsNone(flow.work_once(self.jobs,self.media))
        response=self.client.get(f"/runs/{job}/preview",headers=self.auth)
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.headers["Cache-Control"],"private, no-store")
        self.assertEqual(self.client.get(f"/runs/{job}/preview").status_code,401)
