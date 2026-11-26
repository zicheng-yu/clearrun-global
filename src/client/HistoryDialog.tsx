import type { ScanHistoryItem } from "../shared/history.ts";
import { TARGET_MARKET_LABEL } from "../shared/knowledge.ts";
import { Dialog } from "./ui.tsx";

interface HistoryDialogProps {
	items: ScanHistoryItem[];
	storage: "cloud" | "local";
	oauthConfigured?: boolean;
	onOpenItem: (item: ScanHistoryItem) => void;
	onDeleteItem: (id: string) => void;
	onClose: () => void;
}

function formatTime(unixSec: number): string {
	try {
		return new Date(unixSec * 1000).toLocaleString("zh-CN", {
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
		});
	} catch {
		return "";
	}
}

export function HistoryDialog({ items, storage, oauthConfigured, onOpenItem, onDeleteItem, onClose }: HistoryDialogProps) {
	return (
		<Dialog title="出海预检历史记录" onClose={onClose}>
			<div className="dialog-body history-body">
				<div className="history-status">
					<span className={"zhihu-badge " + (storage === "cloud" ? "live" : "snapshot")}>
						{storage === "cloud" ? "知乎账号云端同步（D1）" : "本机暂存模式（免登录可用）"}
					</span>
					{storage === "local" && oauthConfigured && (
						<a className="text-button" href="/api/auth/zhihu/login">
							知乎登录后同步至云端 →
						</a>
					)}
				</div>

				{items.length === 0 ? (
					<p className="muted">还没有保存过预检记录。在素材预检页点击「保存体检记录」或采纳合规改写后，记录会出现在这里。</p>
				) : (
					<ul className="history-list" aria-label="已保存的预检记录">
						{items.map((item) => (
							<li key={item.id} className="history-card">
								<div className="history-card-main">
									<div className="history-card-head">
										<strong>{item.title}</strong>
										<span className="mono">
											{TARGET_MARKET_LABEL[item.market]} · {item.market}
										</span>
									</div>
									<p className="history-meta">
										{typeof item.summary.score === "number"
											? `轨道 1 评分 ${item.summary.score}/100 · 命中 ${item.summary.findingsCount} 项`
											: "长尾市场 · 知乎三轨二审"}
										{item.summary.ruleIds.length > 0 ? `（${item.summary.ruleIds.join("、")}）` : ""}
										{item.createdAt ? ` · ${formatTime(item.createdAt)}` : ""}
									</p>
								</div>
								<div className="history-card-actions">
									<button type="button" className="button" onClick={() => onOpenItem(item)}>
										恢复查看
									</button>
									<button
										type="button"
										className="text-button"
										aria-label={`删除记录 ${item.title}`}
										onClick={() => onDeleteItem(item.id)}
									>
										删除
									</button>
								</div>
							</li>
						))}
					</ul>
				)}
			</div>
		</Dialog>
	);
}
