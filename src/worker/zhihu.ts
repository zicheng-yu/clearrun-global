/**
 * Zhihu Open Platform HTTP Client for Cloudflare Workers.
 * Protocol verified against official `zhihu-cli` Skill v0.7.5 (`references/http-api.md`):
 *   - Auth headers: `Authorization: Bearer <ZHIHU_ACCESS_SECRET>` + `X-Request-Timestamp: <unix_seconds>`
 *   - Never logs or leaks the Access Secret in errors or payloads.
 *   - Never auto-retries stateful/costly Zhida POST calls.
 */
import type {
	ZhidaModel,
	ZhihuContentItem,
	ZhihuHotItem,
	ZhihuKnowledgeBase,
	ZhihuKnowledgeHit,
	ZhihuKnowledgeSearchRequest,
	ZhihuQuotaItem,
} from "../shared/zhihu.ts";

export const ZHIHU_OPEN_BASE = "https://developer.zhihu.com";

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class ZhihuApiError extends Error {
	readonly status: number;
	readonly code?: number;

	constructor(status: number, message: string, code?: number) {
		super(message);
		this.name = "ZhihuApiError";
		this.status = status;
		this.code = code;
	}

	get isRateLimited(): boolean {
		return this.code === 30001 || this.status === 429;
	}

	get isAuthError(): boolean {
		return this.code === 20001 || this.status === 401 || this.status === 403;
	}
}

interface RawSearchItem {
	Title?: string;
	ContentType?: string;
	ContentID?: string;
	ContentText?: string;
	Url?: string;
	CommentCount?: number;
	VoteUpCount?: number;
	AuthorName?: string;
	AuthorAvatar?: string;
	AuthorBadgeText?: string;
	EditTime?: number;
	CommentInfoList?: Array<{ Content?: string }>;
	AuthorityLevel?: string;
}

interface ZhihuEnvelope<T> {
	Code?: number;
	Message?: string;
	Data?: T;
}

function authHeaders(secret: string, nowSec = Math.floor(Date.now() / 1000)): Record<string, string> {
	return {
		Authorization: `Bearer ${secret}`,
		"X-Request-Timestamp": String(nowSec),
		"Content-Type": "application/json",
	};
}

function stripHighlightTags(raw: string | undefined): string {
	if (!raw) return "";
	return raw.replace(/<\/?em>/gi, "").replace(/\s+/g, " ").trim();
}

function normalizeSearchItem(raw: RawSearchItem, origin: "zhihu" | "global"): ZhihuContentItem {
	return {
		title: stripHighlightTags(raw.Title) || "未命名条目",
		contentType: raw.ContentType || (origin === "zhihu" ? "Answer" : "WebPage"),
		contentId: String(raw.ContentID ?? ""),
		excerpt: stripHighlightTags(raw.ContentText).slice(0, 420),
		url: raw.Url || "",
		voteUpCount: typeof raw.VoteUpCount === "number" ? raw.VoteUpCount : 0,
		commentCount: typeof raw.CommentCount === "number" ? raw.CommentCount : 0,
		authorName: raw.AuthorName || (origin === "zhihu" ? "知乎用户" : "公开来源"),
		...(raw.AuthorAvatar ? { authorAvatar: raw.AuthorAvatar } : {}),
		...(raw.AuthorBadgeText ? { authorBadgeText: raw.AuthorBadgeText } : {}),
		...(typeof raw.EditTime === "number" ? { editTime: raw.EditTime } : {}),
		comments: Array.isArray(raw.CommentInfoList)
			? raw.CommentInfoList.map((c) => stripHighlightTags(c?.Content)).filter(Boolean).slice(0, 2)
			: [],
		...(raw.AuthorityLevel ? { authorityLevel: String(raw.AuthorityLevel) } : {}),
		origin,
	};
}

async function getEnvelope<T>(path: string, params: URLSearchParams, secret: string, fetcher: FetchLike = fetch, nowSec?: number): Promise<T> {
	const url = `${ZHIHU_OPEN_BASE}${path}${params.toString() ? "?" + params.toString() : ""}`;
	const response = await fetcher(url, {
		method: "GET",
		headers: authHeaders(secret, nowSec),
	});
	const body = (await response.json().catch(() => undefined)) as ZhihuEnvelope<T> | undefined;
	if (!response.ok) {
		throw new ZhihuApiError(response.status, body?.Message || `Zhihu API HTTP ${response.status}`, body?.Code);
	}
	if (!body || (typeof body.Code === "number" && body.Code !== 0)) {
		throw new ZhihuApiError(response.status, body?.Message || "Zhihu API returned an error", body?.Code);
	}
	if (body.Data === undefined) {
		throw new ZhihuApiError(502, "Zhihu API returned empty Data");
	}
	return body.Data;
}

