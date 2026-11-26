import { useEffect, useState } from "react";
import type { Health } from "../shared/api.ts";
import { ALL_DEMO_CASES, DEMO_CASES, PRODUCT, findDemoCase } from "../shared/demo.ts";
import type { ScanHistoryItem, ScanHistorySummary } from "../shared/history.ts";
import { knowledge, type TargetMarket } from "../shared/knowledge.ts";
import { SIGNAL_IDS } from "../shared/signals.ts";
import type { ZhihuAuthState, ZhihuRadarResponse } from "../shared/zhihu.ts";
import { deleteCloudHistory, fetchHistory, fetchZhihuAuth, fetchZhihuRadar, logoutZhihu, saveCloudHistory, useJson } from "./api.ts";
import { HistoryDialog } from "./HistoryDialog.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import { LaunchView } from "./LaunchView.tsx";
import { MaterialImport, type MaterialPrefill, type UploadedMaterial } from "./MaterialImport.tsx";
import { ScanView, type LaunchHandoff } from "./ScanView.tsx";
import { Dialog } from "./ui.tsx";
import { WorkflowView } from "./WorkflowView.tsx";

const LOCAL_HISTORY_KEY = "landfall_scan_history_v1";

function loadLocalHistory(): ScanHistoryItem[] {
	try {
		const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as ScanHistoryItem[]).slice(0, 20) : [];
	} catch {
		return [];
	}
}

function saveLocalHistory(items: ScanHistoryItem[]): void {
	try {
		localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(items.slice(0, 20)));
	} catch {
		// Ignore quota or privacy-mode storage errors
	}
}

type View = "overview" | "creative" | "launch";
const VIEW_LABEL: Record<View, string> = { overview: "宣发流程", creative: "素材预检", launch: "发布排期" };
const VIEW_ICON: Record<View, IconName> = { overview: "workspace", creative: "scan", launch: "calendar" };
const LIBRARY_ITEMS: Record<string, { icon: IconName; label: string }> = {
	"kr-kv": { icon: "image", label: "韩国主视觉" },
	"us-copy": { icon: "text", label: "美国宣称文案" },
	"sg-frame": { icon: "film", label: "新加坡宣传片" },
	"jp-hardware": { icon: "shield", label: "日本硬件详情页" },
};
const fromUrl = (): View => {
	const v = new URLSearchParams(location.search).get("view");
	return v === "creative" || v === "launch" ? v : "overview";
};

interface NavigationProps {
	view: View;
	materialId: string;
	upload?: UploadedMaterial;
	historyCount: number;
	onView: (view: View) => void;
	onMaterial: (id: string) => void;
	onHistory: () => void;
	onInfo: () => void;
}

function Navigation({ view, materialId, upload, historyCount, onView, onMaterial, onHistory, onInfo }: NavigationProps) {
	return (
		<div className="nav-content">
			<div className="brand">
				<img src="/favicon.svg" width="24" height="24" alt="" />
				<span>Landfall</span>
				<small>出海预检</small>
			</div>
			<nav aria-label="工作台导航" className="nav-group">
				<p className="nav-heading">工作台</p>
				{(["overview", "creative", "launch"] as const).map((v) => (
					<button
						key={v}
						className="nav-link"
						title={VIEW_LABEL[v]}
						aria-current={view === v ? "page" : undefined}
						onClick={() => onView(v)}
					>
						<Icon name={VIEW_ICON[v]} size={17} />
						{VIEW_LABEL[v]}
					</button>
				))}
			</nav>
			<nav aria-label="示例素材" className="nav-group library">
				<p className="nav-heading">示例素材</p>
				{ALL_DEMO_CASES.map((d) => (
					<button
						key={d.id}
						className="library-link"
						title={d.title}
						aria-label={LIBRARY_ITEMS[d.id]?.label ?? d.title}
						aria-pressed={view === "creative" && materialId === d.id}
						onClick={() => onMaterial(d.id)}
					>
						<Icon name={LIBRARY_ITEMS[d.id]?.icon ?? "page"} />
						<span>{LIBRARY_ITEMS[d.id]?.label ?? d.title}</span>
					</button>
				))}
			</nav>
			{upload && (
				<nav aria-label="本次上传" className="nav-group library">
					<p className="nav-heading">本次上传</p>
					<button
						className="library-link"
						aria-label={upload.title}
						title={upload.title}
						aria-pressed={view === "creative" && materialId === "upload"}
						onClick={() => onMaterial("upload")}
					>
						<Icon name="upload" />
						<span>{upload.title}</span>
					</button>
				</nav>
			)}
			<div className="nav-foot">
				<button className="nav-link" title="体检历史" onClick={onHistory}>
					<Icon name="page" />
					<span>体检历史{historyCount > 0 ? ` (${historyCount})` : ""}</span>
				</button>
				<button className="nav-link" title="工作台信息" onClick={onInfo}>
					<Icon name="info" />
					工作台信息
				</button>
			</div>
		</div>
	);
}

