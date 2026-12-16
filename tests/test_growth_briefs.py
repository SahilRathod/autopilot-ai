import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app import youtube_insights as insights


class GrowthBriefTests(unittest.TestCase):
    now = datetime(2026, 12, 17, 2, tzinfo=timezone.utc)
    types = ('SHORTS', 'VIDEO_ON_DEMAND')

    def headers(self, metrics):
        return [{"name": key} for key in metrics.split(",")]

    def fake_report(self, url, *, headers, params):
        self.assertEqual(url, 'https://youtubeanalytics.googleapis.com/v2/reports')
        self.assertEqual(params['ids'], 'channel==MINE')
        self.assertEqual(headers['Authorization'], 'Bearer fixture')
        self.calls.append(params)
        dimensions = params['dimensions']
        if dimensions == 'creatorContentType':
            expected = 'creatorContentType,engagedViews,averageViewPercentage'
            self.assertEqual(dimensions+","+params['metrics'],expected)
            decline = 65.0 if params['endDate']=='2026-12-13' else 72.0
            return {'columnHeaders': self.headers(expected), 'rows':[[self.types[0], 120, decline],[self.types[1], 9, 45.0]]}
        self.assertEqual(dimensions,'day,creatorContentType')
        self.assertEqual(params['metrics'],'engagedViews')
        first=datetime.fromisoformat(params['startDate']).date()
        last=datetime.fromisoformat(params['endDate']).date()
        days=[first+timedelta(days=i) for i in range((last-first).days+1)]
        rows=[[day.isoformat(),kind,1] for day in days for kind in self.types if not self.sparse or day!=last]
        if self.duplicate:
            rows.append(rows[-1])
        return {'columnHeaders':self.headers('day,creatorContentType,engagedViews'),'rows':rows}

    def setUp(self):
        self.calls=[]
        self.sparse=False
        self.duplicate=False

    def request(self):
        with patch.object(insights.yt,'_link',return_value={'analytics_authorized':True,'remote_channel_id':'fixture-owner'}),              patch.object(insights,'_access',return_value=('fixture-owner','fixture')),              patch.object(insights.yt,'read_channel',return_value={'id':'fixture-owner'}),              patch.object(insights.yt,'_request',side_effect=self.fake_report_with_method),              patch.object(insights.yt,'_json',side_effect=lambda r:r):
            return insights.editorial_growth(7,9,now=self.now)

    def fake_report_with_method(self, method, url, **kwargs):
        self.assertEqual(method,'GET')
        return self.fake_report(url,**kwargs)

    def test_uses_native_two_window_values_without_derived_metrics(self):
        report=self.request()
        self.assertEqual(report['channel_id'],'fixture-owner')
        self.assertEqual(report['time_zone'],'America/Los_Angeles')
        self.assertEqual(report['recent'],{'start_date':'2026-12-07','end_date':'2026-12-13'})
        self.assertEqual(len(self.calls),3)
        short,long=report['formats']
        self.assertEqual(short['latest']['averageViewPercentage'],65)
        self.assertEqual(short['previous']['averageViewPercentage'],72)
        self.assertTrue(short['comparison_ready'])
        self.assertTrue(long['comparison_ready'])
        self.assertNotIn('delta',short)
        self.assertNotIn('experiment',short)

    def test_sparse_days_suppress_recommendation_even_with_native_aggregate(self):
        self.sparse=True
        short=self.request()['formats'][0]
        self.assertEqual(short['latest']['averageViewPercentage'],65)
        self.assertEqual(short['latest']['reported_days'],6)
        self.assertFalse(short['comparison_ready'])

    def test_duplicate_coverage_is_rejected(self):
        self.duplicate=True
        with self.assertRaisesRegex(RuntimeError,'Duplicate'):
            self.request()

    def test_unverified_channel_never_queries_metrics(self):
        with patch.object(insights.yt,'_link',return_value={'analytics_authorized':True,'remote_channel_id':'owner'}),              patch.object(insights,'_access',return_value=('owner','fixture')),              patch.object(insights.yt,'read_channel',return_value={'id':'other'}):
            with self.assertRaisesRegex(ValueError,'identity'):
                insights.editorial_growth(7,9,now=self.now)
        self.assertEqual(self.calls,[])
