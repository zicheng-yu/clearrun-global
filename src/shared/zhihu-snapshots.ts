/**
 * Query builders and honest offline/fallback snapshots for Landfall's Track 2 (Zhihu search + global
 * realtime search) and Track 3 (Zhida long-tail streaming audit).
 *
 * Honesty contract:
 * - Every snapshot payload is tagged `source: "snapshot"` so the UI never masquerades offline/fallback
 *   context as a live Zhihu API call.
 * - External regulatory items point exclusively to real, verified official pages (CAA, MHLW, FTC, PIPC,
 *   Chosun Ilbo, etc.).
 */
import type { Industry, TargetMarket } from "./knowledge.ts";
import type {
	ZhihuAuditRequest,
	ZhihuContentItem,
	ZhihuEvidenceResponse,
	ZhihuHotItem,
	ZhihuKnowledgeBasesResponse,
	ZhihuKnowledgeSearchResponse,
	ZhihuRadarResponse,
} from "./zhihu.ts";

export function buildEvidenceQueries(market: TargetMarket, signals: string[], queryHint?: string): { zhihuQuery: string; globalQuery: string } {
	const hint = queryHint?.trim();
	if (market === "JP") {
		return {
			zhihuQuery: hint || "硬件出海 日本 景品表示法 药机法 众筹 广告 避坑",
			globalQuery: hint || "景品表示法 No.1 表示 消費者庁 措置命令 薬機法 睡眠 広告",
		};
	}
	if (market === "KR") {
		if (signals.some((s) => s.startsWith("privacy.") || s.startsWith("ai."))) {
			return {
				zhihuQuery: "AI 出海 韩国 隐私合规 PIPC DeepSeek 踩坑",
				globalQuery: "South Korea PIPC AI privacy data residency enforcement",
			};
		}
		return {
			zhihuQuery: hint || "韩国 广告 捏手势 争议 Apple iPhone Air 出海 本地化",
			globalQuery: hint || "South Korea pinch gesture advertisement controversy Apple iPhone Air",
		};
	}
	if (market === "US") {
		return {
			zhihuQuery: hint || "AI 出海 美国 广告 翻车 FTC 合规 夸大宣传 避坑",
			globalQuery: hint || "FTC Operation AI Comply deceptive AI claims enforcement",
		};
	}
	return {
		zhihuQuery: hint || "出海 新加坡 宗教 斋月 饮食 文化禁忌 本地化 避坑",
		globalQuery: hint || "Singapore advertising multicultural halal Ramadan guidelines ASAS",
	};
}

