"""Read-only, on-demand YouTube Data API insights. No local analytics cache."""
from datetime import datetime, timezone, timedelta
import re
from urllib.parse import urlsplit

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


def _object(value):
    return value if isinstance(value, dict) else {}


def _text(value, limit):
    return value[:limit] if isinstance(value, str) else None


def _count(value):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,20}", value):
        return value
    if type(value) is int and 0 <= value < 2**64:
        return value
    return None


def _timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:[0-9]{2})",
        value,
    ):
        return None
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return value


def _thumbnail(thumbnails, video):
    """Use the provider URL only for this video's image on a known YouTube CDN."""
    for key in ("maxres", "standard", "high", "medium", "default"):
        value = _object(_object(thumbnails).get(key)).get("url")
        if not isinstance(value, str) or not re.fullmatch(r"[!-~]{1,2048}", value):
            continue
        try:
            url = urlsplit(value)
        except ValueError:
            continue
        if (url.scheme == "https" and url.netloc in ("i.ytimg.com", "img.youtube.com")
                and "#" not in value and "\\" not in value
                and re.fullmatch(rf"/(?:vi|vi_webp)/{re.escape(video)}/[A-Za-z0-9_-]+\.(?:jpg|webp)", url.path)):
            return value
    return None


def _details(item, snippet):
    video = item["id"]
    stats = _object(item.get("statistics"))
    status = _object(item.get("status"))
    content = _object(item.get("contentDetails"))
    privacy = status.get("privacyStatus")
    upload = status.get("uploadStatus")
    category = snippet.get("categoryId")
    tags = snippet.get("tags")
    if (not isinstance(tags, list) or len(tags) > 500 or any(not isinstance(t, str) for t in tags)
            or sum(len(t) + (2 if " " in t else 0) for t in tags) + max(0, len(tags) - 1) > 500):
        tags = None
    duration = content.get("duration")
    caption = content.get("caption")
    definition = content.get("definition")
    return {
        "id": video, "title": _text(snippet.get("title"), 100) or "Untitled",
        "published_at": _timestamp(snippet.get("publishedAt")),
        "privacy": privacy if privacy in ("private", "unlisted", "public") else None,
        "views": _count(stats.get("viewCount")), "likes": _count(stats.get("likeCount")),
        "comments": _count(stats.get("commentCount")),
        "duration": duration if isinstance(duration, str) and re.fullmatch(
            r"P(?=[0-9T])(?:[0-9]{1,8}D)?(?:T(?=[0-9])(?:[0-9]{1,8}H)?(?:[0-9]{1,8}M)?(?:[0-9]{1,8}S)?)?",
            duration) else None,
        "thumbnail_url": _thumbnail(snippet.get("thumbnails"), video),
        "description": _text(snippet.get("description"), 5000), "tags": tags,
        "category_id": category if isinstance(category, str) and re.fullmatch(r"[0-9]{1,10}", category) else None,
        "definition": definition if definition in ("hd", "sd") else None,
        "captions": True if caption == "true" else False if caption == "false" else None,
        "upload_status": upload if upload in ("deleted", "failed", "processed", "rejected", "uploaded") else None,
        "publish_at": _timestamp(status.get("publishAt")) if privacy == "private" else None,
    }


def snapshot(w, c):
    remote, access = _access(w, c)
    items = _items(_get(access, "channels", {"part":"snippet,statistics,contentDetails","mine":"true","maxResults":50}))
    if len(items) != 1 or items[0].get("id") != remote:
        raise ValueError("Linked channel identity could not be verified")
    owner = items[0]
    stats = _object(owner.get("statistics"))
    playlist = _object(_object(owner.get("contentDetails")).get("relatedPlaylists")).get("uploads")
    if not isinstance(playlist, str) or not playlist:
        raise RuntimeError("YouTube did not return the channel uploads playlist")
    listing = _get(access, "playlistItems", {"part":"contentDetails","playlistId":playlist,"maxResults":50})
    ids = (_object(item.get("contentDetails")).get("videoId") for item in _items(listing))
    ids = list(dict.fromkeys(v for v in ids if isinstance(v, str) and VIDEO_ID.fullmatch(v)))[:50]
    by_id = {}
    if ids:
        data = _get(access, "videos", {"part":"snippet,statistics,status,contentDetails","id":",".join(ids)})
        for item in _items(data):
            video = item.get("id")
            snippet = _object(item.get("snippet"))
            if video not in ids or snippet.get("channelId") != remote or video in by_id:
                continue
            by_id[video] = _details(item, snippet)
    return {"fetched_at":datetime.now(timezone.utc).isoformat(),
            "channel":{"id":remote,"title":_text(_object(owner.get("snippet")).get("title"), 100) or "",
                "subscribers":None if stats.get("hiddenSubscriberCount") else _count(stats.get("subscriberCount")),
                "views":_count(stats.get("viewCount")),"public_videos":_count(stats.get("videoCount"))},
            "videos":[by_id[v] for v in ids if v in by_id],"more_uploads":bool(listing.get("nextPageToken"))}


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


