import { useEffect, useState } from "react";
import type { ScanAsset, ScanRequest, ScanResponse } from "../shared/api.ts";
import type { FetchUrlResponse } from "../shared/fetch-url.ts";
import type { HistoryListResponse, ScanHistoryItem, ScanHistorySummary } from "../shared/history.ts";
import type { TargetMarket } from "../shared/knowledge.ts";
import type { RewriteRequest, RewriteResponse } from "../shared/rewrite.ts";
import type {
	ZhihuAuditRequest,
	ZhihuAuthState,
	ZhihuEvidenceResponse,
	ZhihuKnowledgeBasesResponse,
	ZhihuKnowledgeSearchRequest,
	ZhihuKnowledgeSearchResponse,
	ZhihuRadarResponse,
} from "../shared/zhihu.ts";

async function errorMessage(response: Response): Promise<string> {
	const body = (await response.json().catch(() => ({}))) as { message?: string };
	return body.message ?? `请求失败（HTTP ${response.status}）`;
}

export function useJson<T>(url: string): { data?: T; error?: string } {
	const [state, setState] = useState<{ data?: T; error?: string }>({});
	useEffect(() => {
		let live = true;
		fetch(url)
			.then(async (r) => (r.ok ? ((await r.json()) as T) : Promise.reject(new Error(await errorMessage(r)))))
			.then((data) => live && setState({ data }))
			.catch((e: unknown) => live && setState({ error: e instanceof Error ? e.message : String(e) }));
		return () => {
			live = false;
		};
	}, [url]);
	return state;
}

export async function scan(request: ScanRequest, signal?: AbortSignal): Promise<ScanResponse> {
	const response = await fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal });
	if (!response.ok) throw new Error(await errorMessage(response));
	return (await response.json()) as ScanResponse;
}

/** Beat 3: Generate a compliant localized rewrite via Zhida fast model / OpenRouter / honest snapshot. */
export async function requestRewrite(request: RewriteRequest, signal?: AbortSignal): Promise<RewriteResponse> {
	const response = await fetch("/api/rewrite", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
		signal,
	});
	if (!response.ok) throw new Error(await errorMessage(response));
	const data = (await response.json().catch(() => undefined)) as Partial<RewriteResponse> | undefined;
	if (!data || typeof data.copy !== "string" || !Array.isArray(data.changes)) {
		throw new Error("改写服务返回格式异常，请稍后重试。");
	}
	return data as RewriteResponse;
}

/** SSRF-safe public landing-page extractor for URL import. */
export async function fetchUrlContent(url: string, signal?: AbortSignal): Promise<FetchUrlResponse> {
	const response = await fetch("/api/fetch-url", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ url }),
		signal,
	});
	if (!response.ok) throw new Error(await errorMessage(response));
	const data = (await response.json().catch(() => undefined)) as Partial<FetchUrlResponse> | undefined;
	if (!data || typeof data.copy !== "string" || typeof data.page !== "string") {
		throw new Error("网页抓取返回格式异常，请稍后重试。");
	}
	return data as FetchUrlResponse;
}

/** Track 2: Fetch Zhihu community evidence + global realtime regulatory facts. Returns undefined quietly if route is absent or malformed. */
export async function fetchZhihuEvidence(
	params: { market: TargetMarket; signals?: string[]; queryHint?: string },
	signal?: AbortSignal,
): Promise<ZhihuEvidenceResponse | undefined> {
	const qs = new URLSearchParams({ market: params.market });
	if (params.signals?.length) qs.set("signals", params.signals.join(","));
	if (params.queryHint?.trim()) qs.set("q", params.queryHint.trim());
	const response = await fetch(`/api/zhihu/evidence?${qs.toString()}`, { signal });
	if (!response.ok) return undefined;
	const data = (await response.json().catch(() => undefined)) as Partial<ZhihuEvidenceResponse> | undefined;
	if (!data || !Array.isArray(data.zhihuItems) || !Array.isArray(data.globalItems) || typeof data.zhihuQuery !== "string") {
		return undefined;
	}
	return data as ZhihuEvidenceResponse;
}

export interface AuditStreamCallbacks {
	onMeta?: (meta: { source: "live" | "snapshot"; reason?: string; model?: string }) => void;
	onReasoning?: (delta: string) => void;
	onContent?: (delta: string) => void;
	onError?: (message: string) => void;
	onDone?: () => void;
}

