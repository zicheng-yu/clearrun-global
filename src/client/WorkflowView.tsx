import { useState } from "react";
import { INDUSTRY_LABEL, knowledge, type Industry, type TargetMarket } from "../shared/knowledge.ts";
import { SIGNAL_IDS } from "../shared/signals.ts";
import { Icon } from "./Icon.tsx";
import type { MaterialPrefill } from "./MaterialImport.tsx";

interface Props {
	onInput: (prefill?: MaterialPrefill) => void;
	onCase: (id: string, market: TargetMarket) => void;
	onPlan: () => void;
	onSingapore: () => void;
}

const STEPS = [
	["输入", "素材与目标市场"],
	["轨道 1 预检", "受控信号与硬规则"],
	["轨道 2/3 二审", "知乎实测与直答兜底"],
	["改写与排期", "Diff 复检与撞档预警"],
] as const;

type IndustryTab = "all" | Industry;

const INDUSTRY_TEMPLATES: Record<Industry, { headline: string; summary: string; cta: string; prefill?: MaterialPrefill; caseId?: string; market?: TargetMarket }> = {
	hardware: {
		headline: "深圳消费电子 / 智能硬件出海日本与韩国",
		summary: "聚焦 Makuake 众筹 / Amazon JP《景品表示法》《薬機法》功效与标价红线，以及韩国主视觉文化手势审查。",
		cta: "打开日本智能硬件主打案例",
		caseId: "jp-hardware",
		market: "JP",
	},
	ecommerce: {
		headline: "大湾区跨境电商 / 独立站合规与节点排期",
		summary: "覆盖独立站虚假划线价、AI 编造买家好评（FTC 16 CFR Part 465）、及新加坡斋月/多元族群餐饮禁忌。",
		cta: "载入独立站合规自检模板（支持粘贴 URL）",
		prefill: {
			title: "跨境独立站大促落地页自检",
			market: "US",
			industry: "ecommerce",
			copy: "Best in the world! 100% accurate size fit guaranteed.\n“Saved my small business overnight.” — Alex M.",
			page: "首屏的三条用户推荐语由 AI 生成，用来“示意效果”，不是真实用户。隐私政策目前仅提供英文版。",
		},
	},
	ai: {
		headline: "AI / SaaS 产品进军北美与韩国市场",
		summary: "排查 FTC Operation AI Comply 能力夸大、“取代人类”叙事反弹，以及韩国 PIPC 数据驻留与《人工智能基本法》透明度要求。",
		cta: "打开美国 AI 宣称文案案例",
		caseId: "us-copy",
		market: "US",
	},
};