def editorial_growth(w, c, *, now=None):
    """Return provider-native weekly facts. No derived growth/virality scores or predictions."""
    from math import isfinite
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    link = yt._link(w, c)
    if not link or not link["analytics_authorized"]:
        raise ValueError("Authorize read-only YouTube Analytics first")
    remote, access = _access(w, c)
    if remote != link["remote_channel_id"] or yt.read_channel(access)["id"] != remote:
        raise ValueError("Linked channel identity could not be verified")
    now = now or datetime.now(timezone.utc)
    try:
        pacific_today = now.astimezone(ZoneInfo("America/Los_Angeles")).date()
    except ZoneInfoNotFoundError:
        # Windows may not have IANA data. UTC−08 is at most a day earlier
        # than Pacific in daylight time, so it never extends the lag buffer.
        pacific_today = now.astimezone(timezone(timedelta(hours=-8))).date()
    end = pacific_today - timedelta(days=3)
    recent_start, previous_start, previous_end = (
        end - timedelta(days=6), end - timedelta(days=13), end - timedelta(days=7)
    )
    tracked = ("SHORTS", "VIDEO_ON_DEMAND")

    def report_rows(dimensions, metrics, start, finish):
        raw = yt._json(yt._request("GET", "https://youtubeanalytics.googleapis.com/v2/reports",
            headers={"Authorization": "Bearer " + access},
            params={"ids":"channel==MINE","startDate":start.isoformat(),"endDate":finish.isoformat(),
                    "dimensions":dimensions,"metrics":metrics}))
        fields = (dimensions + "," + metrics).split(",")
        columns, rows = raw.get("columnHeaders"), raw.get("rows", [])
        if (not isinstance(columns, list) or [_object(col).get("name") for col in columns] != fields
                or not isinstance(rows, list) or len(rows) > 200
                or any(not isinstance(row, list) or len(row) != len(fields) for row in rows)):
            raise RuntimeError("Unexpected YouTube growth report shape")
        return rows

    def totals(start, finish):
        values = {}
        for kind, engaged, percentage in report_rows("creatorContentType",
                "engagedViews,averageViewPercentage", start, finish):
            if kind not in tracked:
                continue
            if kind in values:
                raise RuntimeError("Duplicate format in YouTube growth report")
            values[kind] = {
                "engagedViews": engaged if type(engaged) is int and 0 <= engaged < 2**64 else None,
                "averageViewPercentage": percentage if type(percentage) in (int, float)
                        and 0 <= percentage <= 1e9 and isfinite(percentage) else None,
            }
        return values

    previous, latest = totals(previous_start, previous_end), totals(recent_start, end)
    coverage = {kind:set() for kind in tracked}
    for stamp, kind, count in report_rows("day,creatorContentType", "engagedViews", previous_start, end):
        if kind not in tracked:
            continue
        if not isinstance(stamp, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}",stamp):
            raise RuntimeError("Unexpected YouTube reporting date")
        try:
            day = datetime.fromisoformat(stamp).date()
        except ValueError as exc:
            raise RuntimeError("Unexpected YouTube reporting date") from exc
        if not previous_start <= day <= end:
            raise RuntimeError("Unexpected YouTube reporting date")
        if day in coverage[kind]:
            raise RuntimeError("Duplicate reporting date in YouTube growth report")
        if type(count) is int and 0 <= count < 2**64:
            coverage[kind].add(day)

    def window(values, kind, start, finish):
        return {"engagedViews":None,"averageViewPercentage":None,**values.get(kind, {}),
                "reported_days":sum(start <= day <= finish for day in coverage[kind])}

    formats = []
    for kind in tracked:
        before, after = window(previous,kind,previous_start,previous_end), window(latest,kind,recent_start,end)
        ready = all(row["reported_days"] == 7 and row["engagedViews"] is not None
                    and row["averageViewPercentage"] is not None for row in (before,after))
        formats.append({"content_type":kind,"previous":before,"latest":after,"comparison_ready":ready})
    return {"channel_id":remote,"time_zone":"America/Los_Angeles",
            "previous":{"start_date":previous_start.isoformat(),"end_date":previous_end.isoformat()},
            "recent":{"start_date":recent_start.isoformat(),"end_date":end.isoformat()},
            "formats":formats}
