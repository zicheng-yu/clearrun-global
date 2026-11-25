/** D1 schemas kept identical to migrations/0001_llm_spend.sql and migrations/0002_zhihu.sql. */
export const LLM_SPEND_SCHEMA =
	"CREATE TABLE IF NOT EXISTS llm_spend (day TEXT PRIMARY KEY, cost_usd REAL NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0)";

export const ZHIHU_CACHE_SCHEMA =
	"CREATE TABLE IF NOT EXISTS zhihu_cache (cache_key TEXT PRIMARY KEY, endpoint TEXT NOT NULL, payload TEXT NOT NULL, fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)";

export const OAUTH_SESSIONS_SCHEMA =
	"CREATE TABLE IF NOT EXISTS oauth_sessions (session_id TEXT PRIMARY KEY, zhihu_uid TEXT NOT NULL, profile_json TEXT NOT NULL, access_token TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)";

export const SCAN_HISTORY_SCHEMA =
	"CREATE TABLE IF NOT EXISTS scan_history (id TEXT PRIMARY KEY, zhihu_uid TEXT NOT NULL, title TEXT NOT NULL, market TEXT NOT NULL, summary_json TEXT NOT NULL, created_at INTEGER NOT NULL)";