const SNAPSHOT_EVIDENCE: Record<TargetMarket, { zhihuItems: ZhihuContentItem[]; globalItems: ZhihuContentItem[] }> = {
	JP: {
		zhihuItems: [
			{
				title: "深圳硬件团队上日本 Makuake 众筹和 Amazon JP，最容易栽在《景品表示法》和《薬機法》的哪些字眼？",
				contentType: "Answer",
				contentId: "snapshot-jp-1",
				excerpt:
					"【离线演示快照 · 配置 ZHIHU_ACCESS_SECRET 后切知乎实时检索】日本站运营常见踩坑集中在三类：1）直接把国内详情页的「全网第一 / 顾客满意度 No.1」翻译成「顧客満足度 No.1」，若无客观第三方调查机构、样本量与调查期间标注，极易触发消費者庁《景品表示法》优良误认；2）新品首发就写「原价 ¥29,800 → 现价 ¥9,800」，没有真实历史售价记录构成「二重価格」有利误认；3）睡眠穿戴/耳机类硬件写「改善不眠症」「缓解呼吸暂停」，会越过非医疗器械红线。",
				url: "https://www.zhihu.com/search?type=content&q=%E6%97%A5%E6%9C%AC%20%E6%99%AF%E5%93%81%E8%A1%A8%E7%A4%BA%E6%B3%95%20%E8%8D%AF%E6%9C%BA%E6%B3%95%20%E5%87%BA%E6%B5%B7",
				voteUpCount: 342,
				commentCount: 48,
				authorName: "知乎跨境出海实测快照",
				authorBadgeText: "离线演示快照",
				comments: ["Makuake 审核现在对「No.1」和「改善睡眠」卡得很死，通常要改成支持睡眠记录的客观表述。"],
				authorityLevel: "3",
				origin: "zhihu",
			},
		],
		globalItems: [
			{
				title: "事例でわかる景品表示法（優良誤認・有利誤認・No.1 表示の留意点）",
				contentType: "WebPage",
				contentId: "caa-jp-fair-labeling",
				excerpt:
					"日本消費者庁官方指南：缺乏合理依据的性能/「No.1」宣称构成「優良誤認表示」（不実証広告規制）；缺乏真实历史销售价支撑的虚构划线价构成「有利誤認表示（二重価格表示）」，可下达措置命令与课征金。",
				url: "https://www.caa.go.jp/policies/policy/representation/fair_labeling",
				voteUpCount: 0,
				commentCount: 0,
				authorName: "日本消費者庁 (CAA)",
				authorBadgeText: "官方监管机构",
				comments: [],
				authorityLevel: "4",
				origin: "global",
			},
			{
				title: "「睡眠ヘルスケアサービスの適正広告自主基準」について（令和7年7月17日事務連絡）",
				contentType: "WebPage",
				contentId: "mhlw-jp-sleep-2025",
				excerpt:
					"日本厚生労働省 2025 年 7 月公布：未取得《薬機法》医疗器械认证的睡眠健康服务与穿戴设备，禁止宣称对「不眠症」「睡眠時無呼吸症候群」等疾病具有诊断、治疗或改善功效。",
				url: "https://www.mhlw.go.jp/web/t_doc?dataId=00tc9235&dataType=1&pageNo=1",
				voteUpCount: 0,
				commentCount: 0,
				authorName: "日本厚生労働省 (MHLW)",
				authorBadgeText: "官方监管机构",
				comments: [],
				authorityLevel: "4",
				origin: "global",
			},
		],
	},
	KR: {
		zhihuItems: [
			{
				title: "为什么 Apple iPhone Air 唯独韩国官网删掉了手指捏机身的画面？出海韩国必避的手势文化语境",
				contentType: "Answer",
				contentId: "snapshot-kr-1",
				excerpt:
					"【离线演示快照 · 配置 ZHIHU_ACCESS_SECRET 后切知乎实时检索】韩国商业广告自 2021 年 GS25 与 2023 年冒险岛事件后，对拇指与食指相捏（집게손）的视觉画面极度敏感。哪怕设计师毫无冒犯意图，也会在社区被逐帧截图引发抵制。出海团队发韩国 KV 最稳妥的做法就是像 Apple 一样单出一版无手势或手掌托举主视觉。",
				url: "https://www.zhihu.com/search?type=content&q=%E9%9F%A9%E5%9B%BD%20%E6%8D%8F%E6%89%8B%E5%8A%BF%20%E5%B9%BF%E5%91%8A%20iPhone%20Air",
				voteUpCount: 518,
				commentCount: 79,
				authorName: "知乎出海实测快照",
				authorBadgeText: "离线演示快照",
				comments: ["我们做手游韩国买量时，美术过审第一条清单就是查手指动作。"],
				authorityLevel: "3",
				origin: "zhihu",
			},
		],
		globalItems: [
			{
				title: "Apple iPhone Air 韩国官网主视觉移除捏持手势报道",
				contentType: "News",
				contentId: "chosun-iphone-air-kr",
				excerpt:
					"朝鲜日报等韩国媒体指出，Apple 在 iPhone Air 全球页面保留拇指食指轻捏机身展示纤薄的画面，而韩国官网仅展示产品本体，体现大厂的预防性本地化惯例。",
				url: "https://www.chosun.com/economy/tech_it/2025/09/12/G6UHMVLDRREBPFMTCONW5LBARA/",
				voteUpCount: 0,
				commentCount: 0,
				authorName: "Chosun Ilbo",
				authorBadgeText: "韩国主流媒体",
				comments: [],
				authorityLevel: "4",
				origin: "global",
			},
			{
				title: "South Korea PIPC suspends new downloads of DeepSeek over cross-border data compliance",
				contentType: "News",
				contentId: "reuters-pipc-deepseek",
				excerpt:
					"韩国个人信息保护委员会（PIPC）强调 AI 产品在韩上线必须明确披露数据存储地、跨境传输接收方并提供韩文隐私政策。",
				url: "https://www.reuters.com/technology/south-koreas-data-protection-authority-suspends-local-service-deepseek-2025-02-17/",
				voteUpCount: 0,
				commentCount: 0,
				authorName: "Reuters",
				authorBadgeText: "国际通讯社",
				comments: [],
				authorityLevel: "4",
				origin: "global",
			},
		],
	},
	US: {
		zhihuItems: [
			{
				title: "AI 产品出海美国写 Landing Page 怎么避免踩 FTC 和反 AI 舆论的坑？",
				contentType: "Answer",
				contentId: "snapshot-us-1",
				excerpt:
					"【离线演示快照 · 配置 ZHIHU_ACCESS_SECRET 后切知乎实时检索】美国市场对 AI 广告有两个高频雷区：一是舆情层面的「取代人类 / 碾碎创作者」叙事（如 Artisan Stop Hiring Humans、Apple Crush 遭遇强烈反噬），应改为「把时间还给团队」的赋能表达；二是 FTC Operation AI Comply 严打「100% 准确」「从不幻觉」等无基准测试背书的宣称及 AI 生成假评价。",
				url: "https://www.zhihu.com/search?type=content&q=AI%20%E5%87%BA%E6%B5%B7%20%E7%BE%8E%E5%9B%BD%20FTC%20%E5%B9%BF%E5%91%8A%20%E7%BF%BB%E8%BD%A6",
				voteUpCount: 286,
				commentCount: 34,
				authorName: "知乎出海实测快照",
				authorBadgeText: "离线演示快照",
				comments: ["Product Hunt 上只要出现 replace your team 下面评论区大概率翻车。"],
				authorityLevel: "3",
				origin: "zhihu",
			},
		],
		globalItems: [
			{
				title: "FTC Announces Crackdown on Deceptive AI Claims and Schemes (Operation AI Comply)",
				contentType: "WebPage",
				contentId: "ftc-ai-comply",
				excerpt:
					"美国联邦贸易委员会（FTC）联合执法专项，明确打击无实证的绝对化 AI 能力宣称及 AI 生成的虚假用户评价与推荐语。",
				url: "https://www.ftc.gov/news-events/news/press-releases/2024/09/ftc-announces-crackdown-deceptive-ai-claims-schemes",
				voteUpCount: 0,
				commentCount: 0,
				authorName: "Federal Trade Commission (FTC)",
				authorBadgeText: "官方监管机构",
				comments: [],
				authorityLevel: "4",
				origin: "global",
			},
		],
	},
	SG: {
		zhihuItems: [
			{
				title: "出海新加坡做本地化投放，多元族群和斋月档期有哪些必须提前避开的细节？",
				contentType: "Answer",
				contentId: "snapshot-sg-1",
				excerpt:
					"【离线演示快照 · 配置 ZHIHU_ACCESS_SECRET 后切知乎实时检索】新加坡华人、马来人、印度裔多族群共处，面向大众投放的素材如果出现猪肉（如肉骨茶）或酒精元素，尤其撞上斋月（Ramadan）窗口，极易触碰族群与宗教敏感神经；同时严禁一人扮多族或刻意涂深肤色（参考 NETS E-Pay 事件）。改用咖椰吐司等全族群友好意象并错开斋月/农历新年更稳妥。",
				url: "https://www.zhihu.com/search?type=content&q=%E6%96%B0%E5%8A%A0%E5%9D%A1%20%E5%87%BA%E6%B5%B7%20%E6%96%8B%E6%9C%88%20%E5%A4%9A%E5%85%83%E6%97%8F%E7%BE%A4%20%E6%9C%AC%E5%9C%B0%E5%8C%96",
				voteUpCount: 194,
				commentCount: 22,
				authorName: "知乎出海实测快照",
				authorBadgeText: "离线演示快照",
				comments: ["我们在新加坡推餐饮和消费类广告，斋月期间主图默认过一遍 Halal 检查。"],
				authorityLevel: "3",
				origin: "zhihu",
			},
		],
		globalItems: [
			{
				title: "Singapore Code of Advertising Practice (SCAP) — Multicultural & Religious Sensitivity",
				contentType: "WebPage",
				contentId: "asas-sg-scap",
				excerpt:
					"新加坡广告标准管理局（ASAS）强调面向全社会受众的商业广告应尊重宗教与种族和谐，避免在敏感节期投放冒犯特定族群饮食禁忌的内容。",
				url: "https://asas.org.sg/",
				voteUpCount: 0,
				commentCount: 0,
				authorName: "ASAS Singapore",
				authorBadgeText: "行业自律机构",
				comments: [],
				authorityLevel: "4",
				origin: "global",
			},
		],
	},
};

