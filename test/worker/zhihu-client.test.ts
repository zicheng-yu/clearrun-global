import { describe, expect, it, vi } from "vitest";
import { createApi } from "../../src/worker/index.ts";
import { globalSearch, hotList, queryQuota, ZhihuApiError, zhihuSearch } from "../../src/worker/zhihu.ts";

/** Lightweight in-memory D1 mock supporting batch, prepare/bind/first/run for zhihu_cache & oauth_sessions tests. */
export function createMockD1(): D1Database {
	const cache = new Map<string, { payload: string; fetched_at: number; expires_at: number }>();
	const sessions = new Map<string, Record<string, unknown>>();
	const spend = { today: 0, total: 0 };

	const makeStmt = (sql: string, bound: unknown[] = []) => ({
		bind(...args: unknown[]) {
			return makeStmt(sql, args);
		},
		async first<T>() {
			if (sql.includes("FROM zhihu_cache")) {
				return (cache.get(String(bound[0])) ?? null) as T | null;
			}
			if (sql.includes("FROM oauth_sessions")) {
				return (sessions.get(String(bound[0])) ?? null) as T | null;
			}
			if (sql.includes("FROM llm_spend")) {
				return { today: spend.today, total: spend.total } as T;
			}
			return null;
		},
		async run() {
			if (sql.includes("INTO zhihu_cache")) {
				cache.set(String(bound[0]), {
					payload: String(bound[2]),
					fetched_at: Number(bound[3]),
					expires_at: Number(bound[4]),
				});
			} else if (sql.includes("INTO oauth_sessions")) {
				sessions.set(String(bound[0]), {
					session_id: String(bound[0]),
					zhihu_uid: String(bound[1]),
					profile_json: String(bound[2]),
					access_token: String(bound[3]),
					expires_at: Number(bound[4]),
					created_at: Number(bound[5]),
				});
			} else if (sql.includes("DELETE FROM oauth_sessions")) {
				sessions.delete(String(bound[0]));
			}
			return { success: true };
		},
		async all() {
			return { results: [] };
		},
	});

	return {
		prepare(sql: string) {
			return makeStmt(sql);
		},
		async batch(stmts: unknown[]) {
			return stmts.map(() => ({ success: true }));
		},
	} as unknown as D1Database;
}

