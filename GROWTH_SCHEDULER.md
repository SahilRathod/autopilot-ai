# Growth review and scheduling preview

This branch adds a supervised workflow and does not post to any account by default.

1. In **YouTube accounts**, connect the intended Windows account and authorize read-only Analytics. Open **Weekly Growth Review** and compare recent weeks. It requests two 7-day windows with a reporting-lag buffer. Compare Shorts and regular non-Shorts separately. Missing days and small samples cannot trigger a recommendation. Average viewed is a descriptive metric, not a retention curve or causal finding.
2. When it recommends a payoff-first test, pick a topic, draft time and optional registered footage. The local worker prepares the draft at or after the scheduled time. With footage, it proposes the strongest existing heuristic clip first, then the remaining clips in time order. Verify the selected moment actually shows the payoff before approving the draft or rendering.
3. After reviewing the finished export and the exact channel and metadata, authorize a private upload. Leave the time blank for immediate queueing or set a private transfer time. The local worker must be running. If it was offline at the scheduled time, an outstanding approved transfer can start on restart. You can cancel pending uploads before the worker claims them.
4. An approved private upload does not publish the video. If you separately grant management permissions, use the existing public scheduling form for an already uploaded, processed private video. YouTube handles the approved publication time independently of the laptop once the schedule is confirmed.

There is no unattended weekly analytics polling, per-experiment attribution, semantic highlight detection, or auto-publishing. Keep using the real account only on Windows, and verify Analytics and the provider's actual behavior before relying on scheduled transfers.

Reference: [YouTube Analytics channel reports](https://developers.google.com/youtube/analytics/channel_reports#Playback_details).
