import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import type { DetectedSignal, Health, ScanAsset, ScanSource } from "../shared/api.ts";
import { ALL_DEMO_CASES } from "../shared/demo.ts";
import { isCoreMarket, type TargetMarket } from "../shared/knowledge.ts";
import { imageToDataUrl, scan } from "./api.ts";
import { knownScanSource } from "./origin.ts";
import { Dialog, MarketSelect } from "./ui.tsx";

const LIVE_PRESETS: Array<{ id: string; label: string; market: TargetMarket; copy: string; page: string }> = [
	{
		id: "jp-hardware",
		label: "🇯🇵 日区硬件景品/药机法",
		market: "JP",
		copy: "顧客満足度 No.1！通常価格 ¥29,800 → 今だけ ¥9,800。\n着けるだけで不眠症を改善し、睡眠時無呼吸も自動ケア。",
		page: "深圳智能穿戴团队筹备上线日本 Makuake 众筹与 Amazon JP，未取得医疗器械认证，No.1 无第三方调查出处，¥29,800 为首次发售划线价。",
	},
	{
		id: "us-claim",
		label: "🇺🇸 美区夸大宣称",
		market: "US",
		copy: "Fire your assistant. Hire Mira.\n100% accurate. Never hallucinates.",
		page: "首屏三条用户好评由 AI 自动生成，用于示意效果。",
	},
	{
		id: "kr-privacy",
		label: "🇰🇷 韩区隐私缺失",
		market: "KR",
		copy: "Mira Agent. Your work, handled.",
		page: "隐私政策目前仅提供英文版，未说明用户数据存储地区与跨境传输，也未标注 AI 生成内容。",
	},
	{
		id: "sg-ramadan",
		label: "🇸🇬 新区斋月饮食",
		market: "SG",
		copy: "Ramadan lunch promo: try our Bak Kut Teh pork rib soup combo with Mira!",
		page: "",
	},
];

export interface UploadedMaterial {
	title: string;
	market: TargetMarket;
	assets: ScanAsset[];
	signals: DetectedSignal[];
	source: ScanSource;
	model?: string;
	fallbackModel?: boolean;
}

interface ImportProps {
	market: TargetMarket;
	mode?: Health["scan"];
	serviceError?: string;
	initial?: UploadedMaterial;
	demoId: string;
	onDemo: (id: string, market: TargetMarket) => void;
	onClose: () => void;
	onResult: (material: UploadedMaterial, market: TargetMarket) => void;
}

