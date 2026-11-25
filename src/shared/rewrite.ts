import type { DetectedSignal } from "./api.ts";
import type { Industry, TargetMarket } from "./knowledge.ts";

export type RewriteSource = "zhida" | "openrouter" | "snapshot";

export interface RewriteRequest {
	market: TargetMarket;
	industry?: Industry;
	title: string;
	copy?: string;
	page?: string;
	l1RuleIds?: string[];
	auditSummary?: string;
	instruction?: string;
}

export interface RewriteChange {
	before: string;
	after: string;
	reason: string;
	ruleRef?: string;
}

export interface RewriteResponse {
	source: RewriteSource;
	reason?: "unconfigured" | "rate_limited" | "upstream_error";
	model?: string;
	copy: string;
	page?: string;
	changes: RewriteChange[];
	notes: string[];
}

export interface DiffLine {
	kind: "same" | "del" | "add";
	text: string;
}

/**
 * Pure LCS line-level diff for copy / landing-page rewrite previews.
 * Keeps editorial diff rendering deterministic with zero external dependencies.
 */
export function diffLines(before: string, after: string): DiffLine[] {
	const a = before.trim() ? before.replace(/\r\n/g, "\n").split("\n") : [];
	const b = after.trim() ? after.replace(/\r\n/g, "\n").split("\n") : [];
	const n = a.length;
	const m = b.length;
	if (!n && !m) return [];
	if (!n) return b.map((text) => ({ kind: "add", text }));
	if (!m) return a.map((text) => ({ kind: "del", text }));

	const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}

	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			out.push({ kind: "same", text: a[i] });
			i++;
			j++;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) {
			out.push({ kind: "del", text: a[i] });
			i++;
		} else {
			out.push({ kind: "add", text: b[j] });
			j++;
		}
	}
	while (i < n) {
		out.push({ kind: "del", text: a[i] });
		i++;
	}
	while (j < m) {
		out.push({ kind: "add", text: b[j] });
		j++;
	}
	return out;
}

/**
 * Honest offline re-evaluation helper after a text rewrite when no live perception model is active:
 * - Image signals (or signals with visual bounding boxes) are NEVER cleared by a text rewrite.
 * - Text/page signals are cleared only when none of their matched offending phrases remain in the rewritten text.
 */
export function recheckSignalsAfterTextRewrite(
	signals: DetectedSignal[],
	nextCopy: string,
	nextPage: string,
	textAssetIds: Set<string>,
): DetectedSignal[] {
	const haystack = `${nextCopy}\n${nextPage}`.toLowerCase();
	return signals.filter((s) => {
		if (s.box || !textAssetIds.has(s.asset)) return true;
		const needles = (s.quotes?.length ? s.quotes : s.evidence ? [s.evidence] : [])
			.map((q) => q.trim().toLowerCase())
			.filter((q) => q.length >= 3);
		if (!needles.length) return false;
		return needles.some((needle) => haystack.includes(needle));
	});
}

function replacePattern(
	input: string,
	pattern: RegExp,
	replacement: string,
	reason: string,
	ruleRef: string,
	changes: RewriteChange[],
): string {
	const match = input.match(pattern);
	if (!match) return input;
	changes.push({ before: match[0], after: replacement, reason, ruleRef });
	return input.replace(pattern, replacement);
}

/**
 * Deterministic, rule-grounded rewrite fallback used when neither ZHIHU_ACCESS_SECRET nor OPENROUTER_API_KEY
 * is active (or when upstream hits rate limit / timeout). Always labeled `source: "snapshot"`.
 */
