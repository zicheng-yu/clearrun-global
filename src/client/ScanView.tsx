import { useEffect, useState, type ReactNode } from "react";
import { assess, type MarketAssessment } from "../engine/creative/assess.ts";
import type { DetectedSignal, Health, ScanAsset, ScanSource } from "../shared/api.ts";
import { PRODUCT, type AnyDemoCase } from "../shared/demo.ts";
import type { ScanHistorySummary } from "../shared/history.ts";
import { MARKET_LABEL, TARGET_MARKET_LABEL, isCoreMarket, type Market, type TargetMarket } from "../shared/knowledge.ts";
import { recheckSignalsAfterTextRewrite, type RewriteResponse } from "../shared/rewrite.ts";
import type { ZhihuEvidenceResponse } from "../shared/zhihu.ts";
import { scan } from "./api.ts";
import { BaselineCompareDialog } from "./BaselineCompareDialog.tsx";
import { ExportReportDialog } from "./ExportReportDialog.tsx";
import { buildLaunchHandoff, type LaunchHandoff } from "./handoff.ts";
import { Icon } from "./Icon.tsx";
import type { UploadedMaterial } from "./MaterialImport.tsx";
import { OriginNote } from "./OriginNote.tsx";
import { knownScanSource, preferScanSource } from "./origin.ts";
import { CompareBoard, ReviewPanel } from "./ReviewPanel.tsx";
import { RewritePanel } from "./RewritePanel.tsx";
import { LEVEL_LABEL, MarketSelect } from "./ui.tsx";
import { ZhihuTrackPanel } from "./ZhihuTrackPanel.tsx";

export type { LaunchHandoff };

type Variant = "original" | "localized";
interface FixtureState {
	scope: string;
	signals?: Record<Variant, DetectedSignal[]>;
	source?: ScanSource;
	model?: string;
	fallbackModel?: boolean;
	error?: string;
}

interface VerdictProps {
	report?: MarketAssessment;
	before?: MarketAssessment;
	market: Market;
	error?: string;
	retry: () => void;
	children: ReactNode;
}

function Verdict({ report, before, market, error, retry, origin, children }: VerdictProps & { origin: ReactNode }) {
	if (!report) {
		return (
			<div className={"verdict pending" + (error ? " failed" : "")} role="status">
				<div>
					<p className="minor-label">{MARKET_LABEL[market]}市场 · 预检结论</p>
					{origin}
					<p className="pending-text">{error || "正在检查素材…"}</p>
				</div>
				{error && (
					<button className="button" onClick={retry}>
						重试
					</button>
				)}
			</div>
		);
	}
	const high = report.findings.filter((f) => f.rule.severity === "high").length;
	const medium = report.findings.filter((f) => f.rule.severity === "medium").length;
	const low = report.findings.length - high - medium;
	const hits = report.findings.length;
	const headline = hits === 0 ? "当前规则未命中已知风险" : report.level === "green" && low ? "可考虑使用，留意下列提示" : LEVEL_LABEL[report.level];
	return (
		<section className={"verdict " + report.level} aria-label="预检结论" aria-live="polite">
			<div className="decision">
				<p className="minor-label">{MARKET_LABEL[market]}市场 · 预检结论</p>
				<h2>{headline}</h2>
				<p className="hit-line">
					已命中 {hits} 项 · 待处理 {hits} 项
				</p>
				{origin}
			</div>
			<div className="risk-breakdown">
				<p className="minor-label">严重度</p>
				<div>
					{!!high && (
						<span>
							<i className="dot high" />
							{high} 项高风险
						</span>
					)}
					{!!medium && (
						<span>
							<i className="dot medium" />
							{medium} 项需评估
						</span>
					)}
					{!!low && (
						<span>
							<i className="dot low" />
							{low} 项注意
						</span>
					)}
					{!hits && (
						<span>
							<i className="dot green" />
							当前规则未命中
						</span>
					)}
				</div>
			</div>
			<div className="score">
				<div className="minor-label">基于当前知识库规则的预检评分</div>
				<div className="score-number">
					{before && before.score !== report.score && <small>{before.score} → </small>}
					<strong>{report.score}</strong>
					<span> / 100</span>
				</div>
				<p className="score-note">
					{report.score === 100 ? "100 表示当前规则未命中已知风险，不是合规认证，也不保证通过。" : "分数只反映已收录规则的扣分，不是投放许可。"}
				</p>
			</div>
			<div className="verdict-actions">{children}</div>
		</section>
	);
}