export function MaterialImport({ market, mode, serviceError, initial, demoId, onDemo, onClose, onResult }: ImportProps) {
	const [target, setTarget] = useState<TargetMarket>(market);
	const [example, setExample] = useState(demoId);
	const [file, setFile] = useState<File>();
	const [savedImage, setSavedImage] = useState(() => initial?.assets.find((a) => a.kind === "image"));
	const [copy, setCopy] = useState(() => initial?.assets.find((a) => a.kind === "copy")?.content ?? "");
	const [page, setPage] = useState(() => initial?.assets.find((a) => a.kind === "page")?.content ?? "");
	const [busy, setBusy] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [previewUrl, setPreviewUrl] = useState("");
	const [error, setError] = useState("");
	const request = useRef<AbortController | undefined>(undefined);
	const fileInput = useRef<HTMLInputElement>(null);
	useEffect(() => () => request.current?.abort(), []);
	useEffect(() => {
		if (!file || typeof URL.createObjectURL !== "function") {
			setPreviewUrl("");
			return;
		}
		const url = URL.createObjectURL(file);
		setPreviewUrl(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);
	const demoOnly = mode === "offline" && !initial && isCoreMarket(target);
	const acceptImage = (next?: File) => {
		if (next && /^image\/(png|jpeg|webp)$/i.test(next.type)) {
			setFile(next);
			setError("");
		}
	};
	const handlePaste = (e: ClipboardEvent<HTMLFormElement>) => {
		if (demoOnly || mode !== "live" || busy) return;
		const items = e.clipboardData?.items;
		if (!items) return;
		for (const item of items) {
			if (item.type.startsWith("image/")) {
				const pasted = item.getAsFile();
				if (pasted) {
					acceptImage(pasted);
					e.preventDefault();
					return;
				}
			}
		}
	};
	const handleDrop = (e: DragEvent<HTMLDivElement>) => {
		e.preventDefault();
		setDragging(false);
		if (demoOnly || mode !== "live" || busy) return;
		acceptImage(e.dataTransfer.files?.[0]);
	};

	const run = async () => {
		if (request.current) return;
		const longTailDirect = !isCoreMarket(target) && mode !== "live";
		if (!longTailDirect && mode !== "live") return;
		const controller = new AbortController();
		request.current = controller;
		setBusy(true);
		setError("");
		try {
			const assets: ScanAsset[] = [];
			if (file) assets.push({ id: "image", kind: "image", label: file.name, content: await imageToDataUrl(file) });
			else if (savedImage) assets.push(savedImage);
			if (copy.trim()) assets.push({ id: "copy", kind: "copy", label: "文案", content: copy.trim() });
			if (page.trim()) assets.push({ id: "page", kind: "page", label: "落地页备注", content: page.trim() });
			if (!assets.length) throw new Error("请添加一张图片或填写一段文字。");
			if (controller.signal.aborted) return;
			const title = file?.name ?? savedImage?.label ?? (copy.trim().split(/\r?\n/)[0]?.slice(0, 32) || "落地页素材");
			if (longTailDirect) {
				onResult({ title, market: target, assets, signals: [], source: "offline" }, target);
				return;
			}
			const response = await scan({ markets: [target], assets }, controller.signal);
			if (!controller.signal.aborted) {
				onResult(
					{
						title,
						market: target,
						assets,
						signals: response.signals,
						source: knownScanSource(response.source),
						...(response.model ? { model: response.model } : {}),
						...(response.fallbackModel ? { fallbackModel: true } : {}),
					},
					target,
				);
			}
		} catch (e) {
			if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "预检失败，请重试。");
		} finally {
			request.current = undefined;
			if (!controller.signal.aborted) setBusy(false);
		}
	};

	return (
		<Dialog title={initial ? "重新预检素材" : "新建素材预检"} onClose={onClose}>
			<form
				className="dialog-body import-form"
				onPaste={handlePaste}
				onSubmit={(e) => {
					e.preventDefault();
					if (demoOnly) onDemo(example, target);
					else void run();
				}}
			>
				<fieldset disabled={busy} className="import-fields">
					<MarketSelect value={target} onChange={setTarget} />
					{demoOnly && (
						<fieldset className="example-options">
							<legend>选择示例素材</legend>
							{ALL_DEMO_CASES.map((d) => (
								<label key={d.id}>
									<input
										type="radio"
										name="example"
										checked={d.id === example}
										onChange={() => {
											setExample(d.id);
											setTarget(d.focus);
										}}
									/>
									<span>{d.title}</span>
								</label>
							))}
						</fieldset>
					)}
					{mode !== "live" && (
						<p className="notice">
							{serviceError
								? "检测服务暂时不可用。"
								: !isCoreMarket(target)
									? "日本属长尾市场，无需视觉模型密钥，提交后可直接进入轨道 2/3 知乎实测与直答二审。"
									: mode === "offline"
										? "离线演示使用预置检测信号。上传自有素材需要实时检测服务。"
										: "正在连接检测服务…"}
						</p>
					)}
					{!demoOnly && (
						<fieldset disabled={mode !== "live" && isCoreMarket(target)} className="import-fields">
							<div className="live-presets" aria-label="现场实测快捷样例">
								<span className="minor-label">现场实测一键填入</span>
								<div className="choices">
									{LIVE_PRESETS.map((preset) => (
										<button
											key={preset.id}
											type="button"
											onClick={() => {
												setTarget(preset.market);
												setCopy(preset.copy);
												setPage(preset.page);
												setError("");
											}}
										>
											{preset.label}
										</button>
									))}
								</div>
							</div>
							<div
								className={"drop-zone" + (dragging ? " dragging" : "")}
								onDragOver={(e) => {
									e.preventDefault();
									setDragging(true);
								}}
								onDragLeave={() => setDragging(false)}
								onDrop={handleDrop}
							>
								<label className="form-field">
									<span>图片或视频关键帧（支持拖拽或 Ctrl/Cmd+V 粘贴）</span>
									<input
										ref={fileInput}
										type="file"
										accept="image/png,image/jpeg,image/webp"
										onChange={(e) => setFile(e.target.files?.[0])}
									/>
								</label>
								{(previewUrl || savedImage?.content) && (
									<img className="upload-preview" src={previewUrl || savedImage?.content} alt={file?.name ?? savedImage?.label ?? "上传图片预览"} />
								)}
							</div>
							{(savedImage || file) && (
								<div className="attachment-note">
									{file?.name ?? savedImage?.label}
									<button
										type="button"
										className="text-button"
										onClick={() => {
											setFile(undefined);
											setSavedImage(undefined);
											if (fileInput.current) fileInput.current.value = "";
										}}
									>
										移除图片
									</button>
								</div>
							)}
							<label className="form-field">
								<span>发布文案</span>
								<textarea
									value={copy}
									onChange={(e) => setCopy(e.target.value)}
									maxLength={4000}
									placeholder="粘贴广告语或发布稿"
									rows={3}
								/>
							</label>
							<label className="form-field">
								<span>落地页备注</span>
								<textarea
									value={page}
									onChange={(e) => setPage(e.target.value)}
									maxLength={4000}
									placeholder="例如医疗/认证资质、隐私政策语言、数据存储地区、推荐语来源"
									rows={2}
								/>
							</label>
						</fieldset>
					)}
				</fieldset>
				{busy && (
					<p className="busy-steps" role="status">
						1/2 多模态模型提取 22 类受控信号 → 2/2 知识库确定性规则裁决…
					</p>
				)}
				{error && (
					<p role="alert" className="error-text">
						检测失败，没有实时分析结果。{error}
					</p>
				)}
				<div className="dialog-actions">
					<button type="button" className="button" onClick={onClose}>
						{busy ? "取消检查" : "关闭"}
					</button>
					<button type="submit" className="button primary" disabled={(!demoOnly && mode !== "live" && isCoreMarket(target)) || busy}>
						{busy ? "检查中…" : demoOnly ? "开始示例预检" : !isCoreMarket(target) && mode !== "live" ? "进入知乎长尾二审" : "开始预检"}
					</button>
				</div>
			</form>
		</Dialog>
	);
}