/** GET /api/v1/content/zhihu_search */
export async function zhihuSearch(
	secret: string,
	query: string,
	count = 5,
	fetcher: FetchLike = fetch,
	nowSec?: number,
): Promise<ZhihuContentItem[]> {
	const params = new URLSearchParams({ Query: query, Count: String(Math.max(1, Math.min(10, count))) });
	const data = await getEnvelope<{ Items?: RawSearchItem[] }>("/api/v1/content/zhihu_search", params, secret, fetcher, nowSec);
	return (data.Items ?? []).map((item) => normalizeSearchItem(item, "zhihu")).filter((item) => Boolean(item.url || item.excerpt));
}

/** GET /api/v1/content/global_search */
export async function globalSearch(
	secret: string,
	query: string,
	options: { count?: number; searchDb?: "all" | "realtime" | "static"; filter?: string } = {},
	fetcher: FetchLike = fetch,
	nowSec?: number,
): Promise<ZhihuContentItem[]> {
	const params = new URLSearchParams({
		Query: query,
		Count: String(Math.max(1, Math.min(20, options.count ?? 5))),
	});
	if (options.searchDb) params.set("SearchDB", options.searchDb);
	if (options.filter) params.set("Filter", options.filter);
	const data = await getEnvelope<{ Items?: RawSearchItem[] }>("/api/v1/content/global_search", params, secret, fetcher, nowSec);
	return (data.Items ?? []).map((item) => normalizeSearchItem(item, "global")).filter((item) => Boolean(item.url || item.excerpt));
}

/** GET /api/v1/content/hot_list */
export async function hotList(secret: string, limit = 20, fetcher: FetchLike = fetch, nowSec?: number): Promise<ZhihuHotItem[]> {
	const params = new URLSearchParams({ Limit: String(Math.max(1, Math.min(30, limit))) });
	const data = await getEnvelope<{
		Items?: Array<{ Title?: string; Url?: string; ThumbnailUrl?: string; Summary?: string }>;
	}>("/api/v1/content/hot_list", params, secret, fetcher, nowSec);
	return (data.Items ?? [])
		.filter((item) => Boolean(item.Title && item.Url))
		.map((item) => ({
			title: item.Title ?? "",
			url: item.Url ?? "",
			thumbnailUrl: item.ThumbnailUrl ?? "",
			summary: item.Summary ?? "",
		}));
}

/** GET /api/v1/quota (does not consume business quotas) */
export async function queryQuota(secret: string, apiIds?: string[], fetcher: FetchLike = fetch, nowSec?: number): Promise<ZhihuQuotaItem[]> {
	const params = new URLSearchParams();
	if (apiIds?.length) params.set("APIIDs", apiIds.join(","));
	const data = await getEnvelope<
		Array<{ APIID?: string; APIName?: string; TotalQuota?: number; TotalUsed?: number; RemainingQuota?: number }>
	>("/api/v1/quota", params, secret, fetcher, nowSec);
	return (Array.isArray(data) ? data : []).map((row) => ({
		apiId: String(row.APIID ?? ""),
		apiName: String(row.APIName ?? row.APIID ?? ""),
		totalQuota: Number(row.TotalQuota ?? 0),
		totalUsed: Number(row.TotalUsed ?? 0),
		remainingQuota: Number(row.RemainingQuota ?? 0),
	}));
}

export interface ZhidaMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

/**
 * POST https://developer.zhihu.com/v1/chat/completions (`stream: true`).
 * Does NOT retry on failure per official Zhihu Skill spec.
 */
export async function zhidaStream(
	secret: string,
	request: { model: ZhidaModel; messages: ZhidaMessage[] },
	fetcher: FetchLike = fetch,
	nowSec?: number,
): Promise<Response> {
	const response = await fetcher(`${ZHIHU_OPEN_BASE}/v1/chat/completions`, {
		method: "POST",
		headers: authHeaders(secret, nowSec),
		body: JSON.stringify({
			model: request.model,
			messages: request.messages,
			stream: true,
		}),
	});
	if (!response.ok) {
		const err = (await response.json().catch(() => undefined)) as { error?: { message?: string; code?: string } } | undefined;
		throw new ZhihuApiError(response.status, err?.error?.message || `Zhida HTTP ${response.status}`);
	}
	return response;
}

/** POST https://developer.zhihu.com/v1/chat/completions (`stream: false`). */
export async function zhidaComplete(
	secret: string,
	request: { model: ZhidaModel; messages: ZhidaMessage[] },
	fetcher: FetchLike = fetch,
	nowSec?: number,
): Promise<{ content: string; reasoning?: string; model: string }> {
	const response = await fetcher(`${ZHIHU_OPEN_BASE}/v1/chat/completions`, {
		method: "POST",
		headers: authHeaders(secret, nowSec),
		body: JSON.stringify({
			model: request.model,
			messages: request.messages,
			stream: false,
		}),
	});
	const data = (await response.json().catch(() => undefined)) as
		| {
				model?: string;
				choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
				error?: { message?: string };
		  }
		| undefined;
	if (!response.ok || data?.error) {
		throw new ZhihuApiError(response.status, data?.error?.message || `Zhida HTTP ${response.status}`);
	}
	const message = data?.choices?.[0]?.message;
	if (!message?.content) {
		throw new ZhihuApiError(502, "Zhida returned an empty completion");
	}
	return {
		content: message.content,
		...(message.reasoning_content ? { reasoning: message.reasoning_content } : {}),
		model: data?.model || request.model,
	};
}

