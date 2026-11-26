import type { MarketAssessment } from "../engine/creative/assess.ts";
import type { ScanSource } from "./api.ts";
import { INDUSTRY_LABEL, isCoreMarket, MARKET_LABEL, TARGET_MARKET_LABEL, type Industry, type TargetMarket } from "./knowledge.ts";
import type { RewriteResponse } from "./rewrite.ts";
import { SIGNALS } from "./signals.ts";
import type { ZhihuEvidenceResponse } from "./zhihu.ts";

export interface PrecheckReportInput {
	title: string;
	product?: string;
	market: TargetMarket;
	industry?: Industry;
	source?: ScanSource;
	model?: string;
	copy?: string;
	page?: string;
	report?: MarketAssessment;
	marketReports?: MarketAssessment[];
	evidence?: ZhihuEvidenceResponse;
	auditAnswer?: string;
	auditSource?: "live" | "snapshot";
	auditModel?: string;
	rewrite?: RewriteResponse;
	generatedAt?: Date;
}

const SOURCE_TEXT: Record<ScanSource, string> = {
	model: "轨道 1 多模态实时分析",
	fixture: "轨道 1 预置示例信号",
	offline: "轨道 1 离线演示信号",
	fallback: "轨道 1 检测回退",
};

const LEVEL_TEXT = {
	red: "高风险 · 建议修改后再发布",
	yellow: "需评估 · 留意合规边界",
	green: "当前规则未命中已知风险",
} as const;

const SEVERITY_TEXT = {
	high: "高风险",
	medium: "需评估",
	low: "留意",
} as const;

/**
 * Generates a self-contained, honest multi-market Markdown precheck report card for sharing with
 * marketing/legal teams or exporting as `.md`. Never auto-posts to Zhihu or external platforms.
 */