function WorkspaceInfo({ health, auth, error, onClose }: { health?: Health; auth?: ZhihuAuthState; error?: string; onClose: () => void }) {
	return (
		<Dialog title="工作台信息" onClose={onClose}>
			<div className="dialog-body info-body">
				<h3>轨道 1 · 多模态检测服务</h3>
				<p>
					{error
						? "无法连接检测服务，当前没有可展示的实时分析结果。"
						: health?.scan === "live"
							? "服务可用时，自有素材可由多模态模型提取信号，规则库给出市场判断。顶栏只表示服务状态；每次预检会单独标明预置示例、实时分析或离线演示。"
							: health
								? "当前是离线演示，使用预置检测信号，不是实时分析。发布档期在浏览器中计算。"
								: "正在读取服务状态…"}
				</p>
				{health?.model && <p className="mono">{health.model}</p>}
				{health?.budget && (
					<p>
						今日视觉模型费用 ${health.budget.todayUsd.toFixed(3)} / ${health.budget.dailyCapUsd.toFixed(2)}
					</p>
				)}
				<h3>轨道 2 & 3 · 知乎开放平台能力</h3>
				<p>
					{health?.zhihu?.mode === "live"
						? "知乎开放平台已连接实时模式（zhihu_search、global_search 实时库、直答 SSE 流式二审、热榜雷达），并启用 D1 查询缓存。"
						: "当前未配置 ZHIHU_ACCESS_SECRET，知乎搜索与直答二审运行在离线演示快照模式；填入密钥后无需改代码即可秒切知乎实时调用。"}
				</p>
				{health?.zhihu?.quotas && health.zhihu.quotas.length > 0 && (
					<ul className="quota-list">
						{health.zhihu.quotas.map((q) => (
							<li key={q.apiId}>
								<span>{q.apiName}</span>
								<code className="mono">
									剩余 {q.remainingQuota} / {q.totalQuota}
								</code>
							</li>
						))}
					</ul>
				)}
				<h3>知乎 OAuth 登录骨架</h3>
				<p>
					{auth?.authenticated && auth.user
						? `当前已登录知乎账号：${auth.user.fullname}（UID ${auth.user.uid}）。OAuth Token 仅保存在服务端 D1 会话中。`
						: health?.oauth?.configured
							? "知乎 OAuth 已就绪，可从顶栏自愿登录；不设登录墙，核心预检免登录即可完整使用。"
							: "知乎 OAuth 前后端骨架已就绪（兼容 authorization_code 回调、code:20000 判定与 int64 UID 无损解析）；待配置赛事 App ID / App Key 后在顶栏自动开启。"}
				</p>
				<h3>数据与来源</h3>
				<p>
					知识库收录 {knowledge.rules.length} 条市场规则、{knowledge.cases.length} 个案例和 {knowledge.calendar.length}{" "}
					个日历事件。规则详情中可查看核实状态与案例来源。法定假日来自 Nager.Date，预估事件在排期中单独标注。
				</p>
				<p>{PRODUCT} 与 LumaRing 均为虚构演示项目，不是这个工具。预检仅覆盖已收录的风险，不能替代法律意见或投放许可。</p>
				<h3>架构与边界护栏</h3>
				<p>
					多模态感知受限于 {SIGNAL_IDS.length} 类受控信号词表并启用 Fail-Closed 解析校验（拒收词表外信号）；规则判定（{knowledge.rules.length} 条）与排期引擎（{knowledge.calendar.length} 个事件）在浏览器与 Cloudflare Worker 同构运行、本地 0ms 重算；实时模式通过 D1 花费台账实施日限 $1 / 总限 $10 预算封顶与单 IP 10次/分钟限流。
				</p>
			</div>
		</Dialog>
	);
}

