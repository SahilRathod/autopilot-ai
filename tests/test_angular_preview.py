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
                     '/api/v1/workspaces/1/channels/1/youtube/insights/growth'):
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
        discovery = path + '/insights/discover'
        assert browser.get(discovery, params={'q':'Forza'}).status_code == 409
        with patch.object(insights,'discover',return_value={'results':[],'days':7,'order':'viewCount'}) as search:
            assert browser.get(discovery, params={'q':'x'}).status_code == 422
            r=browser.get(discovery, params={'q':'Forza & rivals','days':7})
            assert r.status_code==200 and r.headers['cache-control']=='no-store'
            assert r.json()['results']==[]
            search.assert_called_once_with(w,c,'Forza & rivals',7)
        connect = path+'/connect'
        from app import youtube_connection as yt
        from urllib.parse import urlsplit, parse_qs
        fixture_client={'client_id':'fixture'}
        fixture_channel={'id':'fixture-channel','title':'Fixture'}
        with patch.object(yt,'config',return_value=fixture_client), patch.object(yt,'protect',return_value=b'fixture'):
            attempt=browser.post(connect,json={})
            assert attempt.status_code==200, attempt.text
            params=parse_qs(urlsplit(attempt.json()['authorization_url']).query)
            assert set(params['scope'][0].split())=={yt.READ_SCOPE,yt.ANALYTICS_SCOPE}
            for returned in (yt.READ_SCOPE, f'{yt.READ_SCOPE} {yt.ANALYTICS_SCOPE} {yt.UPLOAD_SCOPE}',
                             f'{yt.READ_SCOPE} {yt.ANALYTICS_SCOPE}'):
                attempt=browser.post(connect,json={})
                state=parse_qs(urlsplit(attempt.json()['authorization_url']).query)['state'][0]
                full=returned==f'{yt.READ_SCOPE} {yt.ANALYTICS_SCOPE}'
                with patch.object(yt,'exchange_code',return_value={'scope':returned,'access_token':'fixture','refresh_token':'fixture'}), patch.object(yt,'read_channel',return_value=fixture_channel):
                    result=browser.get('/api/v1/youtube/callback',params={'state':state,'code':'fixture'})
                assert result.status_code == (200 if full else 400), result.text
                current=browser.get(path).json()
                assert current['connected']==full and current['analytics_authorized']==full
                assert not current['upload_authorized'] and not current['manage_authorized']
            assert browser.post(connect,json={}).status_code==409
            assert browser.post(path+'/forget',json={}).status_code==200
        permission = path+'/authorize-analytics'
        assert browser.post(permission,json={}).status_code == 409
        assert browser.post(permission,json={'upload':True}).status_code == 422
        assert browser.post(permission,json={},headers={'Origin':'https://outside.example'}).status_code == 403
        from app import youtube_connection as yt
        from urllib.parse import urlsplit, parse_qs
        saved={'remote_channel_id':'fixture-channel','upload_authorized':False,'manage_authorized':False,'analytics_authorized':False}
        with patch.object(yt,'_link',return_value=saved), patch.object(yt,'config',return_value={'client_id':'fixture'}), patch.object(yt,'protect'):
            authorization=browser.post(permission,json={})
            assert authorization.status_code == 200, authorization.text
            granted=parse_qs(urlsplit(authorization.json()['authorization_url']).query)['scope'][0].split()
            assert set(granted)=={yt.READ_SCOPE,yt.ANALYTICS_SCOPE}
            for field in ('upload_authorized','manage_authorized'):
                with patch.dict(saved,{field:True}):
                    assert browser.post(permission,json={}).status_code == 409
        report={'channel_id':'fixture-channel','metrics':{'views':0}}
        with patch.object(insights,'report',return_value=report) as fetch:
            response=browser.get(path+'/insights/report')
            assert response.status_code == 200 and response.json()==report and response.headers['cache-control']=='no-store'
            fetch.assert_called_once_with(w,c)
        if m.BUILD.is_dir():
            for route in ('/angular/','/angular/youtube','/angular/channels','/angular/reports'):
                r=browser.get(route)
                assert r.status_code==200 and '<base href="/angular/">' in r.text, (route,r.status_code)
            assert browser.get('/angular/does-not-exist.js').status_code==404
"""
        result = subprocess.run([sys.executable, "-c", program],
                                cwd=Path(__file__).resolve().parents[1],
                                capture_output=True, text=True, timeout=45)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