export function buildPrecheckReportMarkdown(input: PrecheckReportInput): string {
	const now = input.generatedAt ?? new Date();
	const stamp = now.toISOString().slice(0, 16).replace("T", " ") + " UTC";
	const marketName = TARGET_MARKET_LABEL[input.market];
	const industryName = input.industry ? INDUSTRY_LABEL[input.industry] : "出海通用";
	const sourceLabel = input.source ? SOURCE_TEXT[input.source] : "未标注";
	const lines: string[] = [];

	lines.push(`# Landfall 出海宣发体检单｜${input.title}`);
	lines.push("");
	lines.push(`- **检查目标市场**：${marketName}（${input.market}）`);
	if (input.product) lines.push(`- **产品 / 案例**：${input.product}`);
	lines.push(`- **业务品类**：${industryName}`);
	lines.push(`- **轨道 1 来源**：${sourceLabel}${input.model ? `（${input.model}）` : ""}`);
	lines.push(`- **生成时间**：${stamp}`);
	lines.push("");

	lines.push("## 1. 多市场预检总览");
	lines.push("");
	lines.push("| 市场 | 覆盖轨道 | 预检评分 / 状态 | 已命中风险项 | 结论说明 |");
	lines.push("| --- | --- | --- | --- | --- |");
	for (const code of ["KR", "US", "SG"] as const) {
		const m = input.marketReports?.find((r) => r.market === code);
		if (m) {
			lines.push(`| ${MARKET_LABEL[code]} (${code}) | 轨道 1 确定性规则 | ${m.score} / 100 | ${m.findings.length} 项 | ${LEVEL_TEXT[m.level]} |`);
		} else {
			lines.push(`| ${MARKET_LABEL[code]} (${code}) | 轨道 1 确定性规则 | 未运行 | — | — |`);
		}
	}
	lines.push("| 日本 (JP) | 轨道 2/3 知乎长尾二审 | 长尾未覆盖（拒给虚高 100 分） | 见下方直答二审 | 由知乎实测与直答排查《景品表示法》《薬機法》 |");
	lines.push("");

	if (input.copy?.trim() || input.page?.trim()) {
		lines.push("## 2. 送检文本摘要");
		lines.push("");
		if (input.copy?.trim()) {
			lines.push("**发布文案**：");
			lines.push("```text");
			lines.push(input.copy.trim());
			lines.push("```");
		}
		if (input.page?.trim()) {
			lines.push("**落地页与资质备注**：");
			lines.push("```text");
			lines.push(input.page.trim());
			lines.push("```");
		}
		lines.push("");
	}

	lines.push(`## 3. ${marketName}（${input.market}）轨道 1 规则明细`);
	lines.push("");
	if (!isCoreMarket(input.market)) {
		lines.push(
			`> ${marketName}不在轨道 1 静态规则覆盖范围内（0 条硬规则，不代表安全）。Landfall 拒绝给出虚高 100 分，请重点查阅下方知乎实测与直答长尾二审结论。`,
		);
		lines.push("");
	} else if (!input.report) {
		lines.push("> 暂无轨道 1 规则评估结果。");
		lines.push("");
	} else if (input.report.findings.length === 0) {
		lines.push(`> 评分 **${input.report.score} / 100**：当前已收录规则未命中已知风险（100 分不是合规认证，也不保证投放通过）。`);
		lines.push("");
	} else {
		lines.push(`当前评分：**${input.report.score} / 100**（已命中 ${input.report.findings.length} 项）`);
		lines.push("");
		for (const f of input.report.findings) {
			const trace = f.signals.map((s) => `\`[${SIGNALS[s.signal].channel}] ${s.signal}\` (${Math.round(s.confidence * 100)}%)`).join(" + ");
			lines.push(`### [${SEVERITY_TEXT[f.rule.severity]}] ${f.rule.id} · ${f.rule.category}`);
			lines.push(`- **规则检查项**：${f.rule.looks_for}`);
			lines.push(`- **神经符号推理链**：${trace}`);
			lines.push(`- **风险原因**：${f.rule.why}`);
			lines.push(`- **修改建议**：${f.rule.fix}`);
			if (f.cases.length > 0) {
				const refs = f.cases
					.map((c) => `${c.brand}《${c.title}》${c.sources[0] ? `（${c.sources[0]}）` : ""}`)
					.join("；");
				lines.push(`- **已核实案例溯源**：${refs}`);
			}
			lines.push("");
		}
	}

	if (input.evidence) {
		const evBadge = input.evidence.source === "live" ? "知乎实时检索" : input.evidence.source === "cache" ? "D1 缓存" : "离线演示快照";
		lines.push(`## 4. 轨道 2｜知乎社区实测与全网实时监管（${evBadge}）`);
		lines.push("");
		if (input.evidence.zhihuItems.length > 0) {
			lines.push("**知乎社区避坑线索**：");
			for (const item of input.evidence.zhihuItems.slice(0, 3)) {
				lines.push(`- [${item.title}](${item.url})（${item.authorName} · ${item.voteUpCount} 赞同）：${item.excerpt.slice(0, 140)}`);
			}
			lines.push("");
		}
		if (input.evidence.globalItems.length > 0) {
			lines.push("**外部官方监管与新闻出处**：");
			for (const item of input.evidence.globalItems.slice(0, 3)) {
				lines.push(`- [${item.title}](${item.url})（${item.authorName}）：${item.excerpt.slice(0, 140)}`);
			}
			lines.push("");
		}
	}

	if (input.auditAnswer?.trim()) {
		const auditBadge = input.auditSource === "live" ? "知乎直答实时流式" : "直答离线演示快照";
		lines.push(`## 5. 轨道 3｜知乎直答长尾盲区二审（${auditBadge}${input.auditModel ? ` · ${input.auditModel}` : ""}）`);
		lines.push("");
		lines.push(input.auditAnswer.trim());
		lines.push("");
	}

	if (input.rewrite) {
		const rwBadge = input.rewrite.source === "zhida" ? "知乎直答改写" : input.rewrite.source === "openrouter" ? "模型网关改写" : "离线快照改写";
		lines.push(`## 6. Beat 3｜合规改写建议（${rwBadge}）`);
		lines.push("");
		lines.push("**建议改写文案**：");
		lines.push("```text");
		lines.push(input.rewrite.copy);
		lines.push("```");
		if (input.rewrite.changes.length > 0) {
			lines.push("**修改依据**：");
			for (const c of input.rewrite.changes) {
				lines.push(`- ${c.ruleRef ? `\`${c.ruleRef}\` ` : ""}${c.reason}`);
			}
		}
		lines.push("");
	}

	lines.push("---");
	lines.push(
		"> **合规边界声明**：本报告由 Landfall 生成，仅用于团队内部出海宣发预检与法务复核参考，不构成法律意见或广告投放许可。Landfall 不支持自动向知乎发帖或评论；如需团队归档或社区交流，请人工复核后手动复制发布。",
	);

	return lines.join("\n");
}
