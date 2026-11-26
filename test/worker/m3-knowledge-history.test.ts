import { describe, expect, it, vi } from "vitest";
import { assess } from "../../src/engine/creative/assess.ts";
import { DEMO_CASES } from "../../src/shared/demo.ts";
import { buildPrecheckReportMarkdown } from "../../src/shared/report.ts";
import { snapshotEvidence } from "../../src/shared/zhihu-snapshots.ts";
import { createApi } from "../../src/worker/index.ts";

function mockD1() {
	const sessions = new Map<string, Record<string, unknown>>();
	const history = new Map<string, Record<string, unknown>>();
	const db = {
		batch: async (stmts: unknown[]) => stmts.map(() => ({ success: true, results: [] })),
		prepare: (sql: string) => ({
			bind: (...args: unknown[]) => ({
				first: async () => {
					if (sql.includes("FROM oauth_sessions")) {
						return sessions.get(String(args[0])) ?? null;
					}
					return null;
				},
				all: async () => {
					if (sql.includes("FROM scan_history")) {
						const uid = String(args[0]);
						const rows = [...history.values()]
							.filter((r) => r.zhihu_uid === uid)
							.sort((a, b) => Number(b.created_at) - Number(a.created_at));
						return { results: rows };
					}
					return { results: [] };
				},
				run: async () => {
					if (sql.includes("INSERT INTO oauth_sessions")) {
						sessions.set(String(args[0]), {
							session_id: args[0],
							zhihu_uid: args[1],
							profile_json: args[2],
							access_token: args[3],
							expires_at: args[4],
							created_at: args[5],
						});
					} else if (sql.includes("INSERT INTO scan_history")) {
						history.set(String(args[0]), {
							id: args[0],
							zhihu_uid: args[1],
							title: args[2],
							market: args[3],
							summary_json: args[4],
							created_at: args[5],
						});
					} else if (sql.includes("DELETE FROM scan_history")) {
						const id = String(args[0]);
						const uid = String(args[1]);
						const row = history.get(id);
						if (row && row.zhihu_uid === uid) history.delete(id);
					}
					return { success: true };
				},
			}),
		}),
	};
	return { db: db as unknown as D1Database, sessions, history };
}

describe("buildPrecheckReportMarkdown", () => {
	it("builds a complete multi-market Markdown report with honest provenance and no-auto-post disclaimer", () => {
		const usDemo = DEMO_CASES[1]!;
		const marketReports = assess(usDemo.original.signals, ["KR", "US", "SG"]).markets;
		const report = marketReports.find((m) => m.market === "US");
		const md = buildPrecheckReportMarkdown({
			title: usDemo.title,
			product: "Mira Agent",
			market: "US",
			industry: "ai",
			source: "fixture",
			copy: "Fire your assistant. 100% accurate.",
			report,
			marketReports,
			evidence: snapshotEvidence("US", ["claim.absolute_accuracy"], "unconfigured"),
			auditAnswer: "建议删除绝对化能力表述并提供公开测试集。",
			auditSource: "snapshot",
			generatedAt: new Date("2026-11-26T00:00:00Z"),
		});
		expect(md).toContain("# Landfall 出海宣发体检单");
		expect(md).toContain("日本 (JP)");
		expect(md).toContain("拒给虚高 100 分");
		expect(md).toContain("US-L01");
		expect(md).toContain("轨道 2｜知乎社区实测与全网实时监管");
		expect(md).toContain("轨道 3｜知乎直答长尾盲区二审");
		expect(md).toContain("不支持自动向知乎发帖");
	});
});