export function snapshotEvidence(
	market: TargetMarket,
	signals: string[],
	reason: ZhihuEvidenceResponse["reason"],
	queryHint?: string,
): ZhihuEvidenceResponse {
	const { zhihuQuery, globalQuery } = buildEvidenceQueries(market, signals, queryHint);
	const base = SNAPSHOT_EVIDENCE[market];
	return {
		source: "snapshot",
		reason,
		market,
		zhihuQuery,
		globalQuery,
		zhihuItems: base.zhihuItems,
		globalItems: base.globalItems,
	};
}

export function snapshotAuditParts(req: ZhihuAuditRequest): { reasoning: string[]; content: string[] } {
	if (req.followUp?.trim()) {
		return {
			reasoning: [
				`正在结合前序 ${req.market} 市场诊断与追问「${req.followUp.trim().slice(0, 48)}」检索合规边界…\n`,
				"比对目标市场成文法红线与面向垂类受众时的实际执法口径差异…",
			],
			content: [
				`### 针对追问的补充判断（离线直答快照）\n\n`,
				`即使受众缩小到核心极客或垂类尝鲜用户，**法定广告监管红线（如日本《景品表示法》《薬機法》或美国 FTC 虚假宣称条款）仍然适用**，不会因为圈层缩小而免责。\n\n`,
				`- **可执行建议**：将所有「第一 / 治疗 / 100%」等结论性断言，替换为**可复现的硬件参数、公开样本测试条件、以及真实体验边界免责声明**。\n`,
				`- *注：当前为离线演示快照，配置 \`ZHIHU_ACCESS_SECRET\` 后此追问将实时调用知乎直答 \`zhida-thinking-1p5\` 流式生成。*`,
			],
		};
	}

	if (req.market === "JP") {
		return {
			reasoning: [
				"1. 确认轨道 1 状态：当前确定性规则库覆盖韩/美/新，日本（JP）属于长尾扩展市场，因此不能将 L1 零命中视为安全。\n",
				"2. 抽取深圳智能穿戴/消费电子详情页中的高危表达：「顧客満足度 No.1」「通常価格 ¥29,800 → 今だけ ¥9,800」「不眠症を改善」「睡眠時無呼吸も自動ケア」。\n",
				"3. 交叉核验日本消費者庁《景品表示法》及厚生労働省 2025.07《睡眠ヘルスケアサービスの適正広告自主基準》/《薬機法》条文，逐项匹配执法风险与合规改法。",
			],
			content: [
				"### 知乎三轨长尾深度二审 · 日本市场（消费电子 / 智能硬件）\n\n",
				"> **结论：🔴 高风险（发现 3 项静态规则库未覆盖的日本法定合规红线）**\n\n",
				"#### 1. 「顧客満足度 No.1」触发《景品表示法》优良误认风险\n",
				"- **风险依据**：日本消費者庁对无客观第三方调查支撑的「No.1 表示」持续高强度执法；若未明示调查机构、样本量、调查期间及客观对比对象，可能面临措置命令与课征金。\n",
				"- **改法建议**：删除无出处「No.1」，改为可核验的客观产品特征（如续航天数、重量、传感器采样率）或注明真实众筹支持人数。\n\n",
				"#### 2. 「通常価格 ¥29,800 → 今だけ ¥9,800」触发《景品表示法》有利误认（二重価格）\n",
				"- **风险依据**：新品首次登陆 Makuake 或 Amazon JP 若不存在持续历史销售实绩，使用「通常価格」做大幅划线折扣涉嫌虚构比较基准。\n",
				"- **改法建议**：按日本众筹平台规范改为「一般販売予定価格 ¥19,800 → 早割価格 ¥9,800」，并保证后续实际零售价一致。\n\n",
				"#### 3. 「不眠症を改善」「睡眠時無呼吸も自動ケア」越界《薬機法》医疗器械红线\n",
				"- **风险依据**：依据日本《薬機法》及厚生労働省 2025 年 7 月发布的《睡眠ヘルスケアサービスの適正広告自主基準》，未获医疗器械认证的睡眠指环/穿戴设备严禁宣称针对「不眠症」「睡眠時無呼吸症候群」的诊断、治疗或改善功效。\n",
				"- **改法建议**：改为「毎日の睡眠リズムを見える化（可视化每日睡眠节律）」，并在页面显著位置补充「※本製品は医療機器ではありません（本产品非医疗器械）」免责声明。\n\n",
				"---\n*来源说明：当前为离线演示快照；配置 `ZHIHU_ACCESS_SECRET` 后将实时调用知乎直答 `zhida-thinking-1p5` + `zhihu_search` / `global_search` 流式生成。*",
			],
		};
	}

	const industryLabel: Record<Industry, string> = {
		hardware: "消费电子 / 智能硬件",
		ecommerce: "跨境电商 / 品牌独立站",
		ai: "AI / SaaS 出海产品",
	};
	const ind = industryLabel[req.industry ?? "ai"];
	return {
		reasoning: [
			`1. 已接收目标市场 ${req.market}、业务场景「${ind}」与 L1 命中情况（${req.l1RuleIds?.length ?? 0} 条规则）。\n`,
			"2. 检查 L1 规则之外的长尾语境：定价表达、平台审核政策（App Store / Google Play / 社媒广告）、隐私合规落地细节与当地用户评论区高频槽点。\n",
			"3. 整理可执行的上线前自查清单与本地化语气建议。",
		],
		content: [
			`### 知乎直答长尾盲区二审 · ${req.market} 市场（${ind}）\n\n`,
			req.l1RuleIds?.length
				? `除轨道 1 已命中的硬规则（\`${req.l1RuleIds.join("`, `")}\`）外，建议额外核查以下长尾风险：\n\n`
				: "轨道 1 静态规则未命中高频红线，但针对当前素材仍建议重点自查以下长尾盲区：\n\n",
			"1. **平台过审与免责披露**：若落地页包含效果截图、数据对比或用户评价，需在首屏附近标明测试环境与样本范围，避免被广告平台判定为误导性承诺。\n",
			"2. **当地语言与客服信任感**：海外用户在付费转化前极度关注退换货政策、当地语言隐私条款及真实主体信息，缺失会直接拉低转化率并触发支付通道风控。\n",
			"3. **社媒评论区预期管理**：建议同步准备 2–3 条当地母语 FAQ，回应定价逻辑与数据安全关切。\n\n",
			"---\n*来源说明：当前为离线演示快照；配置 `ZHIHU_ACCESS_SECRET` 后将实时调用知乎直答 `zhida-thinking-1p5` 流式生成。*",
		],
	};
}

