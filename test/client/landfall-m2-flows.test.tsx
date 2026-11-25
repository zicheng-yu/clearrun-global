// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.tsx";
import { MaterialImport } from "../../src/client/MaterialImport.tsx";
import { findDemoCase } from "../../src/shared/demo.ts";
import { knowledge } from "../../src/shared/knowledge.ts";
import { snapshotRewrite } from "../../src/shared/rewrite.ts";
import { snapshotEvidence } from "../../src/shared/zhihu-snapshots.ts";

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
	history.replaceState(null, "", "/");
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Landfall Milestone 2: Beat 1 Baseline, Beat 3 Rewrite/Diff Loop, URL Fetch & Industry Templates", () => {
	it("verifies all 17 knowledge rules and 21 cases are backed by verified sources", () => {
		expect(knowledge.rules.every((r) => r.verified === true)).toBe(true);
		expect(knowledge.cases.every((c) => c.verified === true && c.sources.length > 0)).toBe(true);
		expect(knowledge.rules.every((r) => r.cases.length > 0)).toBe(true);
	});

	it("completes Beat 3 rewrite -> Diff -> adopt & auto-rescan loop and Beat 1 Baseline Compare dialog", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				if (url.includes("/api/health")) {
					return json({ name: "Landfall", scan: "offline", zhihu: { mode: "snapshot" }, oauth: { configured: false } });
				}
				if (url.includes("/api/auth/zhihu/me")) {
					return json({ configured: false, authenticated: false });
				}
				if (url.includes("/api/scan")) {
					const body = JSON.parse(String(init?.body ?? "{}")) as { demo?: { caseId?: string; variant?: string } };
					const demo = findDemoCase(body.demo?.caseId ?? "us-copy");
					const variant = body.demo?.variant === "localized" ? demo?.localized : demo?.original;
					return json({ signals: variant?.signals ?? [], source: "offline" });
				}
				if (url.includes("/api/zhihu/evidence")) {
					return json(snapshotEvidence("US", ["claim.absolute_accuracy"], "unconfigured"));
				}
				if (url.includes("/api/rewrite")) {
					const req = JSON.parse(String(init?.body ?? "{}"));
					return json(snapshotRewrite(req, "unconfigured"));
				}
				return json({ error: "not_found" }, 404);
			}),
		);

		render(<App />);

		// Greater Bay Area 3-industry template switcher on WorkflowView
		const tabs = screen.getByRole("group", { name: "大湾区出海行业模板" });
		fireEvent.click(within(tabs).getByRole("button", { name: /AI \/ SaaS/ }));
		expect(screen.getByText(/AI \/ SaaS 产品进军北美与韩国市场/)).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "打开美国 AI 宣称文案案例" }));

		// Beat 1: Baseline Compare dialog
		const baselineBtn = await screen.findByRole("button", { name: "对照：直接问通用大模型" });
		fireEvent.click(baselineBtn);
		const dialog = await screen.findByRole("dialog", { name: /对照：直接问通用大模型/ });
		expect(dialog.textContent).toContain("直接问通用大模型（无工具基线）");
		expect(dialog.textContent).toContain("FTC Operation AI Comply");
		fireEvent.click(within(dialog).getByRole("button", { name: "关闭对话框" }));

		// Beat 3: Generate rewrite + line-level Diff + Adopt & auto-rescan
		const rewritePanel = screen.getByRole("region", { name: "合规改写与 Diff 复检" });
		fireEvent.click(within(rewritePanel).getByRole("button", { name: "生成合规改写与 Diff" }));
		const diffView = await within(rewritePanel).findByRole("region", { name: "发布文案逐行差异" });
		expect(diffView.textContent).toContain("100% accurate");
		expect(diffView.textContent).toContain("92% task success");

		fireEvent.click(within(rewritePanel).getByRole("button", { name: /采纳改写并自动复检/ }));

		// Verify score jumped to 100 and resolved issues banner appeared
		expect(await screen.findByText(/对照原版，4 项风险在本版未再命中/)).toBeTruthy();
		expect(document.querySelector(".score-number strong")?.textContent).toBe("100");
		expect(screen.getByText(/已采纳改写并完成离线文本复核/)).toBeTruthy();
	});

	it("extracts public landing page copy and privacy notes via POST /api/fetch-url in MaterialImport", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				if (String(input).includes("/api/fetch-url")) {
					return json({
						url: "https://lumaring.example.jp/",
						finalUrl: "https://lumaring.example.jp/",
						title: "LumaRing JP",
						description: "Smart ring",
						copy: "顧客満足度 No.1！通常価格 ¥29,800 → 今だけ ¥9,800。",
						page: "抓取来源：https://lumaring.example.jp/\n检测到隐私/法务链接（1 处）：https://lumaring.example.jp/privacy",
						language: "ja",
						privacyLinks: ["https://lumaring.example.jp/privacy"],
						warnings: [],
					});
				}
				return json({ error: "not_found" }, 404);
			}),
		);

		render(
			<MaterialImport
				market="JP"
				mode="offline"
				demoId="jp-hardware"
				onDemo={() => undefined}
				onClose={() => undefined}
				onResult={() => undefined}
			/>,
		);
		const urlBox = screen.getByPlaceholderText("https://example.com/product-launch");
		fireEvent.change(urlBox, { target: { value: "https://lumaring.example.jp/" } });
		fireEvent.click(screen.getByRole("button", { name: "抓取页面" }));

		expect(await screen.findByText(/已抽取「LumaRing JP」首屏文案与落地页备注/)).toBeTruthy();
		expect((screen.getByPlaceholderText("粘贴广告语或发布稿") as HTMLTextAreaElement).value).toContain("顧客満足度 No.1");
	});
});