describe("Zhihu Knowledge Base RAG endpoints", () => {
	it("returns honest snapshot fallbacks when ZHIHU_ACCESS_SECRET is unconfigured", async () => {
		const api = createApi();
		const env = { SCAN_MODE: "mock" } as Env;

		const basesRes = await api.request("/api/zhihu/knowledge/bases", {}, env);
		expect(basesRes.status).toBe(200);
		const bases = (await basesRes.json()) as { source: string; items: Array<{ knowledgeBaseId: string }> };
		expect(bases.source).toBe("snapshot");
		expect(bases.items.length).toBeGreaterThan(0);

		const searchRes = await api.request(
			"/api/zhihu/knowledge/search",
			{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "日本 景品表示法" }) },
			env,
		);
		expect(searchRes.status).toBe(200);
		const search = (await searchRes.json()) as { source: string; items: Array<{ content: string[] }> };
		expect(search.source).toBe("snapshot");
		expect(search.items[0]?.content.length).toBeGreaterThanOrEqual(2);
	});

	it("calls official Zhihu Knowledge Base HTTP endpoints with Bearer auth and preserves decimal IDs & chunk arrays", async () => {
		const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const headers = init?.headers as Record<string, string>;
			expect(headers.Authorization).toBe("Bearer kb-secret");
			expect(headers["X-Request-Timestamp"]).toMatch(/^\d+$/);

			if (url.includes("/api/v1/knowledge/bases")) {
				return new Response(
					JSON.stringify({
						Code: 0,
						Message: "success",
						Data: {
							Items: [
								{
									KnowledgeBaseID: "7526139256098382426",
									Name: "海外法务红线库",
									Relation: "created",
									IsDefault: true,
									Visibility: "private",
									ContentCount: 12,
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/v1/knowledge/search")) {
				const sent = JSON.parse(String(init?.body ?? "{}")) as { Query: string; KnowledgeBaseIDs?: string[]; Limit: number };
				expect(sent.Query).toBe("景品表示法");
				expect(sent.KnowledgeBaseIDs).toEqual(["7526139256098382426"]);
				return new Response(
					JSON.stringify({
						Code: 0,
						Message: "success",
						Data: {
							Items: [
								{
									RecallContentID: "9001",
									KnowledgeBaseID: "7526139256098382426",
									Title: "日本市场宣发红线 v2",
									Content: ["chunk 1: 禁用无出处 No.1", "chunk 2: 标注非医疗器械"],
									OriginUrl: "https://example.com/playbook",
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response("not found", { status: 404 });
		});

		const api = createApi(fetcher);
		const env = { SCAN_MODE: "live", ZHIHU_ACCESS_SECRET: "kb-secret" } as Env;

		const basesRes = await api.request("/api/zhihu/knowledge/bases", {}, env);
		const bases = (await basesRes.json()) as { source: string; items: Array<{ knowledgeBaseId: string; name: string }> };
		expect(bases.source).toBe("live");
		expect(bases.items[0]?.knowledgeBaseId).toBe("7526139256098382426");

		const searchRes = await api.request(
			"/api/zhihu/knowledge/search",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ query: "景品表示法", knowledgeBaseIds: ["7526139256098382426"], limit: 5 }),
			},
			env,
		);
		const search = (await searchRes.json()) as { source: string; items: Array<{ content: string[]; title: string }> };
		expect(search.source).toBe("live");
		expect(search.items[0]?.title).toBe("日本市场宣发红线 v2");
		expect(search.items[0]?.content).toEqual(["chunk 1: 禁用无出处 No.1", "chunk 2: 标注非医疗器械"]);
	});
});

describe("Cloud /api/history with Zhihu OAuth sessions", () => {
	it("returns local mode without login wall for anonymous users, and persists/deletes scoped records for logged-in OAuth users", async () => {
		const { db, sessions } = mockD1();
		const now = Math.floor(Date.now() / 1000);
		sessions.set("sid-alice", {
			session_id: "sid-alice",
			zhihu_uid: "900719925474099312",
			profile_json: JSON.stringify({ uid: "900719925474099312", hashId: "h1", fullname: "Alice", headline: "", avatarPath: "", url: "" }),
			access_token: "tok-a",
			expires_at: now + 3600,
			created_at: now,
		});
		sessions.set("sid-bob", {
			session_id: "sid-bob",
			zhihu_uid: "900719925474099999",
			profile_json: JSON.stringify({ uid: "900719925474099999", hashId: "h2", fullname: "Bob", headline: "", avatarPath: "", url: "" }),
			access_token: "tok-b",
			expires_at: now + 3600,
			created_at: now,
		});

		const api = createApi();
		const env = { SCAN_MODE: "mock", DB: db } as Env;

		// Anonymous GET succeeds cleanly (zero login wall)
		const anonGet = await api.request("/api/history", {}, env);
		expect(anonGet.status).toBe(200);
		expect(await anonGet.json()).toEqual({ storage: "local", authenticated: false, items: [] });

		// Anonymous POST returns 401
		const anonPost = await api.request(
			"/api/history",
			{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "t", market: "JP", summary: {} }) },
			env,
		);
		expect(anonPost.status).toBe(401);

		// Alice saves a record
		const saveRes = await api.request(
			"/api/history",
			{
				method: "POST",
				headers: { "Content-Type": "application/json", Cookie: "lf_session=sid-alice" },
				body: JSON.stringify({
					title: "LumaRing 日本详情页",
					market: "JP",
					summary: { market: "JP", findingsCount: 0, ruleIds: [], demoId: "jp-hardware" },
				}),
			},
			env,
		);
		expect(saveRes.status).toBe(201);
		const saved = (await saveRes.json()) as { id: string; title: string };
		expect(saved.title).toBe("LumaRing 日本详情页");

		// Bob cannot delete Alice's record
		await api.request(`/api/history/${saved.id}`, { method: "DELETE", headers: { Cookie: "lf_session=sid-bob" } }, env);
		const aliceList1 = (await (await api.request("/api/history", { headers: { Cookie: "lf_session=sid-alice" } }, env)).json()) as {
			storage: string;
			items: Array<{ id: string }>;
		};
		expect(aliceList1.storage).toBe("cloud");
		expect(aliceList1.items).toHaveLength(1);

		// Alice deletes her own record
		await api.request(`/api/history/${saved.id}`, { method: "DELETE", headers: { Cookie: "lf_session=sid-alice" } }, env);
		const aliceList2 = (await (await api.request("/api/history", { headers: { Cookie: "lf_session=sid-alice" } }, env)).json()) as {
			items: Array<{ id: string }>;
		};
		expect(aliceList2.items).toHaveLength(0);
	});
});