export function snapshotRadar(reason: ZhihuRadarResponse["reason"]): ZhihuRadarResponse {
	return {
		source: "snapshot",
		reason,
		items: [
			{
				title: "【演示快照】中国消费电子与 AI 硬件出海日本众筹，今年为什么普遍收紧广告宣称？",
				url: "https://www.zhihu.com/hot",
				thumbnailUrl: "",
				summary: "配置 ZHIHU_ACCESS_SECRET 后将实时拉取 GET /api/v1/content/hot_list 并自动筛选科技、出海与消费热点。",
				relevanceTag: "出海合规关注",
			},
			{
				title: "【演示快照】大湾区 AI 应用与智能硬件团队如何避开海外大厂发布会撞档周？",
				url: "https://www.zhihu.com/hot",
				thumbnailUrl: "",
				summary: "结合知乎热榜与档期压力引擎，提前识别本周高热科技议题对冷启动声量的挤占。",
				relevanceTag: "科技热度挤占",
			},
		],
	};
}

export function snapshotKnowledgeBases(reason: ZhihuKnowledgeBasesResponse["reason"]): ZhihuKnowledgeBasesResponse {
	return {
		source: "snapshot",
		reason,
		items: [
			{
				knowledgeBaseId: "demo-brand-playbook",
				name: "【演示快照】品牌出海合规红线与法务规范库",
				relation: "created",
				isDefault: true,
				visibility: "private",
				contentCount: 3,
				description: "配置 ZHIHU_ACCESS_SECRET 后将实时拉取当前账号的知乎知识库列表（GET /api/v1/knowledge/bases）。",
			},
		],
	};
}