/** Track 3: Stream Zhida long-tail audit over SSE (`text/event-stream`). */
export async function streamZhihuAudit(request: ZhihuAuditRequest, callbacks: AuditStreamCallbacks, signal?: AbortSignal): Promise<void> {
	const response = await fetch("/api/zhihu/audit", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
		signal,
	});
	if (!response.ok) {
		throw new Error(await errorMessage(response));
	}
	if (!response.body) {
		throw new Error("直答流式通道为空，请稍后重试。");
	}
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	const processLine = (rawLine: string) => {
		const line = rawLine.trim();
		if (!line || line.startsWith(":")) return;
		if (!line.startsWith("data:")) return;
		const payload = line.slice(5).trim();
		if (!payload) return;
		if (payload === "[DONE]") {
			callbacks.onDone?.();
			return;
		}
		try {
			const parsed = JSON.parse(payload) as {
				meta?: { source: "live" | "snapshot"; reason?: string; model?: string };
				choices?: Array<{ delta?: { reasoning_content?: string; content?: string }; finish_reason?: string | null }>;
				error?: { message?: string };
			};
			if (parsed.meta) callbacks.onMeta?.(parsed.meta);
			if (parsed.error?.message) callbacks.onError?.(parsed.error.message);
			const delta = parsed.choices?.[0]?.delta;
			if (delta?.reasoning_content) callbacks.onReasoning?.(delta.reasoning_content);
			if (delta?.content) callbacks.onContent?.(delta.content);
		} catch {
			// Ignore malformed partial comments/chunks.
		}
	};

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split(/\r?\n/);
			buffer = lines.pop() ?? "";
			for (const line of lines) processLine(line);
		}
		if (buffer.trim()) processLine(buffer);
		callbacks.onDone?.();
	} finally {
		reader.releaseLock();
	}
}

export async function fetchZhihuRadar(signal?: AbortSignal): Promise<ZhihuRadarResponse | undefined> {
	const response = await fetch("/api/zhihu/radar", { signal });
	if (!response.ok) return undefined;
	const data = (await response.json().catch(() => undefined)) as Partial<ZhihuRadarResponse> | undefined;
	if (!data || !Array.isArray(data.items)) return undefined;
	return data as ZhihuRadarResponse;
}

export async function fetchZhihuKnowledgeBases(signal?: AbortSignal): Promise<ZhihuKnowledgeBasesResponse | undefined> {
	const response = await fetch("/api/zhihu/knowledge/bases", { signal });
	if (!response.ok) return undefined;
	const data = (await response.json().catch(() => undefined)) as Partial<ZhihuKnowledgeBasesResponse> | undefined;
	if (!data || !Array.isArray(data.items)) return undefined;
	return data as ZhihuKnowledgeBasesResponse;
}

export async function searchZhihuKnowledge(
	request: ZhihuKnowledgeSearchRequest,
	signal?: AbortSignal,
): Promise<ZhihuKnowledgeSearchResponse> {
	const response = await fetch("/api/zhihu/knowledge/search", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
		signal,
	});
	if (!response.ok) throw new Error(await errorMessage(response));
	const data = (await response.json().catch(() => undefined)) as Partial<ZhihuKnowledgeSearchResponse> | undefined;
	if (!data || !Array.isArray(data.items)) {
		throw new Error("知乎知识库检索返回格式异常。");
	}
	return data as ZhihuKnowledgeSearchResponse;
}

export async function fetchHistory(signal?: AbortSignal): Promise<HistoryListResponse | undefined> {
	const response = await fetch("/api/history", { signal });
	if (!response.ok) return undefined;
	const data = (await response.json().catch(() => undefined)) as Partial<HistoryListResponse> | undefined;
	if (!data || !Array.isArray(data.items) || typeof data.authenticated !== "boolean") return undefined;
	return data as HistoryListResponse;
}

export async function saveCloudHistory(payload: { title: string; market: TargetMarket; summary: ScanHistorySummary }): Promise<ScanHistoryItem | undefined> {
	const response = await fetch("/api/history", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	if (!response.ok) return undefined;
	const data = (await response.json().catch(() => undefined)) as Partial<ScanHistoryItem> | undefined;
	if (!data || typeof data.id !== "string") return undefined;
	return data as ScanHistoryItem;
}

export async function deleteCloudHistory(id: string): Promise<boolean> {
	const response = await fetch(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });
	return response.ok;
}

export async function fetchZhihuAuth(signal?: AbortSignal): Promise<ZhihuAuthState | undefined> {
	const response = await fetch("/api/auth/zhihu/me", { signal });
	if (!response.ok) return undefined;
	const data = (await response.json().catch(() => undefined)) as Partial<ZhihuAuthState> | undefined;
	if (!data || typeof data.configured !== "boolean" || typeof data.authenticated !== "boolean") return undefined;
	return data as ZhihuAuthState;
}

export async function logoutZhihu(): Promise<void> {
	await fetch("/api/auth/zhihu/logout", { method: "POST" });
}

/**
 * Loads an image (a File or a URL, SVG included) and re-encodes it as a JPEG data: URL no larger than
 * `maxSide` pixels on its long edge: what the perception model accepts, at a size that keeps requests small.
 */
export async function imageToDataUrl(source: File | string, maxSide = 1400): Promise<string> {
	const url = typeof source === "string" ? source : URL.createObjectURL(source);
	try {
		const img = new Image();
		img.decoding = "async";
		img.src = url;
		await img.decode();
		const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round((img.naturalWidth || maxSide) * scale));
		canvas.height = Math.max(1, Math.round((img.naturalHeight || maxSide) * scale));
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("浏览器不支持 canvas");
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL("image/jpeg", 0.88);
	} finally {
		if (typeof source !== "string") URL.revokeObjectURL(url);
	}
}

export type { ScanAsset };
