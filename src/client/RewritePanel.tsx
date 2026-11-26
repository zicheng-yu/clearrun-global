import { useEffect, useRef, useState } from "react";
import { TARGET_MARKET_LABEL, type Industry, type TargetMarket } from "../shared/knowledge.ts";
import { diffLines, type RewriteResponse, type RewriteSource } from "../shared/rewrite.ts";
import { requestRewrite } from "./api.ts";
import { Icon } from "./Icon.tsx";

const SOURCE_LABEL: Record<RewriteSource, string> = {
	zhida: "知乎直答实时改写",
	openrouter: "多模态网关实时改写",
	snapshot: "离线快照改写",
};

interface RewritePanelProps {
	market: TargetMarket;
	industry?: Industry;
	title: string;
	copy: string;
	page: string;
	l1RuleIds: string[];
	adopting?: boolean;
	adoptedMessage?: string;
	onAdopt: (rewrite: RewriteResponse) => void;
	onRewriteGenerated?: (rewrite?: RewriteResponse) => void;
}

export function RewritePanel({
	market,
	industry,
	title,
	copy,
	page,
	l1RuleIds,
	adopting,
	adoptedMessage,
	onAdopt,
	onRewriteGenerated,
}: RewritePanelProps) {
	const [instruction, setInstruction] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [result, setResult] = useState<RewriteResponse>();
	const [copied, setCopied] = useState(false);
	const controllerRef = useRef<AbortController | undefined>(undefined);

	const contextKey = `${market}|${title}|${copy}|${page}`;
	useEffect(() => {
		controllerRef.current?.abort();
		setResult(undefined);
		onRewriteGenerated?.(undefined);
		setError("");
		setBusy(false);
	}, [contextKey]);

	useEffect(() => () => controllerRef.current?.abort(), []);

	const hasText = Boolean(copy.trim() || page.trim());

	const handleGenerate = async () => {
		if (!hasText || busy) return;
		controllerRef.current?.abort();
		const controller = new AbortController();
		controllerRef.current = controller;
		setBusy(true);
		setError("");
		setCopied(false);
		try {
			const res = await requestRewrite(
				{
					market,
					industry,
					title,
					copy: copy || undefined,
					page: page || undefined,
					l1RuleIds,
					instruction: instruction.trim() || undefined,
				},
				controller.signal,
			);
			if (!controller.signal.aborted) {
				setResult(res);
				onRewriteGenerated?.(res);
			}
		} catch (err) {
			if (!controller.signal.aborted) {
				setError(err instanceof Error ? err.message : "生成合规改写失败，请重试。");
			}
		} finally {
			if (!controller.signal.aborted) setBusy(false);
		}
	};

	const handleCopyText = async () => {
		if (!result) return;
		const text = [result.copy, result.page ? `\n---\n落地页备注：\n${result.page}` : ""].filter(Boolean).join("");
		try {
			await navigator.clipboard?.writeText(text);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			// Ignore clipboard permission errors in non-HTTPS contexts
		}
	};

	const copyDiff = result ? diffLines(copy, result.copy) : [];
	const pageDiff = result && (page || result.page) && (result.page ?? "") !== page ? diffLines(page, result.page ?? "") : [];

	return (
		<section className="rewrite-panel" aria-label="合规改写与 Diff 复检">
			<div className="rewrite-head">
				<div>
					<p className="minor-label">Beat 3 · 合规改写与自动复检闭环</p>
					<h2>针对{TARGET_MARKET_LABEL[market]}规则生成合规改写与 Diff</h2>
					<p className="zhihu-sub">
						按已命中的法规与风险点做最小必要改写，保留核心卖点并展示逐行 Diff；一键采纳后立即复检验证风险是否消除。
					</p>
				</div>
				{result && (
					<span className={"zhihu-badge " + (result.source === "snapshot" ? "snapshot" : "live")}>
						{SOURCE_LABEL[result.source]}
						{result.model ? ` · ${result.model}` : ""}
					</span>
				)}
			</div>

			<form
				className="rewrite-controls"
				onSubmit={(e) => {
					e.preventDefault();
					void handleGenerate();
				}}
			>
				<input
					type="text"
					value={instruction}
					onChange={(e) => setInstruction(e.target.value)}
					placeholder="可选改写偏好（例如：保留早鸟价格卖点、保持克制科技感、补齐非医疗器械免责）"
					maxLength={300}
					disabled={!hasText || busy}
				/>
				<button type="submit" className="button primary" disabled={!hasText || busy}>
					{busy ? "生成改写中…" : result ? "重新生成改写" : "生成合规改写与 Diff"}
				</button>
			</form>

			{!hasText && <p className="zhihu-note">当前素材没有可改写的文本或落地页备注（若为纯视觉图片风险，需替换图片后重新预检）。</p>}
			{error && (
				<p className="error-text" role="alert">
					{error}
				</p>
			)}
			{adoptedMessage && (
				<p className="rewrite-adopted-banner" role="status">
					<Icon name="check" size={14} />
					<span>{adoptedMessage}</span>
				</p>
			)}

			{result && (
				<div className="rewrite-result">
					<div className="diff-group">
						<h3>发布文案 Diff</h3>
						<div className="diff-view" role="region" aria-label="发布文案逐行差异">
							{copyDiff.map((line, idx) => (
								<div key={idx} className={"diff-line " + line.kind}>
									<span className="diff-sign" aria-hidden="true">
										{line.kind === "del" ? "-" : line.kind === "add" ? "+" : " "}
									</span>
									<span className="diff-text">{line.text}</span>
								</div>
							))}
						</div>
					</div>

					{pageDiff.length > 0 && (
						<div className="diff-group">
							<h3>落地页与资质备注 Diff</h3>
							<div className="diff-view" role="region" aria-label="落地页备注逐行差异">
								{pageDiff.map((line, idx) => (
									<div key={idx} className={"diff-line " + line.kind}>
										<span className="diff-sign" aria-hidden="true">
											{line.kind === "del" ? "-" : line.kind === "add" ? "+" : " "}
										</span>
										<span className="diff-text">{line.text}</span>
									</div>
								))}
							</div>
						</div>
					)}

					{result.changes.length > 0 && (
						<div className="rewrite-changes">
							<h3>修改依据（{result.changes.length} 处）</h3>
							<ul>
								{result.changes.map((c, idx) => (
									<li key={idx}>
										{c.ruleRef && <span className="mono">{c.ruleRef}</span>}
										<strong>{c.reason}</strong>
										<div className="change-pair">
											{c.before && <del>{c.before}</del>}
											{c.after && <ins>{c.after}</ins>}
										</div>
									</li>
								))}
							</ul>
						</div>
					)}

					{result.notes.length > 0 && (
						<ul className="rewrite-notes">
							{result.notes.map((n, idx) => (
								<li key={idx}>{n}</li>
							))}
						</ul>
					)}

					<div className="rewrite-actions">
						<button type="button" className="button primary" disabled={adopting} onClick={() => onAdopt(result)}>
							{adopting ? "自动复检中…" : "采纳改写并自动复检"}
							<Icon name="arrow" size={14} />
						</button>
						<button type="button" className="button" onClick={() => void handleCopyText()}>
							{copied ? "已复制改写稿" : "复制改写稿"}
						</button>
					</div>
				</div>
			)}
		</section>
	);
}
