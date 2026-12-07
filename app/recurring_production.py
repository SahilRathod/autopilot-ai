"""Opt-in recurring draft production. No publishing permissions or source downloads."""
import json
from datetime import timedelta
from uuid import uuid4

from app import media_intelligence as media, platform_core as core
from app import production_operator as op, youtube_insights


def initialize():
    with core.connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS production_rules(
            workspace_id INTEGER NOT NULL REFERENCES workspaces(id),
            channel_id INTEGER NOT NULL REFERENCES channels(id),
            enabled INTEGER NOT NULL, topic TEXT NOT NULL, format TEXT NOT NULL,
            every_days INTEGER NOT NULL, searches_youtube INTEGER NOT NULL,
            assets_json TEXT NOT NULL, next_due TEXT NOT NULL,
            state TEXT NOT NULL, revision TEXT NOT NULL,
            PRIMARY KEY(workspace_id,channel_id)
        );
        CREATE TABLE IF NOT EXISTS recurring_drafts(
            workspace_id INTEGER NOT NULL, channel_id INTEGER NOT NULL, sha256 TEXT NOT NULL,
            task_id INTEGER NOT NULL UNIQUE REFERENCES operator_tasks(id),
            PRIMARY KEY(workspace_id,channel_id,sha256)
        );
        """)


def _stamp(when):
    return when.isoformat(timespec="seconds")


def _read(db,w,c):
    return db.execute("SELECT * FROM production_rules WHERE workspace_id=? AND channel_id=?",(w,c)).fetchone()


def _public(db,row):
    if row is None:
        return None
    result = dict(row)
    result.pop("revision")
    result["enabled"] = bool(result["enabled"])
    result["searches_youtube"] = bool(result["searches_youtube"])
    result["asset_ids"] = json.loads(result.pop("assets_json"))
    row = db.execute("""SELECT MAX(task_id) AS last_task_id, COUNT(*) AS drafts_created
        FROM recurring_drafts WHERE workspace_id=? AND channel_id=?""",
        (result["workspace_id"],result["channel_id"])).fetchone()
    return result | dict(row)


def status(w,c):
    op.ai.channel(w,c)
    initialize()
    with core.connect() as db:
        return _public(db,_read(db,w,c))


def save(w,c,topic,fmt,every_days,searches_youtube,asset_ids,rights_confirmed):
    op.ai.channel(w,c)
    if not isinstance(topic,str) or not 3 <= len(topic.strip()) <= 100 or fmt not in ("short","long","both"):
        raise ValueError("Choose a topic between 3 and 100 characters, and a valid format")
    if type(every_days) is not int or not 1 <= every_days <= 30 or type(searches_youtube) is not bool:
        raise ValueError("Choose a draft interval between 1 and 30 days")
    if (not isinstance(asset_ids,list) or not 1 <= len(asset_ids) <= 30
            or any(type(asset) is not int or asset < 1 for asset in asset_ids)
            or len(set(asset_ids)) != len(asset_ids) or rights_confirmed is not True):
        raise ValueError("Select 1–30 distinct recordings you own and confirm editing and publishing rights, including audio")
    for asset in asset_ids:
        media.asset(w,c,asset)
    initialize()
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        old = _read(db,w,c)
        # Editing an active rule must not make it publish or prepare more frequently.
        due = old["next_due"] if old and old["state"] == "scheduled" else _stamp(op._now())
        db.execute("""INSERT INTO production_rules VALUES(?,?,1,?,?,?,?,?,?,'scheduled',?)
            ON CONFLICT(workspace_id,channel_id) DO UPDATE SET enabled=1,topic=excluded.topic,
            format=excluded.format,every_days=excluded.every_days,searches_youtube=excluded.searches_youtube,
            assets_json=excluded.assets_json,next_due=excluded.next_due,state='scheduled',revision=excluded.revision""",
            (w,c,topic.strip(),fmt,every_days,int(searches_youtube),json.dumps(asset_ids),due,uuid4().hex))
        return _public(db,_read(db,w,c))


def pause(w,c):
    op.ai.channel(w,c)
    initialize()
    with core.connect() as db:
        db.execute("""UPDATE production_rules SET enabled=0,state='paused',revision=?
            WHERE workspace_id=? AND channel_id=?""",(uuid4().hex,w,c))
        return _public(db,_read(db,w,c))


def _next_asset(db,w,c,asset_ids):
    placeholders = ",".join("?" for _ in asset_ids)
    return db.execute(f"""SELECT m.id,m.sha256 FROM media_assets m
        WHERE m.workspace_id=? AND m.channel_id=? AND m.id IN ({placeholders})
        AND NOT EXISTS (SELECT 1 FROM recurring_drafts d
            WHERE d.workspace_id=m.workspace_id AND d.channel_id=m.channel_id AND d.sha256=m.sha256)
        ORDER BY m.id LIMIT 1""",(w,c,*asset_ids)).fetchone()


def run_once():
    initialize()
    now = op._now()
    with core.connect() as db:
        rule = db.execute("""SELECT * FROM production_rules WHERE enabled=1 AND next_due<=?
            ORDER BY next_due,channel_id LIMIT 1""",(_stamp(now),)).fetchone()
        if rule is None:
            return None
        w,c = rule["workspace_id"],rule["channel_id"]
        asset_ids = json.loads(rule["assets_json"])
        asset = _next_asset(db,w,c,asset_ids)
    ref = None
    retry = False
    if asset and rule["searches_youtube"]:
        try:
            results = youtube_insights.discover(w,c,rule["topic"],7)["results"]
            if results:
                ref = op._reference({"video_id":results[0]["id"],"source":"owned",
                                     "rights_confirmed":True,"rights_note":""},asset["id"])
        except (ValueError,RuntimeError):
            retry = True  # No API failure text, credentials, or outside content in worker state.
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        latest = _read(db,w,c)
        if latest is None or latest["revision"] != rule["revision"]:
            return None  # A concurrent tick, edit, or pause invalidates the provisional result.
        asset = _next_asset(db,w,c,asset_ids)
        task = None
        if asset is None:
            state, delay = "needs_footage",timedelta(days=rule["every_days"])
        elif retry:
            state, delay = "youtube_unavailable",timedelta(hours=6)
        else:
            fmt = rule["format"]
            if fmt == "both":
                prev = db.execute("""SELECT t.format FROM recurring_drafts d JOIN operator_tasks t ON d.task_id=t.id
                    WHERE d.workspace_id=? AND d.channel_id=? ORDER BY d.task_id DESC LIMIT 1""",(w,c)).fetchone()
                fmt = "long" if prev and prev["format"] == "short" else "short"
            task = op._insert(db,w,c,rule["topic"],fmt,_stamp(now),asset["id"],
                              20 if fmt=="short" else 50,120,"balanced",None,ref)
            db.execute("INSERT INTO recurring_drafts VALUES(?,?,?,?)",(w,c,asset["sha256"],task))
            state, delay = "scheduled",timedelta(days=rule["every_days"])
        db.execute("""UPDATE production_rules SET state=?,next_due=?,revision=?
            WHERE workspace_id=? AND channel_id=?""",(state,_stamp(op._now()+delay),uuid4().hex,w,c))
        return task
