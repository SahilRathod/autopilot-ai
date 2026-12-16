"""Synthetic Scheduler UI server. Never use a real database, OAuth config or worker."""
import argparse
from pathlib import Path
from unittest.mock import patch
import sys

root=Path(__file__).resolve().parents[3]
sys.path[:0]=[str(root),str(root/"tests")]

import uvicorn
from app import platform_core as core, youtube_connection as yt
from apps.api.angular_preview import app
from test_scheduler_private_queue import PrivateQueueTests

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("port",type=int)
    a=p.parse_args()
    fixture=PrivateQueueTests()
    fixture.setUp()
    core.new_channel(fixture.w,"Second fixture","gaming")
    def deny(*args,**kwargs):
        raise AssertionError("Google is forbidden in this browser fixture")
    try:
        with patch.object(yt,"refresh_access",side_effect=deny),patch.object(yt,"read_channel",side_effect=deny):
            uvicorn.run(app,host="127.0.0.1",port=a.port,access_log=False)
    finally:
        fixture.doCleanups()
