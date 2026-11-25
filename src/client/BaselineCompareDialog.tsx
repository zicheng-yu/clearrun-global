import { useState } from "react";
import type { MarketAssessment } from "../engine/creative/assess.ts";
import { getBaselineProfile } from "../shared/baseline.ts";
import { isCoreMarket, TARGET_MARKET_LABEL, type TargetMarket } from "../shared/knowledge.ts";
import { Dialog } from "./ui.tsx";

interface BaselineCompareDialogProps {
	demoId?: string;
	market: TargetMarket;
	title: string;
	copy?: string;
	page?: string;
	report?: MarketAssessment;
	onClose: () => void;
}

export function BaselineCompareDialog({ demoId, market, title, copy, page, report, onClose }: BaselineCompareDialogProps) {
	const [copied, setCopied] = useState(false);
	const profile = getBaselineProfile({ demoId, market, title, copy, page });
	const core = isCoreMarket(market);

	const copyPrompt = async () => {
		try {
			await navigator.clipboard?.writeText(profile.prompt);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			// Ignore clipboard errors in non-secure environments
		}
	};

	return (
		<Dialog title="对照：直接问通用大模型 vs Landfall 三轨预检" wide onClose={onClose}>
			<div className="dialog-body baseline-body">
				<div className="baseline-prompt-box">
					<div className="baseline-prompt-head">
						<span className="minor-label">同一份出海素材 · 裸问通用大模型 Prompt</span>
						<button type="button" className="text-button" onClick={() => void copyPrompt()}>
							{copied ? "已复制 Prompt" : "复制 Prompt 自行验证"}
						</button>
					</div>
					<blockquote>{profile.prompt}</blockquote>
				</div>

				<div className="baseline-columns">
					<article className="baseline-col generic">
						<div className="baseline-col-head">
							<h3>直接问通用大模型（无工具基线）</h3>
							<span className="baseline-tag miss">典型漏报模式</span>
						</div>
						<p className="baseline-reply">{profile.genericReply}</p>
						<h4>常见盲区与失效点</h4>
						<ul className="baseline-spots">
							{profile.blindSpots.map((spot) => (
								<li key={spot.title}>
									<strong>{spot.title}</strong>
									<p>{spot.detail}</p>
								</li>
							))}
						</ul>
					</article>

					<article className="baseline-col landfall">
						<div className="baseline-col-head">
							<h3>Landfall 三轨融合预检（当前工作台）</h3>
							<span className="baseline-tag hit">可溯源 · 可复检</span>
						</div>
						<div className="baseline-live-summary">
							{core && report ? (
								<>
									<p>
										<strong>
											轨道 1 确定性规则裁决（{TARGET_MARKET_LABEL[market]}）
										</strong>
										：命中 <b>{report.findings.length}</b> 项规则，当前评分 <b>{report.score} / 100</b>
										{report.findings.length > 0 && `（${report.findings.map((f) => f.rule.id).join("、")}）`}。
									</p>
								</>
							) : (
								<p>
									<strong>轨道 1 边界诚实声明（{TARGET_MARKET_LABEL[market]}）</strong>：静态规则未覆盖该市场，
									<b>拒绝给出虚高 100 分</b>，自动移交轨道 2 知乎实测检索与轨道 3 知乎直答流式排查当地法规。
								</p>
							)}
						</div>
						<h4>Landfall 如何补齐上述盲区</h4>
						<ul className="baseline-spots">
							{profile.blindSpots.map((spot) => (
								<li key={spot.title}>
									<strong>{spot.title}</strong>
									<p>{spot.landfallAdvantage}</p>
								</li>
							))}
						</ul>
					</article>
				</div>

				<table className="baseline-matrix" aria-label="通用大模型与 Landfall 能力维度对比">
					<thead>
						<tr>
							<th>对比维度</th>
							<th>裸问通用大模型</th>
							<th>Landfall 三轨架构</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td>风险判定稳定性</td>
							<td>受提示词影响大，容易漏报本土文化/视觉暗礁</td>
							<td>22 类受控信号词表 + 17 条已核实硬规则确定性拦截</td>
						</tr>
						<tr>
							<td>法规与案例溯源</td>
							<td>泛泛建议或“加免责小字”，难核验出处</td>
							<td>直链官方原文（FTC / MSIT / CAA / MHLW）+ 知乎真实踩坑讨论</td>
						</tr>
						<tr>
							<td>未知市场诚实度</td>
							<td>遇到不熟市场仍自信给通过意见</td>
							<td>L1 未覆盖主动标“长尾二审”，拉起知乎直答流式思考与追问</td>
						</tr>
						<tr>
							<td>后续工程闭环</td>
							<td>停留在一次性聊天文本</td>
							<td>逐行 Diff 改写 + 一键自动复检 + 0ms 档期压力引擎联动</td>
						</tr>
					</tbody>
				</table>

				<p className="zhihu-note">{profile.honestyNote}</p>
			</div>
		</Dialog>
	);
}
