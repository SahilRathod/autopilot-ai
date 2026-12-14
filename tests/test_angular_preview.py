"""Angular-bound API tests. The fixture is not a live YouTube account."""
import subprocess
import sys
import unittest
from pathlib import Path


class AngularPreviewTests(unittest.TestCase):
    def test_preview_mount_and_youtube_scope(self):
        # Standalone module load: preview middleware must not modify the normal API
        # instance used by the main suite in this process.
        program = """
import tempfile
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from app import platform_core as core
from apps.api import angular_preview as m
with tempfile.TemporaryDirectory() as tmp:
    core.DB = Path(tmp) / 'platform.sqlite3'
    with TestClient(m.app, base_url='http://127.0.0.1:8000') as browser:
        assert browser.get('/',follow_redirects=False).headers['location'] == '/angular/'
        for link in ('/docs','/api/v1/workspaces/1/channels/1/youtube/uploads',
                     '/api/v1/workspaces/1/channels/1/youtube/insights/discover'):
            assert browser.get(link).status_code == 404, link
        assert browser.post('/api/v1/workspaces/1/channels/1/youtube/authorize-upload',json={}).status_code == 404
        assert browser.post('/api/v1/workspaces',json={'name':'Fixture'},headers={'Origin':'https://outside.example'}).status_code == 403
        assert browser.post('/api/v1/workspaces',data={'name':'Form'}).status_code == 415
        assert browser.get('/api/v1/workspaces',headers={'host':'other.example'}).status_code == 400
        w=browser.post('/api/v1/workspaces',json={'name':'Fixture workspace'}).json()['id']
        c=browser.post(f'/api/v1/workspaces/{w}/channels',json={'name':'Fixture channel','niche':'Gaming'}).json()['id']
        path=f'/api/v1/workspaces/{w}/channels/{c}/youtube'
        status=browser.get(path)
        assert status.json()['connected'] is False and status.headers['cache-control']=='no-store'
        from app import youtube_insights as insights
        payload={'fetched_at':'2026-12-12T00:00:00Z','channel':{'id':'fixture-channel','title':'Fixture only','subscribers':None,'views':'0','public_videos':'0'},'videos':[],'more_uploads':False}
        with patch.object(insights,'snapshot',return_value=payload) as snap:
            r=browser.get(path+'/insights')
            assert r.json()==payload and r.headers['cache-control']=='no-store'
            snap.assert_called_once_with(w,c)
        if m.BUILD.is_dir():
            for route in ('/angular/','/angular/youtube','/angular/channels'):
                r=browser.get(route)
                assert r.status_code==200 and '<base href="/angular/">' in r.text, (route,r.status_code)
            assert browser.get('/angular/does-not-exist.js').status_code==404
"""
        result = subprocess.run([sys.executable, "-c", program],
                                cwd=Path(__file__).resolve().parents[1],
                                capture_output=True, text=True, timeout=45)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
