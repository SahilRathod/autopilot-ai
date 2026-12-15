"""Read-only, on-demand YouTube Data API insights. No local analytics cache."""
from datetime import datetime, timezone, timedelta
import re

from app import youtube_connection as yt

API = "https://www.googleapis.com/youtube/v3/"
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{1,32}")


def _access(w, c):
    link = yt._link(w, c)
    if not link:
        raise ValueError("Connect this channel first")
    client = yt.config()
    if client["client_id"] != link["client_id"]:
        raise ValueError("Use the original desktop OAuth client")
    return link["remote_channel_id"], yt.refresh_access(yt.unprotect(link["encrypted_refresh"]), client)


def _get(access, resource, params):
    return yt._json(yt._request("GET", API + resource,
        headers={"Authorization": "Bearer " + access}, params=params))


def _items(data):
    items = data.get("items", [])
    if not isinstance(items, list) or any(not isinstance(item, dict) for item in items):
        raise RuntimeError("Invalid YouTube response")
    return items


def snapshot(w, c):
    remote, access = _access(w, c)
    items = _items(_get(access, "channels", {"part":"snippet,statistics,contentDetails","mine":"true","maxResults":50}))
    if len(items) != 1 or items[0].get("id") != remote:
        raise ValueError("Linked channel identity could not be verified")
    owner = items[0]
    stats = owner.get("statistics", {})
    playlist = owner.get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads")
    if not playlist:
        raise RuntimeError("YouTube did not return the channel uploads playlist")
    listing = _get(access, "playlistItems", {"part":"contentDetails","playlistId":playlist,"maxResults":50})
    ids = list(dict.fromkeys(item.get("contentDetails", {}).get("videoId") for item in _items(listing)))
    ids = [v for v in ids if isinstance(v,str) and VIDEO_ID.fullmatch(v)][:50]
    videos = []
    if ids:
        data = _get(access, "videos", {"part":"snippet,statistics,status,contentDetails","id":",".join(ids)})
        for item in _items(data):
            snippet = item.get("snippet", {})
            if item.get("id") not in ids or snippet.get("channelId") != remote:
                continue
            s = item.get("statistics", {})
            videos.append({"id":item["id"],"title":snippet.get("title","Untitled"),
                "published_at":snippet.get("publishedAt"),"privacy":item.get("status",{}).get("privacyStatus"),
                "views":s.get("viewCount"),"likes":s.get("likeCount"),"comments":s.get("commentCount"),
                "duration":item.get("contentDetails",{}).get("duration")})
        videos.sort(key=lambda v:ids.index(v["id"]))
    return {"fetched_at":datetime.now(timezone.utc).isoformat(),
            "channel":{"id":remote,"title":owner.get("snippet",{}).get("title",""),
                "subscribers":None if stats.get("hiddenSubscriberCount") else stats.get("subscriberCount"),
                "views":stats.get("viewCount"),"public_videos":stats.get("videoCount")},
            "videos":videos,"more_uploads":bool(listing.get("nextPageToken"))}


def comments(w, c, video):
    if not isinstance(video,str) or not VIDEO_ID.fullmatch(video):
        raise ValueError("Invalid video identifier")
    remote, access = _access(w,c)
    items = _items(_get(access,"videos",{"part":"snippet","id":video}))
    if len(items)!=1 or items[0].get("id")!=video or items[0].get("snippet",{}).get("channelId")!=remote:
        raise ValueError("Video not found on this linked channel")
    data = _get(access,"commentThreads",{"part":"snippet","videoId":video,"maxResults":50,
                                        "textFormat":"plainText","order":"time"})
    result = []
    for item in _items(data):
        thread = item.get("snippet", {})
        comment = thread.get("topLevelComment", {})
        info = comment.get("snippet", {})
        if comment.get("id"):
            result.append({"id":comment["id"],"text":info.get("textOriginal",info.get("textDisplay","")),
                           "author":info.get("authorDisplayName",""),"likes":info.get("likeCount"),
                           "published_at":info.get("publishedAt"),"replies":thread.get("totalReplyCount")})
    return result


REPORT_METRICS = ("views", "estimatedMinutesWatched", "averageViewDuration",
                  "averageViewPercentage", "subscribersGained", "subscribersLost")


def report(w, c):
    link = yt._link(w,c)
    if not link or not link["analytics_authorized"]:
        raise ValueError("Authorize read-only YouTube Analytics first")
    remote,access = _access(w,c)
    if yt.read_channel(access)["id"] != remote:
        raise ValueError("Linked channel identity could not be verified")
    # Exclude today; Google may lag by additional days and omit unavailable data.
    end = datetime.now(timezone.utc).date() - timedelta(days=1)
    start = end - timedelta(days=27)
    data = yt._json(yt._request("GET","https://youtubeanalytics.googleapis.com/v2/reports",
        headers={"Authorization":"Bearer "+access},
        params={"ids":"channel==MINE","startDate":start.isoformat(),"endDate":end.isoformat(),
                "metrics":",".join(REPORT_METRICS)}))
    columns = [col.get("name") for col in data.get("columnHeaders", [])]
    rows = data.get("rows", [])
    if len(rows)>1 or (rows and len(rows[0])!=len(columns)):
        raise RuntimeError("Unexpected YouTube Analytics report shape")
    metrics = dict(zip(columns, rows[0])) if rows else {}
    return {"channel_id":remote,"start_date":start.isoformat(),"end_date":end.isoformat(),
            "fetched_at":datetime.now(timezone.utc).isoformat(),
            "metrics":{key:metrics.get(key) for key in REPORT_METRICS}}


