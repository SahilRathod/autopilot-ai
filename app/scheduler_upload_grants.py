"""Local, non-secret authorization generation for future Scheduler claims only."""
from app import platform_core as core, youtube_connection as yt


def initialize():
    yt.initialize()
    with core.connect() as db:
        db.executescript("""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS scheduler_upload_grants (
                local_channel_id INTEGER PRIMARY KEY,
                generation TEXT NOT NULL
            );
            CREATE TRIGGER IF NOT EXISTS scheduler_upload_grant_insert AFTER INSERT ON youtube_links
            BEGIN
                INSERT OR REPLACE INTO scheduler_upload_grants VALUES (NEW.local_channel_id, lower(hex(randomblob(16))));
            END;
            CREATE TRIGGER IF NOT EXISTS scheduler_upload_grant_update
            AFTER UPDATE OF client_id, remote_channel_id, encrypted_refresh, upload_authorized ON youtube_links
            BEGIN
                INSERT OR REPLACE INTO scheduler_upload_grants VALUES (NEW.local_channel_id, lower(hex(randomblob(16))));
            END;
            CREATE TRIGGER IF NOT EXISTS scheduler_upload_grant_delete AFTER DELETE ON youtube_links
            BEGIN
                DELETE FROM scheduler_upload_grants WHERE local_channel_id=OLD.local_channel_id;
            END;
            INSERT OR IGNORE INTO scheduler_upload_grants
                SELECT local_channel_id, lower(hex(randomblob(16))) FROM youtube_links;
            COMMIT;
        """)


def claimed_link(db, row):
    """Return (claimed, authorized link); existing unclaimed uploads are unaffected."""
    if not db.execute("""SELECT 1 FROM sqlite_master WHERE type='table'
                         AND name='scheduler_private_claims'""").fetchone():
        return False, None
    claim=db.execute("SELECT * FROM scheduler_private_claims WHERE job_id=?", (row["job_id"],)).fetchone()
    if not claim:
        return False, None
    # Claims created by the earlier prototype lack a grant pin; never execute them.
    if ("grant_generation" not in claim.keys() or not claim["grant_generation"]
            or not db.execute("""SELECT 1 FROM sqlite_master WHERE type='table'
                                 AND name='scheduler_upload_grants'""").fetchone()):
        return True, None
    link=db.execute("""SELECT l.* FROM youtube_links l JOIN scheduler_upload_grants g
        USING (local_channel_id) WHERE l.local_channel_id=? AND l.workspace_id=?
        AND l.remote_channel_id=? AND l.upload_authorized=1 AND g.generation=?""",
        (row["channel_id"], row["workspace_id"], row["remote_channel_id"], claim["grant_generation"])).fetchone()
    return True, link