interface ScanProps {
	demo: AnyDemoCase;
	own?: UploadedMaterial;
	market: TargetMarket;
	mode?: Health["scan"];
	onMarketChange: (market: TargetMarket) => void;
	onImport: () => void;
	onRevise: () => void;
	onPlanLaunch: (handoff: LaunchHandoff) => void;
	onAdoptRewrite?: (material: UploadedMaterial, market: TargetMarket) => void;
	onSaveHistory?: (entry: { title: string; market: TargetMarket; summary: ScanHistorySummary }) => Promise<void> | void;
}

export function ScanView({ demo, own, market, mode, onMarketChange, onImport, onRevise, onPlanLaunch, onAdoptRewrite, onSaveHistory }: ScanProps) {
	const [variant, setVariant] = useState<Variant>("original");
	const [compare, setCompare] = useState(false);
	const [baselineOpen, setBaselineOpen] = useState(false);
	const [exportOpen, setExportOpen] = useState(false);
	const [savedHint, setSavedHint] = useState(false);
	const [latestEvidence, setLatestEvidence] = useState<ZhihuEvidenceResponse>();
	const [latestAudit, setLatestAudit] = useState<{ answer: string; source?: "live" | "snapshot"; model?: string }>();
	const [latestRewrite, setLatestRewrite] = useState<RewriteResponse>();
	const [adopting, setAdopting] = useState(false);
	const [localOwn, setLocalOwn] = useState<UploadedMaterial>();
	const [attempt, setAttempt] = useState(0);
	const [state, setState] = useState<FixtureState>();
	const activeOwn = own ?? localOwn;
	const scope = [demo.id, market, attempt].join("/");
	useEffect(() => {
		if (activeOwn) return;
		const controller = new AbortController();
		const fetchVariant = (v: Variant) => scan({ markets: [market], demo: { caseId: demo.id, variant: v } }, controller.signal);
		Promise.all([fetchVariant("original"), fetchVariant("localized")])
			.then(([original, localized]) => {
				if (controller.signal.aborted) return;
				setState({
					scope,
					signals: { original: original.signals, localized: localized.signals },
					source: preferScanSource([knownScanSource(original.source), knownScanSource(localized.source)]),
					model: original.model ?? localized.model,
					fallbackModel: Boolean(original.fallbackModel || localized.fallbackModel),
				});
			})
			.catch((e: unknown) => {
				if (!controller.signal.aborted) setState({ scope, error: e instanceof Error ? e.message : "读取检测结果失败。" });
			});
		return () => controller.abort();
	}, [demo.id, market, scope, activeOwn]);

	const coreMarket = isCoreMarket(market) ? market : undefined;
	const fixture = state?.scope === scope ? state : undefined;
	const signals = activeOwn?.signals ?? fixture?.signals?.[variant];
	const scanError = activeOwn ? undefined : fixture?.error;
	const result = signals && coreMarket ? assess(signals, [coreMarket]) : undefined;
	const report = result?.markets[0];
	const marketReports = signals ? assess(signals, ["KR", "US", "SG"]).markets : undefined;
	const before =
		coreMarket && activeOwn?.previousSignals
			? assess(activeOwn.previousSignals, [coreMarket]).markets[0]
			: !activeOwn && variant === "localized" && fixture?.signals && coreMarket
				? assess(fixture.signals.original, [coreMarket]).markets[0]
				: undefined;
	const assets = activeOwn?.assets ?? demo[variant].assets;
	const title = activeOwn?.title ?? demo.title;
	const industry = activeOwn?.industry ?? demo.industry;
	const source = activeOwn?.source ?? fixture?.source;
	const model = activeOwn?.model ?? fixture?.model;
	const fallbackModel = activeOwn?.fallbackModel ?? fixture?.fallbackModel;
	const phase = signals ? "ready" : scanError ? "error" : "pending";
	const origin = <OriginNote phase={phase} source={source} model={model} fallbackModel={fallbackModel} />;
	const showRevision = Boolean(
		(report && report.level !== "green" && (Boolean(activeOwn) || variant === "original")) || (!coreMarket && !activeOwn && variant === "original"),
	);
	const originalSignals = activeOwn ? undefined : (fixture?.signals?.original ?? demo.original.signals);
	const localizedSignals = activeOwn ? undefined : (fixture?.signals?.localized ?? demo.localized.signals);
	const compared =
		compare && coreMarket && originalSignals && localizedSignals
			? {
					before: assess(originalSignals, [coreMarket]).markets[0],
					after: assess(localizedSignals, [coreMarket]).markets[0],
				}
			: undefined;
	const plan = () => {
		if (!result || !report) return;
		onPlanLaunch(
			buildLaunchHandoff({
				segment: activeOwn ? "prosumer" : demo.segment,
				themes: result.themes,
				material: activeOwn?.title ?? title + "（" + demo[variant].label + "）",
				report,
				origin: source ?? "fallback",
				model,
				fallbackModel,
			}),
		);
	};
	const copyText = assets
		.filter((a) => a.kind === "copy")
		.map((a) => a.content)
		.join("\n\n");
	const pageText = assets
		.filter((a) => a.kind === "page")
		.map((a) => a.content)
		.join("\n\n");
	const signalIds = (signals ?? []).map((s) => s.signal);
	const l1RuleIds = report?.findings.map((f) => f.rule.id) ?? [];

	const handleAdoptRewrite = async (rewrite: RewriteResponse) => {
		if (adopting) return;
		setAdopting(true);
		try {
			const prevSignals = signals ?? [];
			const nextAssets: ScanAsset[] = [];
			const existingCopy = assets.find((a) => a.kind === "copy");
			const existingPage = assets.find((a) => a.kind === "page");
			for (const a of assets) {
				if (a.kind === "image") nextAssets.push(a);
			}
			if (rewrite.copy.trim()) {
				nextAssets.push({ id: existingCopy?.id ?? "copy", kind: "copy", label: existingCopy?.label ?? "发布文案（已改写）", content: rewrite.copy.trim() });
			}
			if (rewrite.page?.trim()) {
				nextAssets.push({ id: existingPage?.id ?? "page", kind: "page", label: existingPage?.label ?? "落地页备注（已改写）", content: rewrite.page.trim() });
			}
			const nextTitle = title.endsWith("（改写复检）") ? title : `${title}（改写复检）`;

			if (mode === "live" && coreMarket) {
				const liveRes = await scan({ markets: [market], assets: nextAssets });
				const prevScore = report?.score ?? 100;
				const nextReport = assess(liveRes.signals, [coreMarket]).markets[0];
				const nextMaterial: UploadedMaterial = {
					title: nextTitle,
					market,
					industry,
					assets: nextAssets,
					signals: liveRes.signals,
					previousSignals: prevSignals,
					adoptedMessage: `已采纳改写并完成实时自动复检（评分 ${prevScore} → ${nextReport?.score ?? 100}，命中风险 ${report?.findings.length ?? 0} → ${nextReport?.findings.length ?? 0}）。`,
					source: knownScanSource(liveRes.source),
					...(liveRes.model ? { model: liveRes.model } : {}),
					...(liveRes.fallbackModel ? { fallbackModel: true } : {}),
				};
				if (onAdoptRewrite) onAdoptRewrite(nextMaterial, market);
				else setLocalOwn(nextMaterial);
				return;
			}

			const textAssetIds = new Set(assets.filter((a) => a.kind !== "image").map((a) => a.id));
			const rechecked = coreMarket ? recheckSignalsAfterTextRewrite(prevSignals, rewrite.copy, rewrite.page ?? "", textAssetIds) : [];
			const nextReport = coreMarket ? assess(rechecked, [coreMarket]).markets[0] : undefined;
			const keptImageCount = rechecked.filter((s) => Boolean(s.box) || !textAssetIds.has(s.asset)).length;
			const adoptedMessage = coreMarket
				? `已采纳改写并完成离线文本复核（评分 ${report?.score ?? 100} → ${nextReport?.score ?? 100}，命中风险 ${report?.findings.length ?? 0} → ${nextReport?.findings.length ?? 0}${keptImageCount > 0 ? `；另有 ${keptImageCount} 项图片视觉信号未改动，需同步替换图片` : ""}）。`
				: "已采纳日本合规改写稿！当前素材已更新为修订文本，可直接在下方点击「开始直答二审」复核。";
			const nextMaterial: UploadedMaterial = {
				title: nextTitle,
				market,
				industry,
				assets: nextAssets,
				signals: rechecked,
				previousSignals: prevSignals,
				adoptedMessage,
				source: "offline",
			};
			if (onAdoptRewrite) onAdoptRewrite(nextMaterial, market);
			else setLocalOwn(nextMaterial);
		} finally {
			setAdopting(false);
		}
	};

	return (
		<div className="workspace-page">
			<div className="page-heading">
				<div className="heading-copy">
					<p className="context-line">
						{activeOwn ? "本次上传" : (demo.product ?? PRODUCT)}
						<span className="context-divider" />
						{activeOwn ? (
							"自有素材"
						) : demo.source ? (
							<a href={demo.source.url} target="_blank" rel="noreferrer" title="查看素材来源">
								真实案例 · {demo.source.label}
							</a>
						) : (
							"示例素材"
						)}
					</p>
					<h1>{title}</h1>
					<details className="fold-note">
						<summary>案例与规则边界说明</summary>
						<p className="purpose-line">
							Landfall 用确定性规则检查韩国、美国、新加坡高频红线，并用知乎实测与直答二审覆盖日本等长尾市场。
							{activeOwn
								? "下面是你上传或改写复检后的素材。"
								: demo.id === "kr-kv"
									? "这一例是 Apple 官网的 iPhone Air 主视觉，用来检查韩国手势。Mira Agent 仍是另外两个示例里的虚构产品。"
									: demo.id === "jp-hardware"
										? "这一例模拟深圳智能硬件上线日本众筹/亚马逊详情页，展示 L1 规则库未覆盖时如何触发知乎三轨长尾二审。"
										: `${PRODUCT} 是被检查的演示项目，不是这个工具。`}
						</p>
					</details>
				</div>
				<button className="button" onClick={onImport}>
					新建预检
				</button>
			</div>
			<section className="market-cards" aria-label="多市场规则与长尾评估">
				{(["KR", "US", "SG"] as const).map((code) => {
					const card = marketReports?.find((item) => item.market === code);
					const count = card ? `已命中 ${card.findings.length} 项` : "读取中";
					const dot = card ? (card.level === "red" ? "high" : card.level === "yellow" ? "medium" : "green") : "";
					return (
						<button
							key={code}
							type="button"
							className="market-card"
							data-level={card?.level ?? "pending"}
							aria-pressed={market === code}
							aria-label={`${MARKET_LABEL[code]}市场，${count}`}
							onClick={() => onMarketChange(code)}
						>
							<div className="market-card-head">
								<strong>
									{card && <i className={"dot " + dot} aria-hidden="true" />}
									{MARKET_LABEL[code]} · {code}
								</strong>
								{card && <span className="market-score">{card.score} 分</span>}
							</div>
							<span>{count}</span>
							{card && <span>待处理 {card.findings.length} 项</span>}
						</button>
					);
				})}
				<button
					type="button"
					className="market-card"
					data-level="longtail"
					aria-pressed={market === "JP"}
					aria-label="日本市场，长尾知乎二审"
					onClick={() => onMarketChange("JP")}
				>
					<div className="market-card-head">
						<strong>
							<i className="dot medium" aria-hidden="true" />
							日本 · JP
						</strong>
						<span className="market-score">长尾二审</span>
					</div>
					<span>L1 规则未覆盖</span>
					<span>交由知乎直答排查</span>
				</button>
			</section>
			<details className="fold-note">
				<summary>{!coreMarket ? "长尾市场评估说明" : "跨市场规则评估说明"}</summary>
				<p className="cross-market-note">
					{!coreMarket
						? `${TARGET_MARKET_LABEL[market]}不在轨道 1 静态规则覆盖范围内，系统拒绝给出虚高 100 分，已自动切换至下方知乎社区实测与直答长尾二审。`
						: signals && market !== (activeOwn?.market ?? demo.focus)
							? `同批信号的跨市场规则评估：下面把当前素材已识别的信号套用到${MARKET_LABEL[coreMarket]}规则，不是对${MARKET_LABEL[coreMarket]}重新做了一次完整感知。`
							: `前三张卡使用同一批已识别信号分别套用韩国、美国、新加坡的规则；日本卡走轨道 2/3 长尾二审。当前是${activeOwn ? "这次检测选定的市场" : "示例焦点"}${TARGET_MARKET_LABEL[activeOwn?.market ?? demo.focus]}。换市场只换规则，不重新感知。`}
				</p>
			</details>
			<div className="review-toolbar">
				<div className="review-properties">
					<MarketSelect value={market} onChange={onMarketChange} />
					{!activeOwn && !compare && (
						<div className="property">
							<span>版本</span>
							<div className="segmented" role="group" aria-label="素材版本">
								{(["original", "localized"] as const).map((v) => (
									<button key={v} aria-pressed={variant === v} onClick={() => setVariant(v)}>
										{demo[v].label}
									</button>
								))}
							</div>
						</div>
					)}
					{!activeOwn && compare && (
						<button type="button" className="button" onClick={() => setCompare(false)}>
							返回单版预检
						</button>
					)}
					<div className="toolbar-extras">
						<button type="button" className="button" onClick={() => setBaselineOpen(true)}>
							对照：直接问通用大模型
						</button>
						<button type="button" className="button" onClick={() => setExportOpen(true)}>
							导出体检单
						</button>
						{onSaveHistory && (
							<button
								type="button"
								className="button"
								onClick={() => {
									void Promise.resolve(
										onSaveHistory({
											title,
											market,
											summary: {
												market,
												industry,
												...(report ? { score: report.score } : {}),
												findingsCount: report?.findings.length ?? 0,
												ruleIds: l1RuleIds,
												source,
												...(!activeOwn ? { demoId: demo.id } : {}),
												...(copyText ? { copySnippet: copyText.slice(0, 400) } : {}),
												...(pageText ? { pageSnippet: pageText.slice(0, 400) } : {}),
											},
										}),
									).then(() => {
										setSavedHint(true);
										setTimeout(() => setSavedHint(false), 2000);
									});
								}}
							>
								{savedHint ? "已保存记录" : "保存体检记录"}
							</button>
						)}
					</div>
				</div>
			</div>
			{!coreMarket ? (
				<section className="verdict yellow longtail-verdict" aria-label="预检结论" aria-live="polite">
					<div className="decision">
						<p className="minor-label">{TARGET_MARKET_LABEL[market]}市场 · 轨道 1 边界提示</p>
						<h2>L1 静态规则未覆盖 · 请看知乎直答长尾二审</h2>
						<p className="hit-line">不给虚高 100 分 · 已切换至轨道 2 知乎实测与轨道 3 直答推理</p>
						{origin}
					</div>
					<div className="score">
						<div className="minor-label">轨道 1 静态规则覆盖</div>
						<div className="score-number">
							<strong>长尾</strong>
						</div>
						<p className="score-note">当前硬规则库覆盖韩/美/新；日本《景品表示法》《薬機法》等法规风险由下方知乎三轨实时排查。</p>
					</div>
					<div className="verdict-actions">
						{showRevision && !compare && (
							<button className="button primary" onClick={() => setCompare(true)}>
								比较原版与修订示例
								<Icon name="arrow" size={14} />
							</button>
						)}
						{activeOwn && (
							<button className="button" onClick={onRevise}>
								修改并复检
							</button>
						)}
					</div>
				</section>
			) : compared?.before && compared.after ? (
				<section className={"verdict " + compared.after.level} aria-label="预检结论" aria-live="polite">
					<div className="decision">
						<p className="minor-label">{MARKET_LABEL[coreMarket]}市场 · 原版与本地化修订示例</p>
						<h2>
							{compared.before.findings.length} 项已知风险 → {compared.after.findings.length} 项已命中风险
						</h2>
						<p className="hit-line">
							原版已命中 {compared.before.findings.length} 项 · 修订示例待处理 {compared.after.findings.length} 项
						</p>
						{origin}
					</div>
					<div className="score">
						<div className="minor-label">基于当前知识库规则的预检评分</div>
						<div className="score-number">
							<small>{compared.before.score} → </small>
							<strong>{compared.after.score}</strong>
							<span> / 100</span>
						</div>
						<p className="score-note">
							{compared.after.score === 100
								? "100 表示当前规则未命中已知风险，不是合规认证，也不保证通过。"
								: "分数只反映已收录规则的扣分，不是投放许可。"}
						</p>
					</div>
					<div className="verdict-actions">
						<button className="button primary" onClick={plan}>
							查看发布排期
							<Icon name="arrow" size={14} />
						</button>
					</div>
				</section>
			) : (
				<Verdict report={report} before={before} market={coreMarket} error={scanError} origin={origin} retry={() => setAttempt((n) => n + 1)}>
					{showRevision && !compare && (
						<button
							className="button primary"
							title={activeOwn ? undefined : "打开预置的本地化修订示例。这不会自动改写素材，也不是现场生成。"}
							onClick={activeOwn ? onRevise : () => setCompare(true)}
						>
							{activeOwn ? "修改并复检" : "比较原版与修订示例"}
							<Icon name="arrow" size={14} />
						</button>
					)}
					<button className={showRevision && !compare ? "plan-link" : "button primary"} onClick={plan}>
						查看发布排期
						<Icon name="arrow" size={14} />
					</button>
					{activeOwn && !showRevision && (
						<button className="plan-link" onClick={onRevise}>
							编辑并复检
						</button>
					)}
				</Verdict>
			)}
			{compare && !activeOwn && (
				<CompareBoard
					demo={demo}
					market={market}
					originalSignals={fixture?.signals?.original ?? demo.original.signals}
					localizedSignals={fixture?.signals?.localized ?? demo.localized.signals}
				/>
			)}
			{!compare && (
				<ReviewPanel
					key={market + "/" + variant + "/" + (activeOwn ? "own" : "demo")}
					assets={assets}
					signals={signals ?? []}
					before={before}
					report={report}
					result={result}
					market={market}
					error={scanError}
					illustrative={!activeOwn}
				/>
			)}
			{!compare && (
				<RewritePanel
					market={market}
					industry={industry}
					title={title}
					copy={copyText}
					page={pageText}
					l1RuleIds={l1RuleIds}
					adopting={adopting}
					adoptedMessage={activeOwn?.adoptedMessage}
					onAdopt={(rewrite) => void handleAdoptRewrite(rewrite)}
					onRewriteGenerated={setLatestRewrite}
				/>
			)}
			<ZhihuTrackPanel
				market={market}
				industry={industry}
				title={title}
				copy={copyText}
				page={pageText}
				signals={signalIds}
				l1RuleIds={l1RuleIds}
				onEvidenceLoaded={setLatestEvidence}
				onAuditUpdated={setLatestAudit}
			/>
			{baselineOpen && (
				<BaselineCompareDialog
					demoId={activeOwn ? undefined : demo.id}
					market={market}
					title={title}
					copy={copyText}
					page={pageText}
					report={report}
					onClose={() => setBaselineOpen(false)}
				/>
			)}
			{exportOpen && (
				<ExportReportDialog
					input={{
						title,
						product: activeOwn ? undefined : (demo.product ?? PRODUCT),
						market,
						industry,
						source,
						model,
						copy: copyText,
						page: pageText,
						report,
						marketReports,
						evidence: latestEvidence,
						auditAnswer: latestAudit?.answer,
						auditSource: latestAudit?.source,
						auditModel: latestAudit?.model,
						rewrite: latestRewrite,
					}}
					onClose={() => setExportOpen(false)}
				/>
			)}
		</div>
	);
}