export function WorkflowView({ onInput, onCase, onPlan, onSingapore }: Props) {
	const [industryTab, setIndustryTab] = useState<IndustryTab>("all");
	const archNodes = [
		["多模态素材 / URL", "海报 · 关键帧 · 文案 · 网页抓取"],
		["轨道 1 · 受控感知与确定性规则库", `${SIGNAL_IDS.length} 类词表 · ${knowledge.rules.length} 条硬规则 · 0 幻觉`],
		["轨道 2/3 · 知乎三轨与改写闭环", "知乎实测 × 直答二审 × Diff 复检"],
		["0ms 档期压力引擎", `${knowledge.calendar.length} 个三国节点 · 知乎热榜雷达`],
	] as const;
	const cases: Array<{
		id: string;
		code: TargetMarket;
		industries: Industry[];
		name: string;
		tag: string;
		thumb?: string;
		text: string;
		open: () => void;
	}> = [
		{
			id: "kr",
			code: "KR",
			industries: ["hardware"],
			name: "韩国",
			tag: "手势跨市场",
			thumb: "/demo/iphone-air-global.jpg",
			text: "iPhone Air 官网主视觉：全球版捏住机身的手指，韩国版删掉了",
			open: () => onCase("kr-kv", "KR"),
		},
		{
			id: "jp",
			code: "JP",
			industries: ["hardware", "ecommerce"],
			name: "日本",
			tag: "知乎长尾二审",
			thumb: "/demo/jp-lumaring.jpg",
			text: "深圳智能硬件出海日本：L1 静态规则未覆盖，拉起知乎实测与直答揪出《景品表示法》《薬機法》三大红线",
			open: () => onCase("jp-hardware", "JP"),
		},
		{
			id: "us",
			code: "US",
			industries: ["ai", "ecommerce"],
			name: "美国",
			tag: "FTC 合规",
			thumb: "/demo/us-desk.jpg",
			text: "核查“100% 准确”的依据，对照发布文案改稿",
			open: () => onCase("us-copy", "US"),
		},
		{
			id: "sg-food",
			code: "SG",
			industries: ["ecommerce", "ai"],
			name: "新加坡",
			tag: "宣发联动",
			thumb: "/demo/sg-bak-kut-teh.jpg",
			text: "肉骨茶饮食素材触发宗教提示，并自动阻断新加坡斋月发布周",
			open: () => onCase("sg-frame", "SG"),
		},
		{
			id: "sg-cny",
			code: "SG",
			industries: ["ecommerce", "hardware", "ai"],
			name: "新加坡",
			tag: "错峰排期",
			text: "比较美国首发周与新加坡农历新年前后的窗口",
			open: onSingapore,
		},
	];
	const visibleCases = industryTab === "all" ? cases : cases.filter((c) => c.industries.includes(industryTab));
	const activeTemplate = industryTab === "all" ? undefined : INDUSTRY_TEMPLATES[industryTab];

	return (
		<div className="workspace-page overview">
			<header className="overview-header">
				<h1>出海宣发预检</h1>
				<p className="lead">确定性规则守底线，知乎实测看语境，直答补长尾盲区，上线前完成改写复检与错峰排期。</p>
			</header>
			<ol className="arch-strip" aria-label="核心工作原理">
				{archNodes.map(([title, desc]) => (
					<li key={title}>
						<strong>{title}</strong>
						<span>{desc}</span>
					</li>
				))}
			</ol>
			<div className="entry-grid">
				<button className="entry" onClick={() => onInput()}>
					<span className="entry-mark" aria-hidden="true">
						宣
					</span>
					<strong>素材预检</strong>
					<span className="entry-text">上传图文、文案或公开落地页 URL，先过硬规则再用知乎实测与直答排查长尾盲区。</span>
					<span className="entry-go">
						新建预检 <Icon name="arrow" size={15} />
					</span>
				</button>
				<button className="entry" onClick={onPlan}>
					<span className="entry-mark" aria-hidden="true">
						发
					</span>
					<strong>发布排期</strong>
					<span className="entry-text">结合当地节点与知乎热榜雷达，比较各市场的发布窗口。</span>
					<span className="entry-go">
						查看排期 <Icon name="arrow" size={15} />
					</span>
				</button>
			</div>
			<section className="overview-section" aria-labelledby="overview-flow">
				<h2 id="overview-flow">流程</h2>
				<ol className="workflow-steps">
					{STEPS.map(([title, text]) => (
						<li key={title}>
							<b>{title}</b>
							<span>{text}</span>
						</li>
					))}
				</ol>
			</section>
			<section className="overview-section" aria-labelledby="overview-cases">
				<div className="section-head overview-case-head">
					<h2 id="overview-cases">大湾区出海行业模板与示例案例</h2>
					<div className="segmented industry-tabs" role="group" aria-label="大湾区出海行业模板">
						<button type="button" aria-pressed={industryTab === "all"} onClick={() => setIndustryTab("all")}>
							全部案例
						</button>
						{(Object.keys(INDUSTRY_LABEL) as Industry[]).map((key) => (
							<button key={key} type="button" aria-pressed={industryTab === key} onClick={() => setIndustryTab(key)}>
								{INDUSTRY_LABEL[key]}
							</button>
						))}
					</div>
				</div>
				{activeTemplate && (
					<div className="industry-callout" role="region" aria-label="行业模板快捷入口">
						<div>
							<strong>{activeTemplate.headline}</strong>
							<p>{activeTemplate.summary}</p>
						</div>
						<button
							type="button"
							className="button primary"
							onClick={() => {
								if (activeTemplate.prefill) onInput(activeTemplate.prefill);
								else if (activeTemplate.caseId && activeTemplate.market) onCase(activeTemplate.caseId, activeTemplate.market);
							}}
						>
							{activeTemplate.cta}
							<Icon name="arrow" size={14} />
						</button>
					</div>
				)}
				<div className="case-list">
					{visibleCases.map((c) => (
						<button key={c.id} className={c.thumb ? "has-thumb" : undefined} onClick={c.open}>
							<span className="case-market">
								{c.name}
								<small>{c.code}</small>
							</span>
							{c.thumb && <img className="case-thumb" src={c.thumb} alt="" loading="lazy" />}
							<span className="case-copy">
								<span className="case-tag">{c.tag}</span>
								<span className="case-text">{c.text}</span>
							</span>
							<Icon name="arrow" size={15} />
						</button>
					))}
				</div>
			</section>
			<details className="fold-note overview-fold">
				<summary>规则覆盖与示例素材说明</summary>
				<p className="overview-note">
					轨道 1 收录 {knowledge.rules.length} 条已核实市场规则、{knowledge.cases.length} 个带权威出处案例与 {knowledge.calendar.length} 个日历事件；长尾市场与规则外盲区由知乎开放平台检索与直答二审兜底。韩国示例取自 Apple 官网真实素材，LumaRing 与 Mira Agent 为虚构演示产品。
				</p>
			</details>
		</div>
	);
}