def growth_review(w, c):
    """Two seven-day windows of reported metrics, kept separate by content type."""
    from math import isfinite
    link = yt._link(w,c)
    if not link or not link["analytics_authorized"]:
        raise ValueError("Authorize read-only YouTube Analytics first")
    remote,access = _access(w,c)
    if yt.read_channel(access)["id"] != remote:
        raise ValueError("Linked channel identity could not be verified")
    # Prefer a lag buffer to comparisons against partially reported recent days.
    end = datetime.now(timezone.utc).date() - timedelta(days=3)
    start = end - timedelta(days=13)
    labels = {"SHORTS":"short","VIDEO_ON_DEMAND":"long"}
    headers = ["day","creatorContentType","engagedViews","averageViewPercentage"]
    data = yt._json(yt._request("GET","https://youtubeanalytics.googleapis.com/v2/reports",
        headers={"Authorization":"Bearer "+access},
        params={"ids":"channel==MINE","startDate":start.isoformat(),"endDate":end.isoformat(),
                "dimensions":"day,creatorContentType","metrics":"engagedViews,averageViewPercentage",
                "sort":"day,creatorContentType","maxResults":200}))
    if [col.get("name") for col in data.get("columnHeaders",[])] != headers:
        raise RuntimeError("Unexpected YouTube growth report columns")
    groups = {fmt:[{},{}] for fmt in labels.values()}
    for row in data.get("rows",[]):
        if not isinstance(row,list) or len(row)!=4:
            raise RuntimeError("Unexpected YouTube growth report row")
        day,kind,count,pct = row
        if not isinstance(kind,str) or kind not in labels:
            continue
        try:
            offset = (datetime.fromisoformat(day).date()-start).days
        except (ValueError,TypeError) as exc:
            raise RuntimeError("Invalid day in YouTube growth report") from exc
        if not 0<=offset<14:
            continue
        if isinstance(count,bool) or not isinstance(count,int) or count<=0 or isinstance(pct,bool) or not isinstance(pct,(float,int)) or not isfinite(pct) or pct<0:
            continue
        window = groups[labels[kind]][offset//7]
        if day in window:
            raise RuntimeError("Duplicate day in YouTube growth report")
        window[day]=(count,pct)
    def summarize(days):
        n=sum(v for v,_ in days.values())
        return {"engaged_views":n if days else None,"reported_days":len(days),
                "average_view_percentage":round(sum(v*p for v,p in days.values())/n,1) if n else None}
    reviews=[]
    for fmt,(older,newer) in groups.items():
        prev,current=summarize(older),summarize(newer)
        # Sparse coverage is not treated as zero or a measured decline.
        sufficient=all(s["reported_days"]==7 and (s["engaged_views"] or 0)>=100 for s in (prev,current))
        delta=round(current["average_view_percentage"]-prev["average_view_percentage"],1) if sufficient else None
        reviews.append({"format":fmt,"previous":prev,"current":current,"change_pp":delta,
                        "experiment":"payoff_first" if delta is not None and delta<=-5 else None})
    return {"start_date":start.isoformat(),"end_date":end.isoformat(),"reviews":reviews}


def discover(w, c, query, days=7):
    """Read public metadata only; never read or fetch the reference media."""
    if not isinstance(query,str) or not 2<=len(query.strip())<=100 or days not in (7,30):
        raise ValueError("Enter a topic of 2–100 characters and choose 7 or 30 days")
    _, access = _access(w,c)
    cutoff=(datetime.now(timezone.utc)-timedelta(days=days)).isoformat(timespec="seconds")
    matches=_items(_get(access,"search",{"part":"snippet","type":"video","q":query.strip(),
                    "order":"viewCount","publishedAfter":cutoff,"maxResults":10}))
    ids=list(dict.fromkeys(row.get("id",{}).get("videoId") for row in matches
                           if isinstance(row.get("id"),dict) and isinstance(row["id"].get("videoId"),str)
                           and re.fullmatch(r"[A-Za-z0-9_-]{11}",row["id"]["videoId"])))[:10]
    results=[]
    if ids:
        details=_items(_get(access,"videos",{"part":"snippet,statistics,status","id":",".join(ids)}))
        by_id={row["id"]:row for row in details if row.get("id") in ids
               and row.get("status",{}).get("privacyStatus")=="public"}
        for video in ids:
            row=by_id.get(video)
            if not row:
                continue
            s=row.get("snippet",{})
            value=row.get("statistics",{}).get("viewCount")
            results.append({"id":video,"title":s.get("title") or "Untitled",
                "channel_title":s.get("channelTitle") or "Unknown channel","published_at":s.get("publishedAt"),
                "views":value if isinstance(value,str) and value.isascii() and value.isdecimal() else None})
    return {"results":results,"days":days,"order":"viewCount"}