/**
 * GET /api/v1/knowledge/bases?Scope=all|created|subscribed
 * Preserves KnowledgeBaseID as a decimal string per official Zhihu Knowledge API contract.
 */
export async function listKnowledgeBases(
	secret: string,
	scope: "all" | "created" | "subscribed" = "all",
	fetcher: FetchLike = fetch,
	nowSec?: number,
): Promise<ZhihuKnowledgeBase[]> {
	const params = new URLSearchParams({ Scope: scope });
	const data = await getEnvelope<{
		Items?: Array<{
			KnowledgeBaseID?: string | number;
			Name?: string;
			Relation?: string;
			IsDefault?: boolean;
			Visibility?: string;
			ContentCount?: number;
			UpdatedAt?: string;
			Description?: string;
		}>;
	}>("/api/v1/knowledge/bases", params, secret, fetcher, nowSec);
	const items = Array.isArray(data?.Items) ? data.Items : [];
	return items
		.map((item) => ({
			knowledgeBaseId: String(item.KnowledgeBaseID ?? ""),
			name: String(item.Name ?? "未命名知识库"),
			relation: String(item.Relation ?? "created"),
			isDefault: Boolean(item.IsDefault),
			visibility: String(item.Visibility ?? "private"),
			contentCount: Number(item.ContentCount ?? 0),
			...(item.UpdatedAt ? { updatedAt: String(item.UpdatedAt) } : {}),
			...(item.Description ? { description: String(item.Description) } : {}),
		}))
		.filter((item) => Boolean(item.knowledgeBaseId));
}

/**
 * POST /api/v1/knowledge/search
 * Sends KnowledgeBaseIDs (decimal strings) and/or RecallScopes (`personal` | `subscription` | `public`),
 * preserving ordered `Content` chunk arrays (`string[]`) without lossy concatenation.
 */
export async function searchKnowledgeBase(
	secret: string,
	request: ZhihuKnowledgeSearchRequest,
	fetcher: FetchLike = fetch,
	nowSec?: number,
): Promise<ZhihuKnowledgeHit[]> {
	const limit = Math.max(1, Math.min(10, request.limit ?? 5));
	const body: Record<string, unknown> = {
		Query: request.query.trim().slice(0, 200),
		Limit: limit,
	};
	if (request.knowledgeBaseIds?.length) body.KnowledgeBaseIDs = request.knowledgeBaseIds;
	if (request.recallScopes?.length) body.RecallScopes = request.recallScopes;
	if (!body.KnowledgeBaseIDs && !body.RecallScopes) body.RecallScopes = ["personal"];

	const response = await fetcher(`${ZHIHU_OPEN_BASE}/api/v1/knowledge/search`, {
		method: "POST",
		headers: authHeaders(secret, nowSec),
		body: JSON.stringify(body),
	});
	const envelope = (await response.json().catch(() => undefined)) as
		| ZhihuEnvelope<{
				Items?: Array<{
					RecallContentID?: string | number;
					KnowledgeBaseID?: string | number;
					Title?: string;
					Content?: unknown;
					OriginUrl?: string;
				}>;
		  }>
		| undefined;
	if (!response.ok) {
		throw new ZhihuApiError(response.status, envelope?.Message || `Zhihu Knowledge HTTP ${response.status}`, envelope?.Code);
	}
	if (!envelope || typeof envelope.Code !== "number") {
		throw new ZhihuApiError(502, "Unexpected Zhihu Knowledge response format");
	}
	if (envelope.Code !== 0) {
		throw new ZhihuApiError(
			envelope.Code === 30001 ? 429 : envelope.Code === 20001 ? 401 : envelope.Code === 40004 ? 404 : 502,
			envelope.Message || `Zhihu Knowledge API error ${envelope.Code}`,
			envelope.Code,
		);
	}
	const rawItems = Array.isArray(envelope.Data?.Items) ? envelope.Data.Items : [];
	return rawItems.map((item) => {
		const chunks = Array.isArray(item.Content)
			? item.Content.filter((c): c is string => typeof c === "string" && Boolean(c.trim())).map((c) => stripHighlightTags(c))
			: typeof item.Content === "string" && item.Content.trim()
				? [stripHighlightTags(item.Content)]
				: [];
		return {
			recallContentId: String(item.RecallContentID ?? ""),
			...(item.KnowledgeBaseID ? { knowledgeBaseId: String(item.KnowledgeBaseID) } : {}),
			title: stripHighlightTags(item.Title) || "知识库命中片段",
			content: chunks,
			...(item.OriginUrl ? { originUrl: String(item.OriginUrl) } : {}),
		};
	});
}