export function snapshotKnowledgeSearch(query: string, reason: ZhihuKnowledgeSearchResponse["reason"]): ZhihuKnowledgeSearchResponse {
	const isJp = /(日本|JP|景品|薬機|药机|不眠|No\.?1|Makuake)/i.test(query);
	return {
		source: "snapshot",
		reason,
		query,
		items: isJp
			? [
					{
						recallContentId: "demo-kb-jp-1",
						knowledgeBaseId: "demo-brand-playbook",
						title: "【演示快照】日本众筹与亚马逊广告法内部核对清单（节选）",
						content: [
							"1. 严禁在无第三方调查报告的情况下使用「顧客満足度 No.1」「業界最小」等最高级宣称；若引用须同时注明调查机构、日期与样本量。",
							"2. 非医疗器械硬件严禁使用「不眠症改善」「睡眠時無呼吸ケア」等医疗功效表达，并须在首屏和包装显眼处标注「本製品は医療機器ではありません」。",
							"3. 首次发售众筹页禁止虚构「通常価格」划线价，统一按平台规则使用「一般販売予定価格」。",
						],
					},
				]
			: [
					{
						recallContentId: "demo-kb-global-1",
						knowledgeBaseId: "demo-brand-playbook",
						title: "【演示快照】品牌出海宣发内部红线手册（节选）",
						content: [
							"1. 美区广告禁用无公开测试依据的「100% accurate / Never fails」及 AI 编造推荐语（须保留真实客户书面授权）。",
							"2. 韩区主视觉一律排查拇指食指捏合手势，落地页须提供韩文隐私政策并标注数据驻留地与 AI 生成标识。",
							"3. 配置 ZHIHU_ACCESS_SECRET 后将调用 POST /api/v1/knowledge/search 实时检索你的私有知乎知识库。",
						],
					},
				],
	};
}
