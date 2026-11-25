import type { FetchUrlResponse } from "../shared/fetch-url.ts";
import type { FetchLike } from "./zhihu.ts";

const MAX_REDIRECTS = 3;
const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 8_000;

const BLOCKED_HOST_SUFFIXES = [
	".localhost",
	".local",
	".internal",
	".localdomain",
	".home.arpa",
	".arpa",
	".lan",
	".home",
	".corp",
	".intranet",
];

const BLOCKED_EXACT_HOSTS = new Set(["localhost", "metadata", "metadata.google.internal", "instance-data", "0.0.0.0"]);

export class FetchUrlError extends Error {
	readonly status: number;
	readonly code: "bad_url" | "blocked_host" | "unsupported_type" | "too_large" | "upstream_error";
	constructor(status: number, code: FetchUrlError["code"], message: string) {
		super(message);
		this.name = "FetchUrlError";
		this.status = status;
		this.code = code;
	}
}

function looksLikeIpLiteral(hostname: string): boolean {
	if (!hostname) return true;
	// IPv6 literal (URL.hostname keeps brackets in browsers/Node/Workers)
	if (hostname.startsWith("[") || hostname.includes(":")) return true;
	// Dotted numeric / octal / hex IPv4 or single integer IP encoding (e.g. 2130706433, 0x7f000001)
	const labels = hostname.split(".");
	if (labels.every((part) => /^(?:0x[0-9a-f]+|\d+)$/i.test(part))) return true;
	return false;
}

/**
 * Validates that a user-provided URL is a public http(s) web URL and rejects localhost, private/link-local/
 * metadata hosts, raw IP literals, credentials, and non-standard ports to prevent SSRF.
 */
export function validatePublicHttpUrl(raw: string): URL {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 2048) {
		throw new FetchUrlError(400, "bad_url", "请提供有效的公开网页链接（https://...）。");
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new FetchUrlError(400, "bad_url", "链接格式无效，请输入完整的 http:// 或 https:// 地址。");
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw new FetchUrlError(400, "bad_url", "仅支持公开的 http/https 网页链接。");
	}
	if (parsed.username || parsed.password) {
		throw new FetchUrlError(400, "blocked_host", "不支持包含用户名或密码的链接。");
	}
	if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
		throw new FetchUrlError(400, "blocked_host", "仅允许访问标准 80 / 443 端口的公开页面。");
	}
	const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
	if (!host || BLOCKED_EXACT_HOSTS.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
		throw new FetchUrlError(400, "blocked_host", "不允许抓取本地、内网或云元数据地址。");
	}
	if (looksLikeIpLiteral(host)) {
		throw new FetchUrlError(400, "blocked_host", "不允许直接抓取 IP 地址，请使用公开网站域名。");
	}
	const parts = host.split(".");
	const tld = parts[parts.length - 1] ?? "";
	if (parts.length < 2 || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
		throw new FetchUrlError(400, "blocked_host", "请提供包含有效公网域名的落地页链接。");
	}
	return parsed;
}

function decodeHtmlEntities(input: string): string {
	return input
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/&#(\d+);/g, (_, code: string) => {
			const n = Number(code);
			return Number.isFinite(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
		})
		.replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
			const n = Number.parseInt(hex, 16);
			return Number.isFinite(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
		});
}

