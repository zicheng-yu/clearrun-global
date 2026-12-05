import { useEffect, useRef, useState, type ReactNode } from "react";
import { TARGET_MARKET_LABEL, isCoreMarket, type Industry, type TargetMarket } from "../shared/knowledge.ts";
import type {
	ZhidaModel,
	ZhihuContentItem,
	ZhihuEvidenceResponse,
	ZhihuKnowledgeBasesResponse,
	ZhihuKnowledgeSearchResponse,
} from "../shared/zhihu.ts";
import { fetchZhihuEvidence, fetchZhihuKnowledgeBases, searchZhihuKnowledge, streamZhihuAudit } from "./api.ts";
import { Icon } from "./Icon.tsx";

interface Props {
	market: TargetMarket;
	industry?: Industry;
	title: string;
	copy?: string;
	page?: string;
	signals: string[];
	l1RuleIds: string[];
	onEvidenceLoaded?: (evidence?: ZhihuEvidenceResponse) => void;
	onAuditUpdated?: (audit?: { answer: string; source?: "live" | "snapshot"; model?: string }) => void;
}

const SOURCE_BADGE: Record<ZhihuEvidenceResponse["source"], { label: string; detail: string }> = {
	live: { label: "知乎实时检索", detail: "已实时调用知乎搜索与全网实时库" },
	cache: { label: "知乎缓存命中", detail: "命中 D1 近期知乎检索缓存（24 小时 TTL）" },
	snapshot: { label: "离线演示快照", detail: "未配置 ZHIHU_ACCESS_SECRET 或上游降级；配置密钥后自动切知乎实时检索" },
};

const MODEL_OPTIONS: Array<{ id: ZhidaModel; label: string }> = [
	{ id: "zhida-thinking-1p5", label: "直答 · 深度思考" },
	{ id: "zhida-agent", label: "直答 · Agent" },
	{ id: "zhida-fast-1p5", label: "直答 · 快速" },
];

function renderInline(text: string): ReactNode[] {
	const parts: ReactNode[] = [];
	const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
	let last = 0;
	let match: RegExpExecArray | null;
	let key = 0;
	while ((match = regex.exec(text)) !== null) {
		if (match.index > last) parts.push(text.slice(last, match.index));
		const token = match[0];
		if (token.startsWith("**")) parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
		else if (token.startsWith("`")) parts.push(<code key={key++} className="mono">{token.slice(1, -1)}</code>);
		last = match.index + token.length;
	}
	if (last < text.length) parts.push(text.slice(last));
	return parts;
}

/** Lightweight XSS-safe Markdown block renderer for Zhida streaming audit output. */
function AuditMarkdown({ text }: { text: string }) {
	const lines = text.split(/\r?\n/);
	const nodes: ReactNode[] = [];
	let listItems: string[] = [];
	let key = 0;

	const flushList = () => {
		if (!listItems.length) return;
		nodes.push(
			<ul key={`ul-${key++}`}>
				{listItems.map((item, idx) => (
					<li key={idx}>{renderInline(item)}</li>
				))}
			</ul>,
		);
		listItems = [];
	};

	for (const raw of lines) {
		const line = raw.trim();
		if (!line) {
			flushList();
			continue;
		}
		if (line === "---") {
			flushList();
			nodes.push(<hr key={`hr-${key++}`} />);
			continue;
		}
		if (line.startsWith("- ") || line.startsWith("* ")) {
			listItems.push(line.slice(2));
			continue;
		}
		flushList();
		if (line.startsWith("#### ")) nodes.push(<h4 key={`h4-${key++}`}>{renderInline(line.slice(5))}</h4>);
		else if (line.startsWith("### ")) nodes.push(<h3 key={`h3-${key++}`}>{renderInline(line.slice(4))}</h3>);
		else if (line.startsWith("> ")) nodes.push(<blockquote key={`bq-${key++}`}>{renderInline(line.slice(2))}</blockquote>);
		else nodes.push(<p key={`p-${key++}`}>{renderInline(line)}</p>);
	}
	flushList();
	return <div className="audit-markdown">{nodes}</div>;
}

