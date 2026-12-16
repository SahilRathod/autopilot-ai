"""Local, editable script templates. Approval only makes a draft available in Studio."""
import json

from app import ai_director, platform_core as core

FIELDS = """id, topic, format, state, revision, title, hook, script, outline_json,
            created_at, updated_at, approved_at"""


class Missing(LookupError):
    pass


class Conflict(ValueError):
    pass


def initialize():
    with core.connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS studio_script_drafts (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              workspace_id INTEGER NOT NULL REFERENCES workspaces(id),
              channel_id INTEGER NOT NULL REFERENCES channels(id),
              request_id TEXT NOT NULL,
              topic TEXT NOT NULL,
              format TEXT NOT NULL CHECK(format IN ('short','long')),
              state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','ready_for_studio')),
              revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
              title TEXT NOT NULL,
              hook TEXT NOT NULL,
              script TEXT NOT NULL,
              outline_json TEXT NOT NULL,
              created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              approved_at TEXT,
              UNIQUE(workspace_id,channel_id,request_id)
            );
            CREATE INDEX IF NOT EXISTS idx_studio_scripts_scope
            ON studio_script_drafts(workspace_id,channel_id,state,id DESC);
        """)


def _profile(workspace, channel):
    try:
        return ai_director.channel(workspace, channel)
    except ValueError as exc:
        raise Missing("Channel not found in workspace") from exc


def _row(db, workspace, channel, draft):
    row = db.execute(f"""SELECT {FIELDS} FROM studio_script_drafts
                         WHERE workspace_id=? AND channel_id=? AND id=?""",
                     (workspace, channel, draft)).fetchone()
    if row is None:
        raise Missing("Script draft not found in channel")
    return row


def _record(row):
    result = dict(row)
    result["outline"] = json.loads(result.pop("outline_json"))
    result["source"] = "offline_template"
    return result


def _audit(db, workspace, channel, action, draft):
    db.execute("""INSERT INTO audit_log(workspace_id,channel_id,action,detail)
                  VALUES(?,?,?,?)""", (workspace, channel, action, str(draft)))


def list_drafts(workspace, channel, state, limit):
    _profile(workspace, channel)
    initialize()
    with core.connect() as db:
        return [_record(row) for row in db.execute(f"""SELECT {FIELDS}
            FROM studio_script_drafts WHERE workspace_id=? AND channel_id=?
              AND (? IS NULL OR state=?) ORDER BY id DESC LIMIT ?""",
            (workspace, channel, state, state, limit))]


def get_draft(workspace, channel, draft):
    initialize()
    with core.connect() as db:
        return _record(_row(db, workspace, channel, draft))


def create(workspace, channel, request_id, topic, format):
    profile = _profile(workspace, channel)
    initialize()
    template = ai_director.offline(profile, topic, format, {})
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("""SELECT id, topic, format FROM studio_script_drafts
            WHERE workspace_id=? AND channel_id=? AND request_id=?""",
            (workspace, channel, request_id)).fetchone()
        if existing is not None:
            if (existing["topic"], existing["format"]) != (topic, format):
                raise Conflict("This request ID already belongs to a different draft")
            return _record(_row(db, workspace, channel, existing["id"]))
        draft = db.execute("""INSERT INTO studio_script_drafts
            (workspace_id, channel_id, request_id, topic, format, title, hook, script, outline_json)
            VALUES(?,?,?,?,?,?,?,?,?)""", (workspace, channel, request_id, topic, format,
            template["title"], template["hook"], template["script"],
            json.dumps(template["outline"], ensure_ascii=False))).lastrowid
        _audit(db, workspace, channel, "studio_script_created", draft)
        return _record(_row(db, workspace, channel, draft))


def save(workspace, channel, draft, revision, title, hook, script, outline):
    initialize()
    scope = (workspace, channel, draft)
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = _row(db, *scope)
        if row["state"] != "draft":
            raise Conflict("Approved scripts are locked; create a new draft to make changes")
        same = (row["title"], row["hook"], row["script"], json.loads(row["outline_json"])) == (
            title, hook, script, outline)
        if same and row["revision"] in (revision, revision + 1):
            return _record(row)
        if row["revision"] != revision:
            raise Conflict("This script changed in another tab; reload before saving")
        db.execute("""UPDATE studio_script_drafts SET title=?,hook=?,script=?,outline_json=?,
                      revision=revision+1,updated_at=CURRENT_TIMESTAMP
                      WHERE workspace_id=? AND channel_id=? AND id=?""",
                   (title, hook, script, json.dumps(outline, ensure_ascii=False), *scope))
        _audit(db, workspace, channel, "studio_script_saved", draft)
        return _record(_row(db, *scope))


def approve(workspace, channel, draft, revision):
    initialize()
    scope = (workspace, channel, draft)
    with core.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = _row(db, *scope)
        if row["state"] == "ready_for_studio" and revision in (row["revision"], row["revision"] - 1):
            return _record(row)
        if row["revision"] != revision:
            raise Conflict("This script changed in another tab; reload before approving")
        if "[required:" in " ".join((row["script"], row["hook"], row["title"], row["outline_json"])).casefold():
            raise Conflict("Replace the template's required placeholders before approving")
        db.execute("""UPDATE studio_script_drafts SET state='ready_for_studio', revision=revision+1,
                      approved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
                      WHERE workspace_id=? AND channel_id=? AND id=?""", scope)
        _audit(db, workspace, channel, "studio_script_approved", draft)
        return _record(_row(db, *scope))