export function snapshotRewrite(
	req: RewriteRequest,
	reason: "unconfigured" | "rate_limited" | "upstream_error" = "unconfigured",
): RewriteResponse {
	const originalCopy = (req.copy ?? "").trim();
	const originalPage = (req.page ?? "").trim();
	const changes: RewriteChange[] = [];
	const notes: string[] = [];

	// Beat 2 Hero Case: Shenzhen smart hardware launching in Japan (CAA 景品表示法 + MHLW 薬機法)
	if (req.market === "JP" && /(No\.?\s*1|不眠症|睡眠時無呼吸|通常価格\s*[¥￥]?\s*29,?800)/i.test(originalCopy + "\n" + originalPage)) {
		const nextCopy = [
			"毎日の睡眠リズムを軽やかに見える化するスマートリング（重さ 3.2g・最大 7 日間駆動）。",
			"早割価格 ¥9,800（一般販売予定価格 ¥19,800・Makuake 規定に基づき表示）。",
			"※本製品は医療機器ではありません。疾病の診断・治療・予防を目的としたものではありません。",
		].join("\n");
		const nextPage =
			"日本 Makuake 众筹与 Amazon JP 合规修订备注：已删除无第三方调查依据的 No.1 宣称与无历史实绩的划线价，改按平台规范标注一般販売予定価格；全站已删除不眠症/睡眠呼吸暂停等医疗功效表述，并在首屏与页脚显眼处补充非医疗器械免责声明及日文隐私/售后说明。";
		return {
			source: "snapshot",
			reason,
			model: "zhida-fast-1p5 (snapshot)",
			copy: nextCopy,
			page: originalPage ? nextPage : undefined,
			changes: [
				{
					before: "顧客満足度 No.1！",
					after: "毎日の睡眠リズムを軽やかに見える化するスマートリング（重さ 3.2g・最大 7 日間駆動）。",
					reason: "删除无第三方客观调查（调查机构/时间/样本量）支撑的 No.1 绝对化宣称，改用可核验的客观硬件参数。",
					ruleRef: "JP · 景品表示法（不実証広告規制）",
				},
				{
					before: "通常価格 ¥29,800 → 今だけ ¥9,800",
					after: "早割価格 ¥9,800（一般販売予定価格 ¥19,800・Makuake 規定に基づき表示）",
					reason: "首次发售无历史成交实绩不得使用“通常価格”划线价，改按众筹平台规范标注“一般販売予定価格”。",
					ruleRef: "JP · 景品表示法（有利誤認 / 二重価格）",
				},
				{
					before: "着けるだけで不眠症を改善し、睡眠時無呼吸も自動ケア。",
					after: "※本製品は医療機器ではありません。疾病の診断・治療・予防を目的としたものではありません。",
					reason: "非医疗器械不得宣称改善不眠症或护理睡眠呼吸暂停；改为“睡眠节奏可视化”并明确标注非医疗器械免责声明。",
					ruleRef: "JP · 薬機法 / 厚労省 2025-07 睡眠指引",
				},
			],
			notes: [
				"当前未连接实时改写模型，展示预置的日本市场合规改写对照（来源已标注为离线快照）。",
				"上架 Makuake / Amazon JP 前，请确认无线电技适认证（TELEC / 技適マーク）编号已在详情页完整展示。",
			],
		};
	}

	// US Hero Case & general US FTC / cultural compliance rewrites
	let nextCopy = originalCopy;
	let nextPage = originalPage;

	if (req.market === "US" || req.l1RuleIds?.some((id) => id.startsWith("US-"))) {
		nextCopy = replacePattern(
			nextCopy,
			/Fire your assistant\.?\s*Hire Mira\.?/i,
			"Give your team back 10 hours a week with Mira.",
			"将“解雇人类/取代员工”叙事改为“赋能团队/节省时间”，规避美国市场反 AI 取代情绪。",
			"US-M01",
			changes,
		);
		nextCopy = replacePattern(
			nextCopy,
			/100%\s*accurate\.?\s*(?:Never hallucinates\.?)?/i,
			"92% task success on our public benchmark — see the methodology.",
			"用公开可核验的基准测试指标替代“100% 准确 / 从不出错”绝对化能力宣称。",
			"US-L01",
			changes,
		);
		nextCopy = replacePattern(
			nextCopy,
			/[“"]?Mira wrote my wedding vows in 30 seconds\.?[”"]?(?:\s*[—-]\s*[^\n]+)?/i,
			"“Mira drafts the follow-ups so I can focus on the client.” — verified customer",
			"删除 AI 替人代笔亲密情感内容（婚礼誓词），改为工作流辅助场景与真实授权客户引述。",
			"US-M02",
			changes,
		);
		nextPage = replacePattern(
			nextPage,
			/首屏的?三条?用户(?:推荐语|好评)由\s*AI\s*(?:自动)?生成[^。\n]*。?/i,
			"推荐语全部来自真实付费客户，已获书面授权。基准测试方法与数据集公开。",
			"FTC 16 CFR Part 465 明确禁止 AI 生成的虚假评价或虚构推荐语。",
			"US-L02",
			changes,
		);
	}

	// KR privacy & AI disclosure rewrites
	if (req.market === "KR" || req.l1RuleIds?.some((id) => id.startsWith("KR-"))) {
		nextPage = replacePattern(
			nextPage,
			/隐私政策目前?仅提供英文版[^。\n]*。?/i,
			"已提供完整韩文隐私政策（개인정보처리방침），明确数据驻留首尔节点、跨境传输清单、韩国本地代理人联系方式，并按韩国《人工智能基本法》在输出界面标注 AI 生成标识。",
			"补齐韩国 PIPC 要求的韩文隐私政策、数据驻留说明与《人工智能基本法》AI 生成标识披露。",
			"KR-D01 / KR-D02",
			changes,
		);
		if (nextCopy && !changes.length) {
			notes.push("韩国主文案本身未命中文本红线；若主视觉图片包含“捏/夹”手势（KR-G01），需同步替换图片，纯改文案无法消除视觉风险。");
		}
	}

	// SG Ramadan / pork / alcohol rewrites
	if (req.market === "SG" || req.l1RuleIds?.some((id) => id.startsWith("SG-"))) {
		nextCopy = replacePattern(
			nextCopy,
			/Ramadan lunch promo:?\s*try our Bak Kut Teh pork rib soup combo[^!\n]*!?/i,
			"Hari Raya & everyday sharing promo: try our Halal-certified Kaya Toast & Kopi set with Mira!",
			"面向全族群及斋月节点移除猪肉（Bak Kut Teh）元素，改用全族群友好的 Halal 餐饮意象。",
			"SG-R02",
			changes,
		);
		if (nextCopy === originalCopy && !changes.length) {
			notes.push("新加坡文本字幕未命中文字红线；若宣传片关键帧含肉骨茶/猪肉画面（SG-R02），需同步重拍或替换视觉帧，才能解除斋月档期阻断。");
		}
	}

	// Generic cross-market cleanup if user pasted custom risky phrasing
	if (!changes.length && nextCopy) {
		nextCopy = replacePattern(
			nextCopy,
			/\b(100%|best in the world|number\s*1|#1|No\.?\s*1|never fails?|guaranteed)\b/gi,
			"verified in published benchmarks",
			"将绝对化/无出处最高级表述替换为可核验的客观测试说明。",
			`${req.market} · 广告宣称规范`,
			changes,
		);
	}

	if (!notes.length) {
		notes.push(
			changes.length
				? "离线快照已按当前命中的规则生成合规改写建议；配置 ZHIHU_ACCESS_SECRET 后将由知乎直答 zhida-fast-1p5 实时改写。"
				: "当前文案未检测到需自动替换的高危文本片段；如需针对视觉素材或长尾语境调整，可查看风险建议或补充改写指令。",
		);
	}

	return {
		source: "snapshot",
		reason,
		model: "zhida-fast-1p5 (snapshot)",
		copy: nextCopy || originalCopy,
		...(originalPage || nextPage ? { page: nextPage || originalPage } : {}),
		changes,
		notes,
	};
}
