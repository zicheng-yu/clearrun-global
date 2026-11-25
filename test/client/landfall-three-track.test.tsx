// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.tsx";
import { findDemoCase } from "../../src/shared/demo.ts";
import { snapshotAuditParts, snapshotEvidence } from "../../src/shared/zhihu-snapshots.ts";

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function installLandfallFetch(options?: { oauthConfigured?: boolean }) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.includes("/api/health")) {
				return json({
					name: "Landfall",
					scan: "offline",
					zhihu: { mode: "snapshot" },
					oauth: { configured: Boolean(options?.oauthConfigured) },
				});
			}
			if (url.includes("/api/auth/zhihu/me")) {
				return json({ configured: Boolean(options?.oauthConfigured), authenticated: false });
			}
			if (url.includes("/api/zhihu/evidence")) {
				const parsed = new URL(url, "http://localhost");
				const market = (parsed.searchParams.get("market") ?? "JP") as "KR" | "US" | "SG" | "JP";
				return json(snapshotEvidence(market, [], "unconfigured"));
			}
			if (url.includes("/api/zhihu/audit")) {
				const req = JSON.parse(String(init?.body ?? "{}")) as { market: "KR" | "US" | "SG" | "JP"; title: string };
				const parts = snapshotAuditParts(req);
				const encoder = new TextEncoder();
				const stream = new ReadableStream({
					start(controller) {
						controller.enqueue(encoder.encode(`data: ${JSON.stringify({ meta: { source: "snapshot", model: "zhida-thinking-1p5 (snapshot)" } })}\n\n`));
						for (const r of parts.reasoning) {
							controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: r } }] })}\n\n`));
						}
						for (const c of parts.content) {
							controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`));
						}
						controller.enqueue(encoder.encode("data: [DONE]\n\n"));
						controller.close();
					},
				});
				return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
			}
			if (url.includes("/api/zhihu/radar")) {
				return json({
					source: "snapshot",
					reason: "unconfigured",
					items: [
						{
							title: "中国智能硬件出海日本众筹合规讨论",
							url: "https://www.zhihu.com/hot",
							thumbnailUrl: "",
							summary: "热榜演示摘要",
							relevanceTag: "出海合规关注",
						},
					],
				});
			}
			if (url.includes("/api/scan")) {
				const body = JSON.parse(String(init?.body ?? "{}")) as { demo?: { caseId?: string; variant?: string } };
				const demo = findDemoCase(body.demo?.caseId ?? "");
				const variant = body.demo?.variant === "localized" ? demo?.localized : demo?.original;
				return json({ signals: variant?.signals ?? [], source: "offline" });
			}
			return json({ message: "not found" }, 404);
		}),
	);
}

beforeEach(() => {
	history.replaceState(null, "", "/");
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Landfall Beat 2: Japan hardware long-tail audit, Beat 4 radar & optional OAuth", () => {
	it("opens Beat 2 Japan hardware case without fake 100 score, loads Zhihu/CAA/MHLW evidence, and streams Zhida audit", async () => {
		installLandfallFetch({ oauthConfigured: false });
		render(<App />);

		expect(screen.queryByRole("link", { name: "知乎登录" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "日本硬件详情页" }));

		expect(await screen.findByText(/L1 静态规则未覆盖/)).toBeTruthy();
		expect(await screen.findByText(/事例でわかる景品表示法/)).toBeTruthy();
		expect(await screen.findByText(/睡眠ヘルスケアサービスの適正広告自主基準/)).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "启动知乎直答二审" }));
		await waitFor(() => {
			expect(screen.getByText(/发现 3 项静态规则库未覆盖的日本法定合规红线/)).toBeTruthy();
		});
		expect(screen.getByText(/深度思考过程/)).toBeTruthy();
		expect(screen.getByPlaceholderText(/继续追问直答/)).toBeTruthy();
	});

	it("shows optional Zhihu login link when OAuth is configured and renders hot-list radar on LaunchView", async () => {
		installLandfallFetch({ oauthConfigured: true });
		render(<App />);
		const loginLink = await screen.findByRole("link", { name: "知乎登录" });
		expect(loginLink.getAttribute("href")).toBe("/api/auth/zhihu/login");
		expect(screen.getByRole("heading", { name: "出海宣发预检" })).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "发布排期" }));
		expect(await screen.findByText("知乎热榜与实时事件雷达")).toBeTruthy();
		expect(screen.getByText("中国智能硬件出海日本众筹合规讨论")).toBeTruthy();
	});
});