function EvidenceCard({ item }: { item: ZhihuContentItem }) {
	const [expanded, setExpanded] = useState(false);
	const isLong = item.excerpt.length > 72 || item.comments.length > 0;
	return (
		<article className="evidence-card" data-origin={item.origin}>
			<div className="evidence-head">
				<span className={"evidence-tag " + item.origin}>{item.origin === "zhihu" ? "知乎实测" : "全网事实"}</span>
				{item.authorBadgeText && <span className="evidence-badge">{item.authorBadgeText}</span>}
				{item.authorityLevel && <span className="evidence-auth">权威度 L{item.authorityLevel}</span>}
			</div>
			<h4>
				{item.url ? (
					<a href={item.url} target="_blank" rel="noreferrer">
						{item.title}
						<Icon name="external" size={12} />
					</a>
				) : (
					item.title
				)}
			</h4>
			<p className={"evidence-excerpt" + (isLong && !expanded ? " clamped" : "")}>{item.excerpt}</p>
			<div className="evidence-meta">
				<span>{item.authorName}</span>
				{item.origin === "zhihu" && item.voteUpCount > 0 && <span>{item.voteUpCount} 赞同</span>}
				{item.origin === "zhihu" && item.commentCount > 0 && <span>{item.commentCount} 评论</span>}
				{isLong && (
					<button type="button" className="fold-toggle" onClick={() => setExpanded((v) => !v)}>
						{expanded ? "收起" : "展开全文"}
					</button>
				)}
			</div>
			{item.comments.length > 0 && expanded && (
				<p className="evidence-comment">
					<span>精选评论</span>
					{item.comments[0]}
				</p>
			)}
		</article>
	);
}

