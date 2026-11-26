import { useState } from "react";
import { isCoreMarket, MARKET_LABEL, TARGET_MARKET_LABEL } from "../shared/knowledge.ts";
import { buildPrecheckReportMarkdown, type PrecheckReportInput } from "../shared/report.ts";
import { Dialog } from "./ui.tsx";

interface ExportReportDialogProps {
	input: PrecheckReportInput;
	onClose: () => void;
}

export function ExportReportDialog({ input, onClose }: ExportReportDialogProps) {
	const [copied, setCopied] = useState(false);
	const markdown = buildPrecheckReportMarkdown(input);

	const handleCopy = async () => {
		try {
			await navigator.clipboard?.writeText(markdown);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			// Ignore clipboard failures in restricted environments
		}
	};

	const handleDownload = () => {
		const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		const day = new Date().toISOString().slice(0, 10);
		a.href = url;
		a.download = `landfall-report-${input.market.toLowerCase()}-${day}.md`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(url);
	};

	return (
		<Dialog title="导出多市场出海宣发体检单" wide onClose={onClose}>
			<div className="dialog-body export-body">
				<article className="share-card" aria-label="可分享体检摘要卡片">
					<div className="share-card-head">
						<div>
							<p className="minor-label">Landfall · 多市场宣发预检卡片</p>
							<h3>{input.title}</h3>
						</div>
						<span className="zhihu-badge live">主检：{TARGET_MARKET_LABEL[input.market]} · {input.market}</span>
					</div>
					<div className="share-card-grid">
						{(["KR", "US", "SG"] as const).map((code) => {
							const r = input.marketReports?.find((m) => m.market === code);
							return (
								<div key={code} className="share-market-pill" data-level={r?.level ?? "pending"}>
									<span>{MARKET_LABEL[code]} · {code}</span>
									<strong>{r ? `${r.score} 分` : "—"}</strong>
									<small>{r ? `命中 ${r.findings.length} 项` : "未运行"}</small>
								</div>
							);
						})}
						<div className="share-market-pill" data-level="longtail">
							<span>日本 · JP</span>
							<strong>长尾二审</strong>
							<small>{input.auditAnswer ? "已附直答结论" : "L1 未覆盖"}</small>
						</div>
					</div>
					<p className="share-card-summary">
						{isCoreMarket(input.market) && input.report
							? `${TARGET_MARKET_LABEL[input.market]}轨道 1 命中 ${input.report.findings.length} 项（${input.report.score}/100）`
							: `${TARGET_MARKET_LABEL[input.market]}属长尾市场（拒给虚高 100 分，转交知乎三轨排查）`}
						{input.evidence ? ` · 已挂靠 ${input.evidence.zhihuItems.length + input.evidence.globalItems.length} 条知乎/官方溯源` : ""}
						{input.rewrite ? ` · 已附 ${input.rewrite.changes.length} 处合规改写依据` : ""}
					</p>
				</article>

				<div className="export-actions">
					<button type="button" className="button primary" onClick={() => void handleCopy()}>
						{copied ? "已复制 Markdown 体检单" : "复制 Markdown 体检单"}
					</button>
					<button type="button" className="button" onClick={handleDownload}>
						下载 .md 文件
					</button>
				</div>

				<div className="export-preview">
					<span className="minor-label">Markdown 原文预览</span>
					<pre aria-label="Markdown 体检单预览">{markdown}</pre>
				</div>

				<p className="zhihu-note">
					合规边界：支持手动复制或下载归档用于团队内部评审与法务核验，Landfall 绝不自动向知乎发帖或评论。
				</p>
			</div>
		</Dialog>
	);
}
