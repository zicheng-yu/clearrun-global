import { describe, expect, it, vi } from "vitest";
import type { DetectedSignal } from "../../src/shared/api.ts";
import { diffLines, recheckSignalsAfterTextRewrite, snapshotRewrite } from "../../src/shared/rewrite.ts";
import { createApi } from "../../src/worker/index.ts";

describe("diffLines & offline text recheck", () => {
	it("computes minimal line-level additions and deletions", () => {
		const diff = diffLines("Line A\n100% accurate.\nLine C", "Line A\n92% task success on benchmark.\nLine C");
		expect(diff).toEqual([
			{ kind: "same", text: "Line A" },
			{ kind: "del", text: "100% accurate." },
			{ kind: "add", text: "92% task success on benchmark." },
			{ kind: "same", text: "Line C" },
		]);
	});

	it("clears eliminated text/page signals while preserving visual image signals", () => {
		const signals: DetectedSignal[] = [
			{ signal: "gesture.pinch", asset: "kv", evidence: "捏住机身", box: [0.6, 0.2, 0.2, 0.4], confidence: 0.93 },
			{
				signal: "claim.absolute_accuracy",
				asset: "copy",
				evidence: "100% accurate. Never hallucinates.",
				quotes: ["100% accurate. Never hallucinates."],
				confidence: 0.95,
			},
			{
				signal: "claim.ai_testimonial",
				asset: "page",
				evidence: "推荐语由 AI 生成",
				quotes: ["用户推荐语由 AI 生成"],
				confidence: 0.95,
			},
		];
		const remaining = recheckSignalsAfterTextRewrite(
			signals,
			"92% task success on our public benchmark.",
			"推荐语全部来自真实付费客户。",
			new Set(["copy", "page"]),
		);
		expect(remaining).toHaveLength(1);
		expect(remaining[0]?.signal).toBe("gesture.pinch");
	});
});

describe("POST /api/rewrite", () => {
	it("returns honest snapshot rewrite for Beat 2 Japan hardware when no key is configured", async () => {
		const api = createApi();
		const res = await api.request(
			"/api/rewrite",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					market: "JP",
					industry: "hardware",
					title: "LumaRing",
					copy: "顧客満足度 No.1！通常価格 ¥29,800 → 今だけ ¥9,800。\n着けるだけで不眠症を改善し、睡眠時無呼吸も自動ケア。",
					page: "未取得医疗器械认证",
				}),
			},
			{ SCAN_MODE: "mock" } as Env,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { source: string; copy: string; changes: Array<{ ruleRef?: string }> };
		expect(body.source).toBe("snapshot");
		expect(body.copy).toContain("医療機器ではありません");
		expect(body.copy).not.toContain("不眠症を改善");
		expect(body.changes.length).toBeGreaterThanOrEqual(3);
	});

	it("uses live Zhida fast model when ZHIHU_ACCESS_SECRET is configured", async () => {
		const fetcher = vi.fn(async (input: RequestInfo | URL) => {
			expect(String(input)).toBe("https://developer.zhihu.com/v1/chat/completions");
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									copy: "Give your team back 10 hours a week. Verified 92% benchmark success.",
									page: "Verified customer quotes with written consent.",
									changes: [
										{
											before: "100% accurate",
											after: "Verified 92% benchmark success",
											reason: "Remove unsubstantiated absolute accuracy claim",
											ruleRef: "US-L01",
										},
									],
									notes: ["Live Zhida rewrite applied."],
								}),
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});
		const api = createApi(fetcher);
		const res = await api.request(
			"/api/rewrite",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					market: "US",
					title: "Mira Launch",
					copy: "100% accurate",
					l1RuleIds: ["US-L01"],
				}),
			},
			{ SCAN_MODE: "live", ZHIHU_ACCESS_SECRET: "test-secret" } as Env,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { source: string; model?: string; copy: string; changes: Array<{ ruleRef?: string }> };
		expect(body.source).toBe("zhida");
		expect(body.model).toBe("zhida-fast-1p5");
		expect(body.copy).toContain("92% benchmark success");
		expect(body.changes[0]?.ruleRef).toBe("US-L01");
	});

	it("rewrites US demo copy deterministically in snapshot mode", () => {
		const out = snapshotRewrite({
			market: "US",
			title: "产品发布文案",
			copy: "Fire your assistant. Hire Mira.\n100% accurate. Never hallucinates.",
			page: "首屏的三条用户推荐语由 AI 生成，用来“示意效果”，不是真实用户。",
			l1RuleIds: ["US-M01", "US-L01", "US-L02"],
		});
		expect(out.copy).not.toContain("Fire your assistant");
		expect(out.copy).not.toContain("100% accurate");
		expect(out.page).toContain("真实付费客户");
		expect(out.changes.length).toBeGreaterThanOrEqual(3);
	});
});
