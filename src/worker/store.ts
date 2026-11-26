/** D1 storage for LLM spend ledger, Zhihu API TTL cache, OAuth sessions, and user scan history. */
import { LLM_SPEND_SCHEMA, OAUTH_SESSIONS_SCHEMA, SCAN_HISTORY_SCHEMA, ZHIHU_CACHE_SCHEMA } from "../shared/ledger.ts";

const SCHEMA = [LLM_SPEND_SCHEMA, ZHIHU_CACHE_SCHEMA, OAUTH_SESSIONS_SCHEMA, SCAN_HISTORY_SCHEMA];

/** Keyed per D1 instance so isolated test mocks do not share readiness state. */
const readyByDb = new WeakMap<D1Database, Promise<void>>();

/** Creates tables once per D1 binding instance. */
export function ensureSchema(db: D1Database): Promise<void> {
	let pending = readyByDb.get(db);
	if (!pending) {
		pending = db.batch(SCHEMA.map((sql) => db.prepare(sql))).then(() => undefined);
		readyByDb.set(db, pending);
	}
	return pending;
}

export const dayKey = (now = new Date()) => now.toISOString().slice(0, 10);

export async function llmSpend(db: D1Database): Promise<{ today: number; total: number }> {
	await ensureSchema(db);
	const row = await db
		.prepare("SELECT (SELECT cost_usd FROM llm_spend WHERE day = ?1) AS today, (SELECT SUM(cost_usd) FROM llm_spend) AS total")
		.bind(dayKey())
		.first<{ today: number | null; total: number | null }>();
	return { today: row?.today ?? 0, total: row?.total ?? 0 };
}

export async function recordLlmSpend(db: D1Database, costUsd: number, tokens: number): Promise<void> {
	await ensureSchema(db);
	await db
		.prepare(
			`INSERT INTO llm_spend (day, cost_usd, calls, tokens) VALUES (?1, ?2, 1, ?3)
			 ON CONFLICT(day) DO UPDATE SET cost_usd = cost_usd + ?2, calls = calls + 1, tokens = tokens + ?3`,
		)
		.bind(dayKey(), costUsd, tokens)
		.run();
}

export async function getCachedJson<T>(db: D1Database, cacheKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<{ data: T; fetchedAt: number } | undefined> {
	await ensureSchema(db);
	const row = await db
		.prepare("SELECT payload, fetched_at, expires_at FROM zhihu_cache WHERE cache_key = ?1")
		.bind(cacheKey)
		.first<{ payload: string; fetched_at: number; expires_at: number }>();
	if (!row || row.expires_at <= nowSec) return undefined;
	try {
		return { data: JSON.parse(row.payload) as T, fetchedAt: row.fetched_at };
	} catch {
		return undefined;
	}
}

export async function setCachedJson(
	db: D1Database,
	cacheKey: string,
	endpoint: string,
	payload: unknown,
	ttlSec: number,
	nowSec = Math.floor(Date.now() / 1000),
): Promise<void> {
	await ensureSchema(db);
	await db
		.prepare(
			`INSERT INTO zhihu_cache (cache_key, endpoint, payload, fetched_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)
			 ON CONFLICT(cache_key) DO UPDATE SET endpoint = ?2, payload = ?3, fetched_at = ?4, expires_at = ?5`,
		)
		.bind(cacheKey, endpoint, JSON.stringify(payload), nowSec, nowSec + ttlSec)
		.run();
}

export interface StoredOAuthSession {
	sessionId: string;
	zhihuUid: string;
	profileJson: string;
	accessToken: string;
	expiresAt: number;
	createdAt: number;
}

export async function saveOAuthSession(db: D1Database, session: StoredOAuthSession): Promise<void> {
	await ensureSchema(db);
	await db
		.prepare(
			`INSERT INTO oauth_sessions (session_id, zhihu_uid, profile_json, access_token, expires_at, created_at)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
			 ON CONFLICT(session_id) DO UPDATE SET zhihu_uid = ?2, profile_json = ?3, access_token = ?4, expires_at = ?5, created_at = ?6`,
		)
		.bind(session.sessionId, session.zhihuUid, session.profileJson, session.accessToken, session.expiresAt, session.createdAt)
		.run();
}

export async function getOAuthSession(db: D1Database, sessionId: string, nowSec = Math.floor(Date.now() / 1000)): Promise<StoredOAuthSession | undefined> {
	await ensureSchema(db);
	const row = await db
		.prepare("SELECT session_id, zhihu_uid, profile_json, access_token, expires_at, created_at FROM oauth_sessions WHERE session_id = ?1")
		.bind(sessionId)
		.first<{
			session_id: string;
			zhihu_uid: string;
			profile_json: string;
			access_token: string;
			expires_at: number;
			created_at: number;
		}>();
	if (!row) return undefined;
	if (row.expires_at <= nowSec) {
		await deleteOAuthSession(db, sessionId);
		return undefined;
	}
	return {
		sessionId: row.session_id,
		zhihuUid: row.zhihu_uid,
		profileJson: row.profile_json,
		accessToken: row.access_token,
		expiresAt: row.expires_at,
		createdAt: row.created_at,
	};
}

export async function deleteOAuthSession(db: D1Database, sessionId: string): Promise<void> {
	await ensureSchema(db);
	await db.prepare("DELETE FROM oauth_sessions WHERE session_id = ?1").bind(sessionId).run();
}

export interface StoredScanHistory {
	id: string;
	zhihuUid: string;
	title: string;
	market: string;
	summaryJson: string;
	createdAt: number;
}

export async function saveScanHistory(db: D1Database, item: StoredScanHistory): Promise<void> {
	await ensureSchema(db);
	await db
		.prepare("INSERT INTO scan_history (id, zhihu_uid, title, market, summary_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
		.bind(item.id, item.zhihuUid, item.title, item.market, item.summaryJson, item.createdAt)
		.run();
}

export async function listScanHistory(db: D1Database, zhihuUid: string, limit = 10): Promise<StoredScanHistory[]> {
	await ensureSchema(db);
	const { results } = await db
		.prepare("SELECT id, zhihu_uid, title, market, summary_json, created_at FROM scan_history WHERE zhihu_uid = ?1 ORDER BY created_at DESC LIMIT ?2")
		.bind(zhihuUid, Math.max(1, Math.min(20, limit)))
		.all<{
			id: string;
			zhihu_uid: string;
			title: string;
			market: string;
			summary_json: string;
			created_at: number;
		}>();
	return (results ?? []).map((row) => ({
		id: row.id,
		zhihuUid: row.zhihu_uid,
		title: row.title,
		market: row.market,
		summaryJson: row.summary_json,
		createdAt: row.created_at,
	}));
}

export async function deleteScanHistory(db: D1Database, id: string, zhihuUid: string): Promise<void> {
	await ensureSchema(db);
	await db.prepare("DELETE FROM scan_history WHERE id = ?1 AND zhihu_uid = ?2").bind(id, zhihuUid).run();
}