export function ZhihuTrackPanel({ market, industry, title, copy, page, signals, l1RuleIds, onEvidenceLoaded, onAuditUpdated }: Props) {
	const [evidence, setEvidence] = useState<ZhihuEvidenceResponse>();
	const [evidenceLoading, setEvidenceLoading] = useState(false);
	const [model, setModel] = useState<ZhidaModel>("zhida-thinking-1p5");
	const [auditBusy, setAuditBusy] = useState(false);
	const [auditMeta, setAuditMeta] = useState<{ source: "live" | "snapshot"; reason?: string; model?: string }>();
	const [reasoning, setReasoning] = useState("");
	const [answer, setAnswer] = useState("");
	const [auditError, setAuditError] = useState("");
	const [followUp, setFollowUp] = useState("");
	const [kbBases, setKbBases] = useState<ZhihuKnowledgeBasesResponse>();
	const [kbSelectedId, setKbSelectedId] = useState("");
	const [kbQuery, setKbQuery] = useState("");
	const [kbBusy, setKbBusy] = useState(false);
	const [kbError, setKbError] = useState("");
	const [kbResult, setKbResult] = useState<ZhihuKnowledgeSearchResponse>();
	const auditAbort = useRef<AbortController | undefined>(undefined);

	const signalsKey = [...signals].sort().join(",");
	const isLongTail = !isCoreMarket(market);

	useEffect(() => {
		const controller = new AbortController();
		setEvidenceLoading(true);
		fetchZhihuEvidence({ market, signals: signalsKey ? signalsKey.split(",") : [] }, controller.signal)
			.then((data) => {
				if (!controller.signal.aborted) {
					setEvidence(data);
					onEvidenceLoaded?.(data);
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setEvidence(undefined);
					onEvidenceLoaded?.(undefined);
				}
			})
			.finally(() => {
				if (!controller.signal.aborted) setEvidenceLoading(false);
			});
		return () => controller.abort();
	}, [market, signalsKey]);

	// Reset audit state when switching market or material.
	useEffect(() => {
		auditAbort.current?.abort();
		setAuditBusy(false);
		setAuditMeta(undefined);
		setReasoning("");
		setAnswer("");
		setAuditError("");
		setFollowUp("");
		setKbResult(undefined);
		setKbError("");
		onAuditUpdated?.(undefined);
	}, [market, title, copy]);

	useEffect(() => {
		if (!answer) return;
		onAuditUpdated?.({ answer, source: auditMeta?.source, model: auditMeta?.model });
	}, [answer, auditMeta]);

	const loadKnowledgeBases = async () => {
		if (kbBases) return;
		const data = await fetchZhihuKnowledgeBases().catch(() => undefined);
		if (data) {
			setKbBases(data);
			const def = data.items.find((b) => b.isDefault) ?? data.items[0];
			if (def) setKbSelectedId(def.knowledgeBaseId);
		}
	};

	const runKnowledgeSearch = async () => {
		if (kbBusy) return;
		const q = kbQuery.trim() || `${TARGET_MARKET_LABEL[market]} ${title} 合规规范`.slice(0, 120);
		setKbBusy(true);
		setKbError("");
		try {
			const res = await searchZhihuKnowledge({
				query: q,
				...(kbSelectedId && /^\d+$/.test(kbSelectedId) ? { knowledgeBaseIds: [kbSelectedId] } : { recallScopes: ["personal"] }),
				limit: 5,
			});
			setKbResult(res);
		} catch (e: unknown) {
			setKbError(e instanceof Error ? e.message : "知识库检索失败，请稍后重试。");
		} finally {
			setKbBusy(false);
		}
	};

	const runAudit = async (followUpText?: string) => {
		auditAbort.current?.abort();
		const controller = new AbortController();
		auditAbort.current = controller;
		setAuditBusy(true);
		setAuditError("");
		const isFollowUp = Boolean(followUpText?.trim());
		if (!isFollowUp) {
			setReasoning("");
			setAnswer("");
			setAuditMeta(undefined);
		} else {
			setReasoning((prev) => (prev ? prev + "\n\n---\n" : ""));
			setAnswer((prev) => prev + `\n\n---\n\n**追问**：${followUpText?.trim()}\n\n`);
			setFollowUp("");
		}
		try {
			await streamZhihuAudit(
				{
					market,
					industry,
					title,
					copy,
					page,
					l1RuleIds,
					signals,
					model,
					...(isFollowUp ? { followUp: followUpText?.trim(), previousAudit: answer } : {}),
				},
				{
					onMeta: (meta) => setAuditMeta(meta),
					onReasoning: (delta) => setReasoning((prev) => prev + delta),
					onContent: (delta) => setAnswer((prev) => prev + delta),
					onError: (msg) => setAuditError(msg),
				},
				controller.signal,
			);
		} catch (e: unknown) {
			if (!controller.signal.aborted) {
				setAuditError(e instanceof Error ? e.message : "知乎直答调用失败，请稍后重试。");
			}
		} finally {
			if (!controller.signal.aborted) setAuditBusy(false);
		}
	};

	const badge = evidence ? SOURCE_BADGE[evidence.source] : undefined;

	return (
		<section className="zhihu-track" aria-label="知乎三轨实测与长尾二审">
			<div className="zhihu-track-head">
				<h2>{TARGET_MARKET_LABEL[market]}市场 · 知乎社区实测与直答二审</h2>
				{badge && (
					<span className={"zhihu-source-pill " + evidence?.source} title={badge.detail}>
						{badge.label}
					</span>
				)}
			</div>

			<div className="audit-panel" data-priority={isLongTail || l1RuleIds.length === 0 ? "high" : "normal"}>
				<div className="audit-bar">
					<div>
						<h3>轨道 3 · 知乎直答长尾盲区二审</h3>
						<p className="audit-sub">
							{isLongTail
								? `${TARGET_MARKET_LABEL[market]}不在轨道 1 静态硬规则覆盖范围内，点击发起直答深度二审，排查《景品表示法》《薬機法》等长尾合规红线。`
								: "排查 17 条静态硬规则之外的长尾盲区（平台审核、定价表达、当地评论区槽点），并支持追问。"}
						</p>
					</div>
					<div className="audit-controls">
						<select
							aria-label="知乎直答模型档位"
							value={model}
							disabled={auditBusy}
							onChange={(e) => setModel(e.target.value as ZhidaModel)}
						>
							{MODEL_OPTIONS.map((opt) => (
								<option key={opt.id} value={opt.id}>
									{opt.label}
								</option>
							))}
						</select>
						<button type="button" className="button primary" disabled={auditBusy} onClick={() => void runAudit()}>
							{auditBusy ? "直答推演中…" : answer ? "重新发起直答二审" : "启动知乎直答二审"}
							<Icon name="arrow" size={14} />
						</button>
					</div>
				</div>

				{auditMeta && (
					<p className="audit-origin" data-source={auditMeta.source}>
						<strong>{auditMeta.source === "live" ? "知乎直答实时流式" : "直答离线演示快照"}</strong>
						<span>
							{auditMeta.model ? `模型 ${auditMeta.model}` : ""}
							{auditMeta.source === "snapshot" ? " · 配置 ZHIHU_ACCESS_SECRET 后自动切换知乎直答实时推理" : ""}
						</span>
					</p>
				)}

				{reasoning && (
					<details className="audit-thinking" open={auditBusy}>
						<summary>{auditBusy ? "深度思考过程（流式推演中…）" : "查看深度思考过程"}</summary>
						<pre>{reasoning}</pre>
					</details>
				)}

				{answer && (
					<div className="audit-output" aria-live="polite">
						<AuditMarkdown text={answer} />
					</div>
				)}

				{auditError && (
					<p role="alert" className="error-text">
						{auditError}
					</p>
				)}

				{answer && !auditBusy && (
					<form
						className="audit-followup"
						onSubmit={(e) => {
							e.preventDefault();
							if (followUp.trim()) void runAudit(followUp);
						}}
					>
						<input
							type="text"
							value={followUp}
							maxLength={400}
							placeholder="继续追问直答，例如：如果只面向日本极客众筹圈层，这句话还有风险吗？"
							onChange={(e) => setFollowUp(e.target.value)}
						/>
						<button type="submit" className="button" disabled={!followUp.trim()}>
							追问
						</button>
					</form>
				)}
			</div>

			<div className="evidence-section">
				<div className="section-head">
					<h3 className="section-title">轨道 2 · 知乎社区避坑实测 × 全网实时事实</h3>
					{evidence && (
						<span className="section-meta mono">
							知乎检索：{evidence.zhihuQuery.slice(0, 28)}
							{evidence.zhihuQuery.length > 28 ? "…" : ""}
						</span>
					)}
				</div>
				{evidenceLoading && !evidence && <p className="muted">正在检索知乎社区实测与全网监管事实…</p>}
				{evidence && (
					<div className="evidence-grid">
						{evidence.zhihuItems.map((item) => (
							<EvidenceCard key={item.origin + "-" + item.contentId + "-" + item.title} item={item} />
						))}
						{evidence.globalItems.map((item) => (
							<EvidenceCard key={item.origin + "-" + item.contentId + "-" + item.title} item={item} />
						))}
					</div>
				)}
				{evidence?.source === "snapshot" && (
					<details className="fold-note">
						<summary>离线快照说明</summary>
						<p className="scope-note">
							当前未配置 <code>ZHIHU_ACCESS_SECRET</code>（{evidence.reason === "rate_limited" ? "已触发知乎限流降级" : "离线/快照模式"}
							），以上知乎条目为演示快照，外部监管链接均为真实官方出处。填入密钥后将实时检索知乎问答与全网实时库。
						</p>
					</details>
				)}
			</div>

			<details
				className="kb-drawer"
				onToggle={(e) => {
					if ((e.currentTarget as HTMLDetailsElement).open) void loadKnowledgeBases();
				}}
			>
				<summary>
					<span>扩展能力 · 检索团队私有知乎知识库（RAG）</span>
					<small>接入 POST /api/v1/knowledge/search，核对品牌内部出海规范</small>
				</summary>
				<div className="kb-drawer-body">
					<form
						className="kb-search-bar"
						onSubmit={(e) => {
							e.preventDefault();
							void runKnowledgeSearch();
						}}
					>
						{kbBases && kbBases.items.length > 0 && (
							<select
								aria-label="选择知乎知识库"
								value={kbSelectedId}
								onChange={(e) => setKbSelectedId(e.target.value)}
							>
								{kbBases.items.map((base) => (
									<option key={base.knowledgeBaseId} value={base.knowledgeBaseId}>
										{base.name}（{base.contentCount} 篇）
									</option>
								))}
							</select>
						)}
						<input
							type="text"
							value={kbQuery}
							onChange={(e) => setKbQuery(e.target.value)}
							placeholder={`输入品牌规范检索词（默认：${TARGET_MARKET_LABEL[market]} ${title.slice(0, 14)} 合规规范）`}
							maxLength={200}
						/>
						<button type="submit" className="button" disabled={kbBusy}>
							{kbBusy ? "检索中…" : "检索私有知识库"}
						</button>
					</form>
					{kbError && (
						<p className="error-text" role="alert">
							{kbError}
						</p>
					)}
					{kbResult && (
						<div className="kb-results" role="region" aria-label="知乎知识库检索命中">
							<div className="kb-results-head">
								<span className={"zhihu-badge " + (kbResult.source === "live" ? "live" : "snapshot")}>
									{kbResult.source === "live" ? "知乎知识库实时召回" : "知识库离线演示快照"}
								</span>
								<span className="mono">检索词：{kbResult.query}</span>
							</div>
							{kbResult.items.length === 0 ? (
								<p className="muted">当前知识库未召回匹配片段。</p>
							) : (
								<ul className="kb-hit-list">
									{kbResult.items.map((hit) => (
										<li key={hit.recallContentId + "-" + hit.title}>
											<strong>
												{hit.originUrl ? (
													<a href={hit.originUrl} target="_blank" rel="noreferrer">
														{hit.title}
														<Icon name="external" size={12} />
													</a>
												) : (
													hit.title
												)}
											</strong>
											{hit.content.map((chunk, i) => (
												<p key={i}>{chunk}</p>
											))}
										</li>
									))}
								</ul>
							)}
						</div>
					)}
				</div>
			</details>
		</section>
	);
}