function cleanText(raw: string): string {
	return decodeHtmlEntities(raw)
		.replace(/<[^>]+>/g, " ")
		.replace(/[ \t\r\f\v]+/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function readMetaContent(html: string, nameOrProp: string): string {
	const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const patterns = [
		new RegExp(`<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
		new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${escaped}["'][^>]*>`, "i"),
	];
	for (const p of patterns) {
		const m = html.match(p);
		if (m?.[1]?.trim()) return decodeHtmlEntities(m[1]).trim();
	}
	return "";
}

function extractAnchorLinks(html: string, baseUrl: URL): Array<{ href: string; text: string }> {
	const out: Array<{ href: string; text: string }> = [];
	const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
	for (const m of html.matchAll(re)) {
		const rawHref = m[1]?.trim();
		if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:") || rawHref.startsWith("mailto:")) continue;
		let resolved = rawHref;
		try {
			resolved = new URL(rawHref, baseUrl).toString();
		} catch {
			// keep rawHref
		}
		out.push({ href: resolved, text: cleanText(m[2] ?? "").slice(0, 80) });
		if (out.length >= 200) break;
	}
	return out;
}

/**
 * Extracts first-screen marketing copy, headings, metadata, and automated landing-page compliance/privacy notes
 * from raw HTML. Pure function so it can be thoroughly unit-tested without network access.
 */
export function extractLandingPage(html: string, originalUrl: string, finalUrl: string): FetchUrlResponse {
	const base = new URL(finalUrl);
	const langMatch = html.match(/<html[^>]*\blang=["']([^"']+)["']/i);
	const language = langMatch?.[1]?.trim();

	const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
	const title = cleanText(titleTag ?? "") || readMetaContent(html, "og:title") || base.hostname;
	const description = readMetaContent(html, "description") || readMetaContent(html, "og:description");

	const anchors = extractAnchorLinks(html, base);
	const privacyLinks = [
		...new Set(
			anchors
				.filter((a) => /(privacy|個人情報|プライバシー|개인정보|隐私|terms|legal|특정商取引|特定商取引)/i.test(`${a.href} ${a.text}`))
				.map((a) => a.href),
		),
	].slice(0, 6);

	const stripped = html
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ");

	const headings: string[] = [];
	for (const m of stripped.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)) {
		const text = cleanText(m[1] ?? "");
		if (text.length >= 2 && !headings.includes(text)) headings.push(text);
		if (headings.length >= 6) break;
	}

	const paragraphs: string[] = [];
	for (const m of stripped.matchAll(/<(?:p|li)\b[^>]*>([\s\S]*?)<\/(?:p|li)>/gi)) {
		const text = cleanText(m[1] ?? "");
		if (text.length >= 12 && !paragraphs.includes(text)) paragraphs.push(text);
		if (paragraphs.length >= 12) break;
	}

	const bodyFallback =
		!headings.length && !paragraphs.length
			? cleanText(stripped.replace(/<head\b[\s\S]*?<\/head>/gi, " ")).slice(0, 1200)
			: "";

	const copyParts = [
		title && !headings.includes(title) ? title : "",
		description && !headings.includes(description) ? description : "",
		...headings,
		...paragraphs,
		bodyFallback,
	].filter(Boolean);
	const copy = [...new Set(copyParts)].join("\n").slice(0, 1800);

	const fullText = `${title}\n${description}\n${copy}`;
	const hasKorean = /[\uac00-\ud7af]/.test(fullText);
	const hasJapanese = /[\u3040-\u30ff]/.test(fullText);
	const hasAiDisclosure = /(ai[- ]?generated|generated by ai|인공지능\s*생성|AI\s*生成|AIで生成)/i.test(fullText);
	const hasMedicalDisclaimer = /(not a medical device|医療機器ではありません|非医疗器械)/i.test(fullText);
	const hasDataResidency = /(data residency|server location|데이터\s*저장|국외\s*이전|跨境传输|数据存储)/i.test(fullText);

	const warnings: string[] = [];
	if (!privacyLinks.length) warnings.push("页面未检测到隐私政策（Privacy Policy）链接。");
	if (!hasKorean && !hasJapanese) warnings.push("首屏未检测到韩文或日文内容（若面向韩/日市场需确认本地化隐私页）。");
	if (!hasDataResidency) warnings.push("首屏未提及数据存储地区或跨境传输说明。");

	const pageNotes = [
		`抓取来源：${finalUrl}`,
		language ? `HTML 语言声明：${language}` : "HTML 语言声明：未标注",
		privacyLinks.length
			? `检测到隐私/法务链接（${privacyLinks.length} 处）：${privacyLinks.slice(0, 3).join("、")}`
			: "未在页面链接中检测到隐私政策（Privacy Policy / 個人情報 / 개인정보처리방침），建议核查。",
		`首屏特征：${hasAiDisclosure ? "含 AI 生成披露字样" : "未见 AI 生成内容标识说明"}；${hasDataResidency ? "含数据驻留/跨境说明" : "未见数据存储地与跨境传输说明"}${hasMedicalDisclaimer ? "；含非医疗器械免责声明" : ""}。`,
	].join("\n");

	return {
		url: originalUrl,
		finalUrl,
		title: title.slice(0, 120),
		description: description.slice(0, 300),
		copy,
		page: pageNotes.slice(0, 1500),
		...(language ? { language } : {}),
		privacyLinks,
		warnings,
	};
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
	if (!response.body) {
		const text = await response.text();
		return text.slice(0, maxBytes);
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			const remaining = maxBytes - total;
			if (remaining <= 0) break;
			if (value.byteLength > remaining) {
				chunks.push(value.subarray(0, remaining));
				total += remaining;
				break;
			}
			chunks.push(value);
			total += value.byteLength;
		}
	} finally {
		await reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
	const combined = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder("utf-8").decode(combined);
}

/**
 * Fetches a public web landing page with strict SSRF protection, manual redirect validation,
 * timeout, and response size cap.
 */
export async function fetchLandingPage(rawUrl: string, fetcher: FetchLike = fetch): Promise<FetchUrlResponse> {
	let current = validatePublicHttpUrl(rawUrl);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			let res: Response;
			try {
				res = await fetcher(current.toString(), {
					method: "GET",
					redirect: "manual",
					signal: controller.signal,
					headers: {
						"User-Agent": "Landfall-Precheck-Bot/1.0 (+https://landfall.zichengyu.com)",
						Accept: "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.1",
					},
				});
			} catch (err) {
				const timedOut = controller.signal.aborted;
				throw new FetchUrlError(
					502,
					"upstream_error",
					timedOut ? "抓取超时（超过 8 秒），请检查目标页面是否可公开访问。" : `无法访问目标页面：${err instanceof Error ? err.message : "网络异常"}`,
				);
			}

			if (res.status >= 300 && res.status < 400) {
				const location = res.headers.get("location");
				if (!location) throw new FetchUrlError(502, "upstream_error", "目标页面返回重定向但缺少 Location。");
				if (hop >= MAX_REDIRECTS) throw new FetchUrlError(502, "upstream_error", "目标页面重定向次数过多（超过 3 次）。");
				const nextUrl = new URL(location, current).toString();
				current = validatePublicHttpUrl(nextUrl);
				continue;
			}

			if (!res.ok) {
				throw new FetchUrlError(502, "upstream_error", `目标页面返回 HTTP ${res.status}，无法自动抓取。`);
			}

			const contentType = (res.headers.get("content-type") ?? "text/html").toLowerCase();
			if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml") && !contentType.includes("text/plain")) {
				throw new FetchUrlError(400, "unsupported_type", `不支持抓取该内容类型（${contentType.split(";")[0]}），请提供公开 HTML 网页。`);
			}

			const contentLength = Number(res.headers.get("content-length") ?? "0");
			if (Number.isFinite(contentLength) && contentLength > MAX_BYTES * 4) {
				throw new FetchUrlError(400, "too_large", "目标页面体积过大，建议手动复制首屏文案。");
			}

			const html = await readBoundedText(res, MAX_BYTES);
			if (contentType.includes("text/plain")) {
				const plain = html.trim().slice(0, 1800);
				return {
					url: rawUrl.trim(),
					finalUrl: current.toString(),
					title: current.hostname,
					description: "",
					copy: plain,
					page: `抓取来源：${current.toString()}（纯文本页面，未检测 HTML 隐私链接）`,
					privacyLinks: [],
					warnings: ["目标为纯文本页面，请手动补充落地页隐私政策与资质备注。"],
				};
			}
			return extractLandingPage(html, rawUrl.trim(), current.toString());
		}
		throw new FetchUrlError(502, "upstream_error", "重定向次数超出限制。");
	} finally {
		clearTimeout(timer);
	}
}
