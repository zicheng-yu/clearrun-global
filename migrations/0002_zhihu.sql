-- Landfall Zhihu Open Platform cache, OAuth sessions, and per-user scan history.
-- Apply only to the dedicated Landfall D1 database (never legacy ClearRun databases).
CREATE TABLE IF NOT EXISTS zhihu_cache (cache_key TEXT PRIMARY KEY, endpoint TEXT NOT NULL, payload TEXT NOT NULL, fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_sessions (session_id TEXT PRIMARY KEY, zhihu_uid TEXT NOT NULL, profile_json TEXT NOT NULL, access_token TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS scan_history (id TEXT PRIMARY KEY, zhihu_uid TEXT NOT NULL, title TEXT NOT NULL, market TEXT NOT NULL, summary_json TEXT NOT NULL, created_at INTEGER NOT NULL);
