import json
from datetime import date, datetime, timedelta, timezone
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import platform_core as core, youtube_connection as yt, youtube_insights as insights


class InsightsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        p = patch.object(core, "DB", Path(temp.name) / "db.sqlite")
        p.start()
        self.addCleanup(p.stop)
        core.initialize()
        yt.initialize()
        self.w = core.new_workspace("Local")
        self.c = core.new_channel(self.w, "Gaming", "gaming")
        self.other = core.new_channel(self.w, "Other", "gaming")
        with core.connect() as db:
            db.execute("""INSERT INTO youtube_links(local_channel_id, workspace_id,
                remote_channel_id,profile_json,encrypted_refresh,client_id)
                VALUES(?,?,?,?,?,?)""", (self.c,self.w,"UC-owner",'{"id":"UC-owner"}',b"secret","client"))
        for p in (patch.object(yt,"config",return_value={"client_id":"client"}),
                  patch.object(yt,"unprotect",return_value="refresh-secret"),
                  patch.object(yt,"refresh_access",return_value="access-secret")):
            p.start()
            self.addCleanup(p.stop)

    def test_recent_uploads_use_owner_playlist_and_actual_counts(self):
        replies = [
            {"items":[{"id":"UC-owner","snippet":{"title":"Gaming"},"statistics":{"viewCount":"123","hiddenSubscriberCount":True},"contentDetails":{"relatedPlaylists":{"uploads":"UU-owner"}}}]},
            {"items":[{"contentDetails":{"videoId":"abc"}},{"contentDetails":{"videoId":"def"}}]},
            {"items":[{"id":"abc","snippet":{"channelId":"UC-owner","title":"A","publishedAt":"2026-01-01T00:00:00Z"},"statistics":{"viewCount":"12","likeCount":"2"},"status":{"privacyStatus":"private"}},
                      {"id":"def","snippet":{"channelId":"other","title":"Wrong"}}]}
        ]
        with patch.object(insights,"_get",side_effect=replies) as fetch:
            result=insights.snapshot(self.w,self.c)
        self.assertEqual(fetch.call_count,3)
        self.assertEqual(result["channel"]["views"],"123")
        self.assertIsNone(result["channel"]["subscribers"])
        self.assertEqual(len(result["videos"]),1)
        self.assertEqual(result["videos"][0]["views"],"12")
        self.assertIsNone(result["videos"][0]["comments"])
        self.assertNotIn("secret",json.dumps(result))
        self.assertEqual(fetch.call_args_list[1].args[2]["playlistId"],"UU-owner")

    def test_upload_detail_projection_preserves_original_values_and_adds_no_calls(self):
        thumb = "https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg"
        scheduled = "2030-12-11T06:00:00Z"
        with patch.object(insights,"_get",side_effect=[
            {"items":[{"id":"UC-owner","contentDetails":{"relatedPlaylists":{"uploads":"UU-owner"}}}]},
            {"items":[{"contentDetails":{"videoId":"abcdefghijk"}}]},
            {"items":[{"id":"abcdefghijk","snippet":{"channelId":"UC-owner","title":"Title",
                "description":"A description\nwith line breaks and https://example.com", "tags":["tag one","🎮"],
                "categoryId":"20","thumbnails":{"maxres":{"url":thumb}}},
                "statistics":{"viewCount":"0","dislikeCount":"2"},
                "status":{"privacyStatus":"private","uploadStatus":"processed","publishAt":scheduled},
                "contentDetails":{"duration":"PT1M3S","definition":"hd","caption":"false"},
                "player":{"embedHtml":"excluded"},"fileDetails":{"fileName":"excluded"}}]}
        ]) as fetch:
            video=insights.snapshot(self.w,self.c)["videos"][0]
        self.assertEqual(fetch.call_count,3)
        self.assertEqual(fetch.call_args.args[2]["part"],"snippet,statistics,status,contentDetails")
        self.assertEqual(video,{
            "id":"abcdefghijk","title":"Title","published_at":None,"privacy":"private",
            "views":"0","likes":None,"comments":None,"duration":"PT1M3S","thumbnail_url":thumb,
            "description":"A description\nwith line breaks and https://example.com","tags":["tag one","🎮"],
            "category_id":"20","definition":"hd","captions":False,"upload_status":"processed",
            "publish_at":scheduled})

    def test_malformed_optional_values_do_not_hide_video_and_thumbnail_falls_back(self):
        safe="https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
        with patch.object(insights,"_get",side_effect=[
            {"items":[{"id":"UC-owner","statistics":None,"contentDetails":{"relatedPlaylists":{"uploads":"UU-owner"}}}]},
            {"items":[{"contentDetails":None},{"contentDetails":{"videoId":[]}},{"contentDetails":{"videoId":"abcdefghijk"}}]},
            {"items":[{"id":[],"snippet":None},{"id":"abcdefghijk","snippet":{"channelId":"UC-owner",
                "description":"","tags":[],"categoryId":{},"thumbnails":{
                    "maxres":{"url":"https://i.ytimg.com.evil.invalid/vi/abcdefghijk/maxresdefault.jpg"},
                    "standard":{"url":"https://i.ytimg.com/vi/wrongid1234/sddefault.jpg"},
                    "high":{"url":safe}}},
                "statistics":None,"status":{"privacyStatus":"public","uploadStatus":[],"publishAt":"2030-12-11T06:00:00Z"},
                "contentDetails":{"duration":[],"definition":"invalid","caption":True}}]}
        ]) as fetch:
            video=insights.snapshot(self.w,self.c)["videos"][0]
        self.assertEqual(fetch.call_count,3)
        self.assertEqual(video["thumbnail_url"],safe)
        self.assertEqual(video["description"],"")
        self.assertEqual(video["tags"],[])
        for field in ("duration","views","category_id","definition","captions","upload_status","publish_at"):
            self.assertIsNone(video[field],field)

    def test_detail_limits_and_unsafe_thumbnail_variations(self):
        snippet={"description":"x"*5001, "tags":["x"*501], "thumbnails":{
            "maxres":{"url":"https://user@i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg"},
            "standard":{"url":"https://i.ytimg.com:444/vi/abcdefghijk/sddefault.jpg"},
            "high":{"url":"http://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"},
            "medium":{"url":"https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg#fragment"},
            "default":{"url":"https://i.ytimg.com/vi/abcdefghijk/../default.jpg"}}}
        with patch.object(insights,"_get",side_effect=[
            {"items":[{"id":"UC-owner","contentDetails":{"relatedPlaylists":{"uploads":"UU-owner"}}}]},
            {"items":[{"contentDetails":{"videoId":"abcdefghijk"}}]},
            {"items":[{"id":"abcdefghijk","snippet":{"channelId":"UC-owner",**snippet}}]}
        ]):
            video=insights.snapshot(self.w,self.c)["videos"][0]
        self.assertEqual(len(video["description"]),5000)
        self.assertIsNone(video["tags"])
        self.assertIsNone(video["thumbnail_url"])

    def test_identity_mismatch_and_unlinked_channel_fail_closed(self):
        with patch.object(insights,"_get",return_value={"items":[{"id":"wrong"}]}) as fetch:
            with self.assertRaises(ValueError):
                insights.snapshot(self.w,self.c)
            self.assertEqual(fetch.call_count,1)
        with patch.object(insights,"_get") as fetch:
            with self.assertRaises(ValueError):
                insights.snapshot(self.w,self.other)
            fetch.assert_not_called()

    def test_comments_require_owned_video(self):
        with patch.object(insights,"_get",return_value={"items":[{"id":"abc","snippet":{"channelId":"wrong"}}]}) as fetch:
            with self.assertRaises(ValueError):
                insights.comments(self.w,self.c,"abc")
            self.assertEqual(fetch.call_count,1)

    def test_comments_plain_text_only(self):
        with patch.object(insights,"_get",side_effect=[
            {"items":[{"id":"abc","snippet":{"channelId":"UC-owner"}}]},
            {"items":[{"snippet":{"topLevelComment":{"id":"xyz","snippet":{"textOriginal":"Great video","authorDisplayName":"Viewer","likeCount":2,"publishedAt":"2026-01-01"}},"totalReplyCount":3}}]}
        ]) as fetch:
            result=insights.comments(self.w,self.c,"abc")
        self.assertEqual(result[0]["text"],"Great video")
        self.assertEqual(result[0]["replies"],3)
        self.assertEqual(fetch.call_args.args[2]["textFormat"],"plainText")

    def test_report_requires_analytics_scope(self):
        with patch.object(yt,"refresh_access") as refresh:
            with self.assertRaises(ValueError):
                insights.report(self.w,self.c)
            refresh.assert_not_called()

    def test_report_maps_actual_columns_and_missing_values(self):
        with core.connect() as db:
            db.execute("UPDATE youtube_links SET analytics_authorized=1")
        from unittest.mock import Mock
        response=Mock()
        response.json.return_value={"columnHeaders":[{"name":"averageViewDuration"},{"name":"views"}],"rows":[[34.5,42]]}
        with patch.object(yt,"read_channel",return_value={"id":"UC-owner"}), patch.object(yt,"_request",return_value=response) as call:
            report=insights.report(self.w,self.c)
        self.assertEqual(report["metrics"]["averageViewDuration"],34.5)
        self.assertEqual(report["metrics"]["views"],42)
        self.assertIsNone(report["metrics"]["subscribersLost"])
        self.assertEqual(call.call_args.kwargs["params"]["ids"],"channel==MINE")

    def test_growth_review_auth_required_and_keeps_content_types_separate(self):
        with patch.object(yt,"_request") as request:
            with self.assertRaises(ValueError):
                insights.growth_review(self.w,self.c)
            request.assert_not_called()
        with core.connect() as db:
            db.execute("UPDATE youtube_links SET analytics_authorized=1")
        start=date(2026,11,21)
        rows=[[(start+timedelta(days=i)).isoformat(),"SHORTS",50,60 if i<7 else 48] for i in range(14)]
        rows += [[start.isoformat(),"VIDEO_ON_DEMAND",500,30],[start.isoformat(),"LIVE_STREAM",999,90]]
        response={"columnHeaders":[{"name":k} for k in ("day","creatorContentType","engagedViews","averageViewPercentage")],"rows":rows}
        with patch.object(insights,"datetime",wraps=datetime) as clock, \
             patch.object(yt,"read_channel",return_value={"id":"UC-owner"}), \
             patch.object(yt,"_request") as request, patch.object(yt,"_json",return_value=response):
            clock.now.return_value=datetime(2026,12,7,12,tzinfo=timezone.utc)
            result=insights.growth_review(self.w,self.c)
        self.assertEqual(result["start_date"],"2026-11-21")
        self.assertEqual(request.call_args.kwargs["params"]["dimensions"],"day,creatorContentType")
        shorts,long=result["reviews"]
        self.assertEqual(shorts["change_pp"],-12)
        self.assertEqual(shorts["experiment"],"payoff_first")
        self.assertEqual(long["previous"]["engaged_views"],500)
        self.assertIsNone(long["current"]["engaged_views"])
        self.assertIsNone(long["change_pp"])
        self.assertIsNone(long["experiment"])

    def test_discovery_reads_public_metadata_only_and_preserves_search_order(self):
        ids=["ownedvid001","videoooo002","private0003"]
        data={"items":[{"id":{"videoId":i}} for i in ids]+[{"id":{"videoId":"not a valid ID"}}]}
        details={"items":[
            {"id":ids[1],"snippet":{"title":"Other creator"},"status":{"privacyStatus":"public"},"statistics":{"viewCount":"2900"}},
            {"id":ids[2],"snippet":{"title":"Private fixture"},"status":{"privacyStatus":"private"}},
            {"id":ids[0],"snippet":{"title":"First result","channelTitle":"Creator"},"status":{"privacyStatus":"public"}}
        ]}
        with patch.object(insights,"_get",side_effect=[data,details]) as fetch:
            output=insights.discover(self.w,self.c," racing ",30)
        self.assertEqual([r["id"] for r in output["results"]],ids[:2])
        self.assertIsNone(output["results"][0]["views"])
        self.assertEqual(output["results"][1]["views"],"2900")
        self.assertEqual([call.args[1] for call in fetch.call_args_list],["search","videos"])
        params=fetch.call_args_list[0].args[2]
        self.assertEqual((params["q"],params["type"],params["order"],params["maxResults"]),("racing","video","viewCount",10))
        self.assertIn("publishedAfter",params)
        with patch.object(insights,"_get") as fetch:
            with self.assertRaises(ValueError):
                insights.discover(self.w,self.other,"racing")
            fetch.assert_not_called()

    def test_http_insights_loopback_and_scope(self):
        from fastapi.testclient import TestClient
        from apps.api.main import app
        with TestClient(app,base_url="http://127.0.0.1:8000") as client, patch.object(insights,"snapshot",return_value={"videos":[]}):
            path=f"/api/v1/workspaces/{self.w}/channels/{self.c}/youtube/insights"
            self.assertEqual(client.get(path).json(),{"videos":[]})
        with TestClient(app,base_url="http://external.test") as client:
            self.assertEqual(client.get(path).status_code,403)

    def test_analytics_consent_requests_previous_upload_scope(self):
        from urllib.parse import parse_qs, urlsplit
        self.addCleanup(yt.clear_pending)
        with core.connect() as db:
            db.execute("UPDATE youtube_links SET upload_authorized=1 WHERE local_channel_id=?", (self.c,))
        with patch.object(yt,"protect",return_value=b"placeholder"):
            url=yt.begin(self.w,self.c,False,True)["authorization_url"]
        query=parse_qs(urlsplit(url).query)
        self.assertEqual(set(query["scope"][0].split()),{yt.READ_SCOPE,yt.UPLOAD_SCOPE,yt.ANALYTICS_SCOPE})
        self.assertTrue(yt.status(self.w,self.c)["upload_authorized"])
        self.assertFalse(yt.status(self.w,self.c)["analytics_authorized"])
