// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.tsx";
import { findDemoCase } from "../../src/shared/demo.ts";
import { snapshotEvidence, snapshotKnowledgeBases, snapshotKnowledgeSearch } from "../../src/shared/zhihu-snapshots.ts";

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
	history.replaceState(null, "", "/");
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Landfall Milestone 3: Export Report Card, Scan History & Brand Knowledge Base RAG", () => {
	it("exports a multi-market Markdown report, saves & deletes local history, and queries the brand Knowledge Base drawer", async () => {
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
					const demo = findDemoCase(body.demo?.caseId ?? "jp-hardware");
					const variant = body.demo?.variant === "localized" ? demo?.localized : demo?.original;
					return json({ signals: variant?.signals ?? [], source: "offline" });
				}
				if (url.includes("/api/zhihu/evidence")) {
					return json(snapshotEvidence("JP", [], "unconfigured"));
				}
				if (url.includes("/api/zhihu/knowledge/bases")) {
					return json(snapshotKnowledgeBases("unconfigured"));
				}
				if (url.includes("/api/zhihu/knowledge/search")) {
					const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
					return json(snapshotKnowledgeSearch(body.query ?? "日本 景品表示法", "unconfigured"));
				}
				return json({ error: "not_found" }, 404);
			}),
		);

		render(<App />);

		// Open Beat 2 Japan hardware case
		fireEvent.click(screen.getByRole("button", { name: "日本硬件详情页" }));
		await screen.findByText(/L1 静态规则未覆盖/);

		// 1. Export Markdown report card
		fireEvent.click(screen.getByRole("button", { name: "导出体检单" }));
		const exportDialog = await screen.findByRole("dialog", { name: "导出多市场出海宣发体检单" });
		const mdPreview = within(exportDialog).getByLabelText("Markdown 体检单预览");
		expect(mdPreview.textContent).toContain("Landfall 出海宣发体检单");
		expect(mdPreview.textContent).toContain("日本 (JP)");
		expect(mdPreview.textContent).toContain("不支持自动向知乎发帖");
		fireEvent.click(within(exportDialog).getByRole("button", { name: "关闭对话框" }));

		// 2. Save scan history and open sidebar History dialog
		fireEvent.click(screen.getByRole("button", { name: "保存体检记录" }));
		await screen.findByRole("button", { name: "已保存记录" });

		fireEvent.click(screen.getByRole("button", { name: /体检历史 \(1\)/ }));
		const historyDialog = await screen.findByRole("dialog", { name: "出海预检历史记录" });
		expect(historyDialog.textContent).toContain("本机暂存模式");
		expect(historyDialog.textContent).toContain("深圳智能硬件出海日本详情页");
		fireEvent.click(within(historyDialog).getByRole("button", { name: /删除记录/ }));
		expect(historyDialog.textContent).toContain("还没有保存过预检记录");
		fireEvent.click(within(historyDialog).getByRole("button", { name: "关闭对话框" }));

		// 3. Optional Brand Knowledge Base RAG drawer
		const kbSummary = screen.getByText(/检索团队私有知乎知识库/);
		fireEvent.click(kbSummary);
		fireEvent.click(screen.getByRole("button", { name: "检索私有知识库" }));
		const kbResults = await screen.findByRole("region", { name: "知乎知识库检索命中" });
		expect(kbResults.textContent).toContain("日本众筹与亚马逊广告法内部核对清单");
	});
});
