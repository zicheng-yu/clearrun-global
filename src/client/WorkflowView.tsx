import { knowledge, type TargetMarket } from "../shared/knowledge.ts";
import { SIGNAL_IDS } from "../shared/signals.ts";
import { Icon } from "./Icon.tsx";

interface Props {
	onInput: () => void;
	onCase: (id: string, market: TargetMarket) => void;
	onPlan: () => void;
	onSingapore: () => void;
}

const STEPS = [
	["输入", "素材与目标市场"],
	["轨道 1 预检", "受控信号与硬规则"],
	["轨道 2/3 二审", "知乎实测与直答兜底"],
	["排期输出", "推荐周与撞档原因"],
] as const;

export function WorkflowView({ onInput, onCase, onPlan, onSingapore }: Props) {
	const archNodes = [
		["多模态素材", "海报 · 关键帧 · 文案 · 资质页"],
		["轨道 1 · 受控感知与确定性规则库", `${SIGNAL_IDS.length} 类词表 · ${knowledge.rules.length} 条规则 · 0 幻觉拦截`],
		["轨道 2/3 · 知乎三轨二审", "知乎实测 × 全网事实 × 直答流式兜底"],
		["0ms 档期压力引擎", `${knowledge.calendar.length} 个三国节点 · 正交阻断与错峰`],
	] as const;
	const cases: Array<{ id: string; code: TargetMarket; name: string; tag: string; thumb?: string; text: string; open: () => void }> = [
		{
			id: "kr",
			code: "KR",
			name: "韩国",
			tag: "手势跨市场",
			thumb: "/demo/iphone-air-global.jpg",
			text: "iPhone Air 官网主视觉：全球版捏住机身的手指，韩国版删掉了",
			open: () => onCase("kr-kv", "KR"),
		},
		{
			id: "jp",
			code: "JP",
			name: "日本",
			tag: "知乎长尾二审",
			text: "深圳智能硬件出海日本：L1 静态规则未覆盖，拉起知乎实测与直答揪出《景品表示法》《薬機法》三大红线",
			open: () => onCase("jp-hardware", "JP"),
		},
		{
			id: "us",
			code: "US",
			name: "美国",
			tag: "FTC 合规",
			thumb: "/demo/us-desk.jpg",
			text: "核查“100% 准确”的依据，对照发布文案改稿",
			open: () => onCase("us-copy", "US"),
		},
		{
			id: "sg-food",
			code: "SG",
			name: "新加坡",
			tag: "宣发联动",
			thumb: "/demo/sg-bak-kut-teh.jpg",
			text: "肉骨茶饮食素材触发宗教提示，并自动阻断新加坡斋月发布周",
			open: () => onCase("sg-frame", "SG"),
		},
		{
			id: "sg-cny",
			code: "SG",
			name: "新加坡",
			tag: "错峰排期",
			text: "比较美国首发周与新加坡农历新年前后的窗口",
			open: onSingapore,
		},
	];
	return (
		<div className="workspace-page overview">
			<header>
				<p className="context-line">Landfall · 知乎黑客松 S3</p>
				<h1>出海宣发预检</h1>
				<p className="lead">
					确定性规则守底线，知乎实测看语境，直答 Agent 补盲区：上线前确认宣传物料在目标市场能不能用，再为每个市场找一个不撞档、不踩敏感日的发布周。
				</p>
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
				<button className="entry" onClick={onInput}>
					<span className="entry-mark" aria-hidden="true">
						宣
					</span>
					<strong>素材预检</strong>
					<span className="entry-text">先过硬规则，再用知乎实测与直答排查长尾盲区。</span>
					<span className="entry-go">
						新建预检 <Icon name="arrow" size={15} />
					</span>
				</button>
				<button className="entry" onClick={onPlan}>
					<span className="entry-mark" aria-hidden="true">
						发
					</span>
					<strong>发布排期</strong>
					<span className="entry-text">结合当地节点，比较各市场的发布窗口。</span>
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
				<h2 id="overview-cases">示例案例</h2>
				<div className="case-list">
					{cases.map((c) => (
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
			<p className="overview-note">
				轨道 1 收录 {knowledge.rules.length} 条市场规则、{knowledge.cases.length} 个案例与 {knowledge.calendar.length} 个日历事件；长尾市场与规则外盲区由知乎开放平台检索与直答二审兜底。韩国示例取自 Apple 官网真实素材，LumaRing 与 Mira Agent 为虚构演示产品。
			</p>
		</div>
	);
}
