import { INDUSTRY_LABEL, TARGET_MARKET_LABEL, knowledge, type Industry } from "../shared/knowledge.ts";
import { snapshotRewrite, type RewriteChange, type RewriteRequest, type RewriteResponse } from "../shared/rewrite.ts";
import { chat, type LlmConfig } from "./openrouter.ts";
import { zhidaComplete, ZhihuApiError, type FetchLike, type ZhidaMessage } from "./zhihu.ts";

function buildRewriteMessages(req: RewriteRequest): ZhidaMessage[] {
	const marketName = TARGET_MARKET_LABEL[req.market];
	const industryName = req.industry && req.industry in INDUSTRY_LABEL ? INDUSTRY_LABEL[req.industry as Industry] : "出海产品";
	const ruleDetails = (req.l1RuleIds ?? [])
		.map((id) => knowledge.rules.find((r) => r.id === id))
		.filter((r): r is NonNullable<typeof r> => Boolean(r))
		.map((r) => `- ${r.id}（${r.category}）：${r.looks_for} → 建议：${r.fix}`)
		.join("\n");

	const system = [
		"你是 Landfall 的出海宣发合规改写助手。",
		"请针对目标市场的广告法、文化红线与隐私披露要求，对用户的发布文案和落地页备注做最小必要改写：既消除已识别风险，又保留产品核心卖点与本地自然语感。",
		"必须只输出严格 JSON（不要输出解释前后缀），格式如下：",
		'{"copy":"改写后的完整发布文案","page":"改写后的落地页/资质备注（若原文无备注可省略）","changes":[{"before":"原风险片段","after":"替换后表述","reason":"修改原因","ruleRef":"关联规则或法规"}],"notes":["给团队的补充注意事项"]}',
		"要求：不得编造不存在的认证或第三方调查；无法靠改文案消除的视觉/图片风险请在 notes 中如实提醒。",
	].join("\n");

	const user = [
		`目标市场：${marketName}（${req.market}）`,
		`业务品类：${industryName}`,
		`素材标题：${req.title.slice(0, 120)}`,
		req.copy?.trim() ? `原发布文案：\n${req.copy.trim().slice(0, 2000)}` : "原发布文案：（无）",
		req.page?.trim() ? `原落地页/资质备注：\n${req.page.trim().slice(0, 1500)}` : "",
		ruleDetails ? `已命中的轨道 1 规则：\n${ruleDetails}` : "",
		req.auditSummary?.trim() ? `知乎直答长尾二审摘要：\n${req.auditSummary.trim().slice(0, 1200)}` : "",
		req.instruction?.trim() ? `用户补充改写偏好：${req.instruction.trim().slice(0, 300)}` : "",
	]
		.filter(Boolean)
		.join("\n\n");

	return [
		{ role: "system", content: system },
		{ role: "user", content: user },
	];
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
	const trimmed = raw.trim();
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = fenced?.[1]?.trim() ?? trimmed;
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");
	if (start < 0 || end <= start) return undefined;
	try {
		const parsed = JSON.parse(candidate.slice(start, end + 1));
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}

function normalizeRewritePayload(
	rawText: string,
	req: RewriteRequest,
	source: "zhida" | "openrouter",
	model?: string,
): RewriteResponse | undefined {
	const obj = parseJsonObject(rawText);
	if (!obj) return undefined;
	const copy = typeof obj.copy === "string" && obj.copy.trim() ? obj.copy.trim() : (req.copy ?? "").trim();
	if (!copy) return undefined;
	const page = typeof obj.page === "string" && obj.page.trim() ? obj.page.trim() : req.page?.trim() || undefined;
	const rawChanges = Array.isArray(obj.changes) ? obj.changes : [];
	const changes: RewriteChange[] = rawChanges
		.filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
		.map((c) => ({
			before: String(c.before ?? "").trim(),
			after: String(c.after ?? "").trim(),
			reason: String(c.reason ?? "").trim(),
			...(typeof c.ruleRef === "string" && c.ruleRef.trim() ? { ruleRef: c.ruleRef.trim() } : {}),
		}))
		.filter((c) => c.before || c.after)
		.slice(0, 10);
	const notes = Array.isArray(obj.notes)
		? obj.notes.filter((n): n is string => typeof n === "string" && Boolean(n.trim())).map((n) => n.trim()).slice(0, 5)
		: [];
	return {
		source,
		...(model ? { model } : {}),
		copy,
		...(page ? { page } : {}),
		changes,
		notes,
	};
}

/**
 * Generates a localized compliant rewrite with clear provenance:
 * 1) Zhihu Zhida (`zhida-fast-1p5`) when `zhihuSecret` is configured;
 * 2) OpenRouter frugal model (with D1 budget guard) when `llm` + `db` are configured;
 * 3) Deterministic honest snapshot fallback (`source: "snapshot"`) otherwise.
 */
export async function generateRewrite(
	req: RewriteRequest,
	deps: { zhihuSecret?: string; llm?: LlmConfig; db?: D1Database; fetcher?: FetchLike },
): Promise<RewriteResponse> {
	const messages = buildRewriteMessages(req);
	const fetcher = deps.fetcher ?? fetch;

	if (deps.zhihuSecret) {
		try {
			const res = await zhidaComplete(deps.zhihuSecret, { model: "zhida-fast-1p5", messages }, fetcher);
			const parsed = normalizeRewritePayload(res.content, req, "zhida", "zhida-fast-1p5");
			if (parsed) return parsed;
			return snapshotRewrite(req, "upstream_error");
		} catch (error) {
			const reason = error instanceof ZhihuApiError && error.isRateLimited ? "rate_limited" : "upstream_error";
			if (!deps.llm || !deps.db) return snapshotRewrite(req, reason);
		}
	}

	if (deps.llm && deps.db) {
		try {
			const res = await chat(deps.db, deps.llm, {
				messages: messages.map((m) => ({ role: m.role, content: m.content })),
				maxTokens: 1400,
			});
			const parsed = normalizeRewritePayload(res.message.content ?? "", req, "openrouter", res.model ?? deps.llm.model);
			if (parsed) return parsed;
			return snapshotRewrite(req, "upstream_error");
		} catch {
			return snapshotRewrite(req, "upstream_error");
		}
	}

	return snapshotRewrite(req, "unconfigured");
}