export function App() {
	const health = useJson<Health>("/api/health");
	const [auth, setAuth] = useState<ZhihuAuthState>();
	const [radar, setRadar] = useState<ZhihuRadarResponse>();
	const [view, setView] = useState<View>(fromUrl);
	const [market, setMarket] = useState<TargetMarket>(DEMO_CASES[0].focus);
	const [materialId, setMaterialId] = useState(DEMO_CASES[0].id);
	const [reviewRun, setReviewRun] = useState(0);
	const [upload, setUpload] = useState<UploadedMaterial>();
	const [importPrefill, setImportPrefill] = useState<MaterialPrefill>();
	const [historyItems, setHistoryItems] = useState<ScanHistoryItem[]>(loadLocalHistory);
	const [historyStorage, setHistoryStorage] = useState<"cloud" | "local">("local");
	const [modal, setModal] = useState<"navigation" | "info" | "history" | "import" | "revise" | null>(null);
	const [creativeReady, setCreativeReady] = useState(() => fromUrl() === "creative");
	const [planner, setPlanner] = useState<{ revision: number; handoff?: LaunchHandoff } | null>(() =>
		fromUrl() === "launch" ? { revision: 0 } : null,
	);

	useEffect(() => {
		const controller = new AbortController();
		fetchZhihuAuth(controller.signal)
			.then((state) => {
				if (!controller.signal.aborted && state) setAuth(state);
			})
			.catch(() => undefined);
		return () => controller.abort();
	}, []);

	useEffect(() => {
		if (!auth?.authenticated) {
			setHistoryStorage("local");
			setHistoryItems(loadLocalHistory());
			return;
		}
		const controller = new AbortController();
		fetchHistory(controller.signal)
			.then((res) => {
				if (!controller.signal.aborted && res?.authenticated) {
					setHistoryStorage("cloud");
					setHistoryItems(res.items);
				}
			})
			.catch(() => undefined);
		return () => controller.abort();
	}, [auth?.authenticated]);

	useEffect(() => {
		if (view !== "launch" || radar) return;
		const controller = new AbortController();
		fetchZhihuRadar(controller.signal)
			.then((data) => {
				if (!controller.signal.aborted && data?.items.length) setRadar(data);
			})
			.catch(() => undefined);
		return () => controller.abort();
	}, [view, radar]);

	useEffect(() => {
		const restore = () => {
			const next = fromUrl();
			setView(next);
			if (next === "creative") setCreativeReady(true);
			if (next === "launch") setPlanner((p) => p ?? { revision: 0 });
			setModal(null);
		};
		window.addEventListener("popstate", restore);
		return () => window.removeEventListener("popstate", restore);
	}, []);

	const open = (next: View) => {
		setModal(null);
		if (next === "creative") setCreativeReady(true);
		if (next === "launch") setPlanner((p) => p ?? { revision: 0 });
		if (view !== next) {
			const url = new URL(location.href);
			if (next !== "overview") url.searchParams.set("view", next);
			else url.searchParams.delete("view");
			history.pushState(null, "", url);
			setView(next);
		}
		window.scrollTo(0, 0);
	};

	const nav: NavigationProps = {
		view,
		materialId,
		upload,
		historyCount: historyItems.length,
		onView: open,
		onMaterial: (id) => {
			const picked = findDemoCase(id);
			const switching = id !== materialId;
			if (picked) setMarket(picked.focus);
			else if (id === "upload" && upload && switching) setMarket(upload.market);
			if (switching || picked) {
				setReviewRun((n) => n + 1);
				setPlanner(null);
			}
			setMaterialId(id);
			open("creative");
		},
		onHistory: () => setModal("history"),
		onInfo: () => setModal("info"),
	};
	const demo = findDemoCase(materialId) ?? DEMO_CASES[0];
	const activeUpload = materialId === "upload" ? upload : undefined;
	const startReview = (id: string, target: TargetMarket) => {
		setMarket(target);
		setMaterialId(id);
		setReviewRun((n) => n + 1);
		setPlanner(null);
		open("creative");
	};
	const handleSaveHistory = async (entry: { title: string; market: TargetMarket; summary: ScanHistorySummary }) => {
		if (auth?.authenticated) {
			const saved = await saveCloudHistory(entry).catch(() => undefined);
			if (saved) {
				setHistoryStorage("cloud");
				setHistoryItems((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)].slice(0, 20));
				return;
			}
		}
		const localItem: ScanHistoryItem = {
			id: typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : String(Date.now()),
			title: entry.title,
			market: entry.market,
			summary: entry.summary,
			createdAt: Math.floor(Date.now() / 1000),
		};
		setHistoryItems((prev) => {
			const next = [localItem, ...prev].slice(0, 20);
			saveLocalHistory(next);
			return next;
		});
	};
	const handleDeleteHistory = async (id: string) => {
		if (historyStorage === "cloud" && auth?.authenticated) {
			await deleteCloudHistory(id).catch(() => undefined);
		}
		setHistoryItems((prev) => {
			const next = prev.filter((item) => item.id !== id);
			if (historyStorage === "local") saveLocalHistory(next);
			return next;
		});
	};
	const handleOpenHistory = (item: ScanHistoryItem) => {
		setModal(null);
		if (item.summary.demoId && findDemoCase(item.summary.demoId)) {
			startReview(item.summary.demoId, item.market);
			return;
		}
		setImportPrefill({
			title: item.title,
			market: item.market,
			industry: item.summary.industry ?? "hardware",
			copy: item.summary.copySnippet ?? "",
			page: item.summary.pageSnippet ?? "",
		});
		setModal("import");
	};
	const handleLogout = async () => {
		await logoutZhihu().catch(() => undefined);
		setAuth((prev) => (prev ? { ...prev, authenticated: false, user: undefined } : undefined));
	};
	const mode = health.data?.scan;
	const serviceLabel = health.error ? "服务不可用" : mode === "live" ? "服务可用" : mode === "offline" ? "离线演示" : "连接中";
	const serviceTitle = health.error
		? "检测服务不可用。当前没有实时分析结果。"
		: mode === "live"
			? "检测服务可用。这只说明服务状态，不代表当前结果来自实时分析。"
			: mode === "offline"
				? "离线演示。结果来自预置信号，不是实时分析。"
				: "正在连接检测服务。";

	return (
		<div className="app-shell">
			<a className="skip-link" href="#work-area">
				跳至工作区
			</a>
			<aside className="sidebar">
				<Navigation {...nav} />
			</aside>
			<div className="main-column">
				<header className="topbar">
					<div className="breadcrumb">
						<button className="icon-button open-nav" aria-label="打开工作台导航" onClick={() => setModal("navigation")}>
							<Icon name="workspace" size={19} />
						</button>
						<span className="workspace-label">Landfall</span>
						<span className="crumb-slash">/</span>
						<span>{VIEW_LABEL[view]}</span>
					</div>
					<div className="topbar-actions">
						{auth?.authenticated && auth.user ? (
							<div className="auth-pill" aria-label="已登录知乎账号">
								<span>{auth.user.fullname}</span>
								<button type="button" className="text-button" onClick={() => void handleLogout()}>
									退出
								</button>
							</div>
						) : auth?.configured ? (
							<a className="auth-login-link" href="/api/auth/zhihu/login">
								知乎登录
							</a>
						) : null}
						<button
							type="button"
							className={"service-status" + (mode === "live" ? " connected" : health.error ? " failed" : "")}
							title={serviceTitle}
							onClick={() => setModal("info")}
						>
							<i />
							{serviceLabel}
						</button>
					</div>
				</header>
				<main id="work-area" tabIndex={-1}>
					{view === "overview" && (
						<WorkflowView
							onInput={(prefill) => {
								setImportPrefill(prefill);
								setModal("import");
							}}
							onCase={startReview}
							onPlan={() => {
								setPlanner((p) => ({ revision: (p?.revision ?? 0) + 1 }));
								open("launch");
							}}
							onSingapore={() => {
								setPlanner((p) => ({
									revision: (p?.revision ?? 0) + 1,
									handoff: {
										markets: ["US", "SG"],
										segment: "consumer",
										themes: [],
										source: "春节前消费产品发布",
										from: "2027-01-18",
										reviewed: [],
										origin: "offline",
									},
								}));
								open("launch");
							}}
						/>
					)}
					{creativeReady && (
						<div hidden={view !== "creative"}>
							<ScanView
								key={materialId + "/" + reviewRun}
								demo={demo}
								own={activeUpload}
								market={market}
								mode={mode}
								onMarketChange={setMarket}
								onImport={() => {
									setImportPrefill(undefined);
									setModal("import");
								}}
								onRevise={() => {
									setImportPrefill(undefined);
									setModal("revise");
								}}
								onAdoptRewrite={(next, target) => {
									setUpload({ ...next, market: target });
									startReview("upload", target);
								}}
								onSaveHistory={handleSaveHistory}
								onPlanLaunch={(handoff) => {
									setPlanner((p) => ({ revision: (p?.revision ?? 0) + 1, handoff }));
									open("launch");
								}}
							/>
						</div>
					)}
					{planner && (
						<div hidden={view !== "launch"}>
							<LaunchView key={planner.revision} handoff={planner.handoff} radar={radar} onReturn={() => open("creative")} />
						</div>
					)}
				</main>
			</div>
			{modal === "navigation" && (
				<Dialog title="工作台导航" onClose={() => setModal(null)}>
					<Navigation {...nav} />
				</Dialog>
			)}
			{modal === "history" && (
				<HistoryDialog
					items={historyItems}
					storage={historyStorage}
					oauthConfigured={auth?.configured}
					onOpenItem={handleOpenHistory}
					onDeleteItem={(id) => void handleDeleteHistory(id)}
					onClose={() => setModal(null)}
				/>
			)}
			{modal === "info" && <WorkspaceInfo health={health.data} auth={auth} error={health.error} onClose={() => setModal(null)} />}
			{(modal === "import" || modal === "revise") && (
				<MaterialImport
					initial={modal === "revise" ? activeUpload : undefined}
					prefill={modal === "import" ? importPrefill : undefined}
					demoId={demo.id}
					market={market}
					mode={mode}
					serviceError={health.error}
					onClose={() => {
						setImportPrefill(undefined);
						setModal(null);
					}}
					onDemo={startReview}
					onResult={(next, target) => {
						setImportPrefill(undefined);
						setUpload({ ...next, market: target });
						startReview("upload", target);
					}}
				/>
			)}
		</div>
	);
}