describe("Zhihu Open Platform HTTP client", () => {
	it("sends Bearer Access Secret and Unix timestamp headers and strips <em> tags", async () => {
		const calls: Array<{ url: string; headers: Headers }> = [];
		const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({ url: String(input), headers: new Headers(init?.headers) });
			return new Response(
				JSON.stringify({
					Code: 0,
					Message: "success",
					Data: {
						HasMore: false,
						Items: [
							{
								Title: "日本 <em>景品表示法</em> 实测踩坑",
								ContentType: "Answer",
								ContentID: "9001",
								ContentText: "不要随便写 <em>No.1</em>",
								Url: "https://www.zhihu.com/answer/9001?utm_medium=openapi_platform",
								VoteUpCount: 88,
								CommentCount: 12,
								AuthorName: "跨境老王",
								AuthorBadgeText: "出海营销从业者",
								CommentInfoList: [{ Content: "很有用" }],
								AuthorityLevel: "3",
							},
						],
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const items = await zhihuSearch("top-secret-value", "日本 景品表示法", 5, mockFetch, 1770000000);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toContain("/api/v1/content/zhihu_search");
		expect(calls[0]?.headers.get("Authorization")).toBe("Bearer top-secret-value");
		expect(calls[0]?.headers.get("X-Request-Timestamp")).toBe("1770000000");
		expect(items).toHaveLength(1);
		expect(items[0]?.title).toBe("日本 景品表示法 实测踩坑");
		expect(items[0]?.excerpt).toBe("不要随便写 No.1");
		expect(items[0]?.origin).toBe("zhihu");
	});

	it("classifies code 30001 as rate limited and code 20001 as auth error", async () => {
		const rateLimitFetch = vi.fn(async () => new Response(JSON.stringify({ Code: 30001, Message: "rate limited" }), { status: 200 }));
		await expect(globalSearch("sec", "test", { searchDb: "realtime" }, rateLimitFetch)).rejects.toSatisfy(
			(err: unknown) => err instanceof ZhihuApiError && err.isRateLimited,
		);

		const authFetch = vi.fn(async () => new Response(JSON.stringify({ Code: 20001, Message: "invalid secret" }), { status: 200 }));
		await expect(hotList("bad", 10, authFetch)).rejects.toSatisfy((err: unknown) => err instanceof ZhihuApiError && err.isAuthError);
	});

	it("parses quota endpoint without altering remaining numbers", async () => {
		const quotaFetch = vi.fn(async () =>
			new Response(
				JSON.stringify({
					Code: 0,
					Message: "success",
					Data: [{ APIID: "zhihu_search", APIName: "知乎搜索", TotalQuota: 5000, TotalUsed: 12, RemainingQuota: 4988 }],
				}),
				{ status: 200 },
			),
		);
		const quotas = await queryQuota("sec", ["zhihu_search"], quotaFetch, 1770000000);
		expect(quotas).toEqual([{ apiId: "zhihu_search", apiName: "知乎搜索", totalQuota: 5000, totalUsed: 12, remainingQuota: 4988 }]);
	});
});

describe("Landfall Zhihu Worker routes", () => {
	it("returns honest snapshot evidence when ZHIHU_ACCESS_SECRET is absent, and caches live results in D1 when present", async () => {
		const db = createMockD1();
		const upstreamFetch = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("zhihu_search")) {
				return new Response(
					JSON.stringify({
						Code: 0,
						Data: {
							Items: [
								{
									Title: "实测：深圳硬件进日本 Makuake",
									ContentType: "Answer",
									ContentID: "101",
									ContentText: "景品表示法抓 No.1 很严",
									Url: "https://www.zhihu.com/answer/101",
									VoteUpCount: 55,
									CommentCount: 6,
									AuthorName: "深圳硬件PM",
								},
							],
						},
					}),
					{ status: 200 },
				);
			}
			return new Response(
				JSON.stringify({
					Code: 0,
					Data: {
						Items: [
							{
								Title: "CAA Japan Fair Labeling",
								ContentType: "WebPage",
								ContentID: "g1",
								ContentText: "Official guidance",
								Url: "https://www.caa.go.jp/",
								AuthorName: "CAA",
							},
						],
					},
				}),
				{ status: 200 },
			);
		});
		const api = createApi(upstreamFetch);

		// Without key -> snapshot fallback
		const snapResp = await api.request("/api/zhihu/evidence?market=JP", {}, { SCAN_MODE: "live", DB: db });
		expect(snapResp.status).toBe(200);
		const snap = (await snapResp.json()) as { source: string; reason: string; globalItems: Array<{ url: string }> };
		expect(snap.source).toBe("snapshot");
		expect(snap.reason).toBe("unconfigured");
		expect(snap.globalItems.some((item) => item.url.includes("caa.go.jp"))).toBe(true);
		expect(upstreamFetch).not.toHaveBeenCalled();

		// With key -> live call, then D1 cache hit on second call
		const liveEnv = { SCAN_MODE: "live", ZHIHU_ACCESS_SECRET: "live-secret", DB: db };
		const liveResp = await api.request("/api/zhihu/evidence?market=JP", {}, liveEnv);
		const liveBody = (await liveResp.json()) as { source: string; zhihuItems: Array<{ title: string }> };
		expect(liveBody.source).toBe("live");
		expect(liveBody.zhihuItems[0]?.title).toContain("Makuake");
		expect(upstreamFetch).toHaveBeenCalledTimes(2);

		const cachedResp = await api.request("/api/zhihu/evidence?market=JP", {}, liveEnv);
		const cachedBody = (await cachedResp.json()) as { source: string };
		expect(cachedBody.source).toBe("cache");
		expect(upstreamFetch).toHaveBeenCalledTimes(2);
	});

	it("streams Beat 2 Japan hardware SSE snapshot when unconfigured, and exposes Landfall health status", async () => {
		const api = createApi();
		const healthResp = await api.request("/api/health", {}, { SCAN_MODE: "mock" });
		const health = (await healthResp.json()) as { name: string; zhihu?: { mode: string }; oauth?: { configured: boolean } };
		expect(health.name).toBe("Landfall");
		expect(health.zhihu?.mode).toBe("snapshot");
		expect(health.oauth?.configured).toBe(false);

		const auditResp = await api.request(
			"/api/zhihu/audit",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ market: "JP", industry: "hardware", title: "LumaRing 日本详情页", copy: "顧客満足度 No.1" }),
			},
			{ SCAN_MODE: "mock" },
		);
		expect(auditResp.status).toBe(200);
		expect(auditResp.headers.get("content-type")).toContain("text/event-stream");
		const sseText = await auditResp.text();
		expect(sseText).toContain('"source":"snapshot"');
		expect(sseText).toContain("reasoning_content");
		expect(sseText).toContain("景品表示法");
		expect(sseText).toContain("薬機法");
		expect(sseText).toContain("data: [DONE]");
	});
});
