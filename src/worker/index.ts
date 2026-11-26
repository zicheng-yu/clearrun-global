import { Hono, type Context } from "hono";
import { LaunchInputError, normalizeLaunchRequest, planLaunch } from "../engine/launch/plan.ts";
import type { Health, ScanResponse } from "../shared/api.ts";
import { isoDay } from "../shared/dates.ts";
import { findDemoCase } from "../shared/demo.ts";
import type { HistoryListResponse, ScanHistoryItem, ScanHistorySummary } from "../shared/history.ts";
import { INDUSTRY_LABEL, knowledge, TARGET_MARKETS, TARGET_MARKET_LABEL, type Industry, type TargetMarket } from "../shared/knowledge.ts";
import type { RewriteRequest } from "../shared/rewrite.ts";
import { demoScanSource, modelAnswerMeta } from "../shared/scan-source.ts";
import {
	buildEvidenceQueries,
	snapshotAuditParts,
	snapshotEvidence,
	snapshotKnowledgeBases,
	snapshotKnowledgeSearch,
	snapshotRadar,
} from "../shared/zhihu-snapshots.ts";
import type {
	ZhidaModel,
	ZhihuAuditRequest,
	ZhihuEvidenceResponse,
	ZhihuHotItem,
	ZhihuKnowledgeBasesResponse,
	ZhihuKnowledgeRecallScope,
	ZhihuKnowledgeSearchRequest,
	ZhihuKnowledgeSearchResponse,
	ZhihuQuotaItem,
	ZhihuRadarResponse,
} from "../shared/zhihu.ts";
import { fetchLandingPage, FetchUrlError } from "./fetch-url.ts";
import { BudgetExhaustedError, DEFAULT_MODEL, LlmError, type LlmConfig } from "./openrouter.ts";
import { checkAssets, perceive, PerceiveInputError } from "./perceive.ts";
import { generateRewrite } from "./rewrite.ts";
import { deleteScanHistory, getCachedJson, listScanHistory, llmSpend, saveScanHistory, setCachedJson } from "./store.ts";
import { createZhihuOAuthRoutes, oauthConfigFor, resolveOAuthSession } from "./zhihu-oauth.ts";
import {
	globalSearch,
	hotList,
	listKnowledgeBases,
	queryQuota,
	searchKnowledgeBase,
	zhidaStream,
	ZhihuApiError,
	zhihuSearch,
	type FetchLike,
	type ZhidaMessage,
} from "./zhihu.ts";

type AppContext = Context<{ Bindings: Env }>;

const EVIDENCE_TTL_SEC = 24 * 3600;
const RADAR_TTL_SEC = 12 * 3600;
const QUOTA_TTL_SEC = 5 * 60;
const RADAR_KEYWORDS = /(出海|跨境|AI|大模型|智能|硬件|消费电子|科技|苹果|日本|韩国|美国|新加坡|关税|营销|品牌|监管|FTC|众筹)/i;

function numberOr(value: string | undefined, fallback: number): number {
	const n = Number(value);
	return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** The perception model's settings, when live scanning is on and its key is present. */
function llmFor(env: Env): LlmConfig | undefined {
	if (env.SCAN_MODE !== "live" || !env.DB) return undefined;
	const apiKey = env.OPENROUTER_API_KEY?.trim();
	if (!apiKey) return undefined;
	return {
		apiKey,
		model: env.VISION_MODEL || DEFAULT_MODEL,
		fallbackModels: (env.VISION_FALLBACK_MODELS ?? "")
			.split(",")
			.map((m) => m.trim())
			.filter(Boolean),
		maxTokens: 2000,
		dailyUsd: numberOr(env.LLM_DAILY_USD, 1),
		totalUsd: numberOr(env.LLM_TOTAL_USD, 10),
	};
}

function zhihuSecretFor(env: Env): string | undefined {
	if (env.SCAN_MODE === "mock") return undefined;
	const secret = env.ZHIHU_ACCESS_SECRET?.trim();
	return secret ? secret : undefined;
}

const rateLimited = async (c: AppContext) => {
	if (!c.env.RATE_LIMITER) return false;
	return !(await c.env.RATE_LIMITER.limit({ key: c.req.header("cf-connecting-ip") ?? "local" })).success;
};

function log(message: string, fields: Record<string, unknown> = {}): void {
	console.log(JSON.stringify({ message, ...fields }));
}

const targetMarketsOf = (raw: unknown): TargetMarket[] =>
	Array.isArray(raw) ? [...new Set(raw.filter((m): m is TargetMarket => TARGET_MARKETS.includes(m as TargetMarket)))] : [];

function parseTargetMarket(raw: string | undefined): TargetMarket | undefined {
	return raw && TARGET_MARKETS.includes(raw as TargetMarket) ? (raw as TargetMarket) : undefined;
}

function allowedZhidaModel(raw: unknown): ZhidaModel {
	if (raw === "zhida-fast-1p5" || raw === "zhida-agent" || raw === "zhida-thinking-1p5") return raw;
	return "zhida-thinking-1p5";
}

function buildAuditMessages(req: ZhihuAuditRequest): ZhidaMessage[] {
	const marketName = TARGET_MARKET_LABEL[req.market];
	const industryName = req.industry && req.industry in INDUSTRY_LABEL ? INDUSTRY_LABEL[req.industry as Industry] : "出海产品";
	const baseContext = [
		`目标市场：${marketName}（${req.market}）`,
		`业务品类：${industryName}`,
		`素材标题：${req.title.slice(0, 120)}`,
		req.copy?.trim() ? `宣传文案：\n${req.copy.trim().slice(0, 2000)}` : "",
		req.page?.trim() ? `落地页与资质备注：\n${req.page.trim().slice(0, 1500)}` : "",
		req.l1RuleIds?.length ? `轨道 1 静态规则已命中：${req.l1RuleIds.join("、")}` : "轨道 1 静态规则未命中已知红线（请重点排查长尾盲区与当地法规）。",
	]
		.filter(Boolean)
		.join("\n\n");

	const messages: ZhidaMessage[] = [
		{
			role: "system",
			content: [
				"你是 Landfall 的跨文化与海外宣发合规二审顾问（基于知乎社区实测与公开监管依据）。",
				"请针对用户给出的海外宣发素材，排查静态规则库未覆盖的长尾风险：包括目标市场广告法（如日本景品表示法、药机法、美国 FTC、韩国 PIPC 等）、文化禁忌、价格与对比宣称、以及真实社区舆论槽点。",
				"要求：1) 结论明确分级（高风险 / 需评估 / 留意）；2) 每条风险给出具体依据法规或真实案例线索；3) 给出可直接替换的本地化改法；4) 不编造不存在的法条，拿不准时明确说明需当地法务复核。",
			].join("\n"),
		},
		{ role: "user", content: baseContext },
	];

	if (req.previousAudit?.trim() && req.followUp?.trim()) {
		messages.push({ role: "assistant", content: req.previousAudit.trim().slice(0, 3000) });
		messages.push({ role: "user", content: req.followUp.trim().slice(0, 800) });
	}
	return messages;
}

function streamSnapshotAudit(req: ZhihuAuditRequest, reason: "unconfigured" | "rate_limited" | "upstream_error"): Response {
	const { reasoning, content } = snapshotAuditParts(req);
	const encoder = new TextEncoder();
	const model = `${allowedZhidaModel(req.model)} (snapshot)`;
	const stream = new ReadableStream({
		start(controller) {
			const send = (payload: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
			send({ meta: { source: "snapshot", reason, model } });
			for (const chunk of reasoning) {
				send({ choices: [{ index: 0, delta: { reasoning_content: chunk }, finish_reason: null }] });
			}
			for (const chunk of content) {
				send({ choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] });
			}
			send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
			controller.enqueue(encoder.encode("data: [DONE]\n\n"));
			controller.close();
		},
	});
	return new Response(stream, {
		status: 200,
		headers: {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-store",
			Connection: "keep-alive",
		},
	});
}

function classifyHotRelevance(item: ZhihuHotItem): ZhihuHotItem {
	const text = `${item.title} ${item.summary}`;
	if (/(AI|大模型|OpenAI|Claude|DeepSeek|苹果|芯片|手机|硬件)/i.test(text)) return { ...item, relevanceTag: "科技热度挤占" };
	if (/(出海|跨境|日本|韩国|美国|新加坡|关税|外贸|众筹)/i.test(text)) return { ...item, relevanceTag: "出海议题关注" };
	return { ...item, relevanceTag: "大众热点" };
}

export function createApi(fetcher: FetchLike = fetch) {
	const app = new Hono<{ Bindings: Env }>().basePath("/api");

	app.get("/health", async (c) => {
		const llm = llmFor(c.env);
		const zhihuSecret = zhihuSecretFor(c.env);
		const body: Health = {
			name: "Landfall",
			scan: llm ? "live" : "offline",
			...(llm ? { model: llm.model } : {}),
			zhihu: { mode: zhihuSecret ? "live" : "snapshot" },
			oauth: { configured: Boolean(oauthConfigFor(c.env)) },
		};
		if (llm && c.env.DB) {
			const spend = await llmSpend(c.env.DB);
			body.budget = { todayUsd: Math.round(spend.today * 1e4) / 1e4, dailyCapUsd: llm.dailyUsd };
		}
		if (zhihuSecret) {
			const cacheKey = "quota:core";
			let quotas: ZhihuQuotaItem[] | undefined;
			if (c.env.DB) {
				quotas = (await getCachedJson<ZhihuQuotaItem[]>(c.env.DB, cacheKey))?.data;
			}
			if (!quotas) {
				quotas = await queryQuota(zhihuSecret, ["zhihu_search", "global_search", "hot_list", "zhida_openai", "knowledge"], fetcher).catch(
					() => undefined,
				);
				if (quotas && c.env.DB) {
					await setCachedJson(c.env.DB, cacheKey, "quota", quotas, QUOTA_TTL_SEC).catch(() => undefined);
				}
			}
			if (quotas) body.zhihu = { mode: "live", quotas };
		}
		return c.json(body, 200, { "Cache-Control": "no-store" });
	});

	/** The whole knowledge base (cases, rules, calendar), for tools and agents. The browser bundles its own copy. */
	app.get("/knowledge", (c) => c.json(knowledge, 200, { "Cache-Control": "public, max-age=300" }));

	/** The launch-pressure calendar for one request (the browser computes the same thing locally for what-ifs). */
	app.post("/launch", async (c) => {
		const body = await c.req.json().catch(() => undefined);
		try {
			return c.json(planLaunch(normalizeLaunchRequest(body, isoDay(new Date()))), 200, { "Cache-Control": "no-store" });
		} catch (error) {
			if (error instanceof LaunchInputError) return c.json({ error: "bad_request", message: error.message }, 400);
			throw error;
		}
	});

	/**
	 * Track 1 perception step. A demo case answers from its fixture (no model, works offline); your own
	 * assets go to the multimodal model. Either way the browser judges the signals against the rules.
	 */
	app.post("/scan", async (c) => {
		const body = await c.req.json<{ markets?: unknown; demo?: { caseId?: unknown; variant?: unknown }; assets?: unknown }>().catch(() => undefined);
		if (!body) return c.json({ error: "bad_request", message: "Expected a JSON body" }, 400);
		if (!targetMarketsOf(body.markets).length) return c.json({ error: "bad_request", message: "markets must list at least one of KR, US, SG, JP" }, 400);

		if (body.demo) {
			const demo = typeof body.demo.caseId === "string" ? findDemoCase(body.demo.caseId) : undefined;
			if (!demo) return c.json({ error: "bad_request", message: "Unknown demo case" }, 400);
			const variant = body.demo.variant === "localized" ? demo.localized : demo.original;
			const response: ScanResponse = { signals: variant.signals, source: demoScanSource(c.env.SCAN_MODE) };
			return c.json(response, 200, { "Cache-Control": "no-store" });
		}

		const llm = llmFor(c.env);
		if (!llm || !c.env.DB)
			return c.json({ error: "offline", message: "This deployment has no perception model configured; try a demo case, or add OPENROUTER_API_KEY and run in live mode." }, 503);
		if (await rateLimited(c)) return c.json({ error: "rate_limited", message: "Too many checks from this address. Try again in a minute." }, 429);
		try {
			const assets = checkAssets(body.assets);
			const { signals, model } = await perceive(c.env.DB, llm, assets);
			const answered = modelAnswerMeta(model, llm.model);
			log("scan", { assets: assets.length, signals: signals.length, model: answered.model, fallbackModel: answered.fallbackModel });
			const response: ScanResponse = {
				signals,
				source: "model",
				...(answered.model ? { model: answered.model } : {}),
				...(answered.fallbackModel ? { fallbackModel: true } : {}),
			};
			return c.json(response, 200, { "Cache-Control": "no-store" });
		} catch (error) {
			if (error instanceof PerceiveInputError) return c.json({ error: "bad_request", message: error.message }, 400);
			if (error instanceof BudgetExhaustedError) return c.json({ error: "budget", message: error.message }, 503);
			if (error instanceof LlmError) {
				log("llm error", { status: error.status });
				return c.json({ error: "model_unavailable", message: "The perception model didn't answer. Try again in a moment." }, 502);
			}
			throw error;
		}
	});

	/**
	 * Track 2: Live Zhihu community real-world evidence (`zhihu_search`) + global realtime regulatory facts
	 * (`global_search` with `SearchDB=realtime`), cached in D1 with honest snapshot fallback.
	 */
	app.get("/zhihu/evidence", async (c) => {
		const market = parseTargetMarket(c.req.query("market"));
		if (!market) return c.json({ error: "bad_request", message: "market must be one of KR, US, SG, JP" }, 400);
		const signals = (c.req.query("signals") ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean)
			.slice(0, 8);
		const hint = c.req.query("q")?.trim().slice(0, 80);
		const { zhihuQuery, globalQuery } = buildEvidenceQueries(market, signals, hint);

		const secret = zhihuSecretFor(c.env);
		if (!secret) {
			return c.json(snapshotEvidence(market, signals, "unconfigured", hint), 200, { "Cache-Control": "no-store" });
		}

		const cacheKey = `evidence:${market}:${zhihuQuery}|${globalQuery}`;
		if (c.env.DB) {
			const cached = await getCachedJson<Pick<ZhihuEvidenceResponse, "zhihuItems" | "globalItems">>(c.env.DB, cacheKey).catch(() => undefined);
			if (cached) {
				const body: ZhihuEvidenceResponse = {
					source: "cache",
					market,
					zhihuQuery,
					globalQuery,
					zhihuItems: cached.data.zhihuItems,
					globalItems: cached.data.globalItems,
					fetchedAt: cached.fetchedAt,
				};
				return c.json(body, 200, { "Cache-Control": "no-store" });
			}
		}

		try {
			const [zhihuItems, globalItems] = await Promise.all([
				zhihuSearch(secret, zhihuQuery, 5, fetcher),
				globalSearch(secret, globalQuery, { count: 5, searchDb: "realtime" }, fetcher),
			]);
			const nowSec = Math.floor(Date.now() / 1000);
			if (c.env.DB) {
				await setCachedJson(c.env.DB, cacheKey, "evidence", { zhihuItems, globalItems }, EVIDENCE_TTL_SEC, nowSec).catch(() => undefined);
			}
			const body: ZhihuEvidenceResponse = {
				source: "live",
				market,
				zhihuQuery,
				globalQuery,
				zhihuItems,
				globalItems,
				fetchedAt: nowSec,
			};
			return c.json(body, 200, { "Cache-Control": "no-store" });
		} catch (error) {
			const reason = error instanceof ZhihuApiError && error.isRateLimited ? "rate_limited" : "upstream_error";
			log("zhihu evidence fallback", { market, reason, code: error instanceof ZhihuApiError ? error.code : undefined });
			return c.json(snapshotEvidence(market, signals, reason, hint), 200, { "Cache-Control": "no-store" });
		}
	});

	/**
	 * Track 3: Streaming Zhida long-tail audit (`zhida-thinking-1p5` / `zhida-agent` / `zhida-fast-1p5`).
	 * Emits SSE events (`meta`, `reasoning_content`, `content`, `[DONE]`) in both live and honest snapshot modes.
	 */
	app.post("/zhihu/audit", async (c) => {
		const raw = await c.req.json<Partial<ZhihuAuditRequest>>().catch(() => undefined);
		const market = parseTargetMarket(raw?.market);
		if (!raw || !market || typeof raw.title !== "string" || !raw.title.trim()) {
			return c.json({ error: "bad_request", message: "Expected market (KR|US|SG|JP) and non-empty title" }, 400);
		}
		const req: ZhihuAuditRequest = {
			market,
			industry: raw.industry,
			title: raw.title.trim().slice(0, 120),
			copy: typeof raw.copy === "string" ? raw.copy : undefined,
			page: typeof raw.page === "string" ? raw.page : undefined,
			l1RuleIds: Array.isArray(raw.l1RuleIds) ? raw.l1RuleIds.filter((v): v is string => typeof v === "string").slice(0, 12) : undefined,
			signals: Array.isArray(raw.signals) ? raw.signals.filter((v): v is string => typeof v === "string").slice(0, 12) : undefined,
			model: allowedZhidaModel(raw.model),
			followUp: typeof raw.followUp === "string" ? raw.followUp : undefined,
			previousAudit: typeof raw.previousAudit === "string" ? raw.previousAudit : undefined,
		};

		const secret = zhihuSecretFor(c.env);
		if (!secret) {
			return streamSnapshotAudit(req, "unconfigured");
		}
		if (await rateLimited(c)) {
			return c.json({ error: "rate_limited", message: "请求过于频繁，请稍后再发起直答二审。" }, 429);
		}

		try {
			const model = allowedZhidaModel(req.model);
			const upstream = await zhidaStream(secret, { model, messages: buildAuditMessages(req) }, fetcher);
			if (!upstream.body) return streamSnapshotAudit(req, "upstream_error");
			const encoder = new TextEncoder();
			const metaLine = encoder.encode(`data: ${JSON.stringify({ meta: { source: "live", model } })}\n\n`);
			const reader = upstream.body.getReader();
			const stream = new ReadableStream({
				async start(controller) {
					controller.enqueue(metaLine);
					try {
						while (true) {
							const { done, value } = await reader.read();
							if (done) break;
							if (value) controller.enqueue(value);
						}
					} finally {
						reader.releaseLock();
						controller.close();
					}
				},
			});
			return new Response(stream, {
				status: 200,
				headers: {
					"Content-Type": "text/event-stream; charset=utf-8",
					"Cache-Control": "no-store",
					Connection: "keep-alive",
				},
			});
		} catch (error) {
			const reason = error instanceof ZhihuApiError && error.isRateLimited ? "rate_limited" : "upstream_error";
			log("zhihu audit fallback", { market, reason, code: error instanceof ZhihuApiError ? error.code : undefined });
			return streamSnapshotAudit(req, reason);
		}
	});

	/** Hot-list radar for launch planning (cached 30 minutes in D1). */
	app.get("/zhihu/radar", async (c) => {
		const secret = zhihuSecretFor(c.env);
		if (!secret) {
			return c.json(snapshotRadar("unconfigured"), 200, { "Cache-Control": "no-store" });
		}
		const cacheKey = "radar:hot_list:20";
		if (c.env.DB) {
			const cached = await getCachedJson<ZhihuHotItem[]>(c.env.DB, cacheKey).catch(() => undefined);
			if (cached) {
				const body: ZhihuRadarResponse = { source: "cache", items: cached.data, fetchedAt: cached.fetchedAt };
				return c.json(body, 200, { "Cache-Control": "no-store" });
			}
		}
		try {
			const raw = await hotList(secret, 20, fetcher);
			const relevant = raw.filter((item) => RADAR_KEYWORDS.test(`${item.title} ${item.summary}`)).map(classifyHotRelevance);
			const items = (relevant.length ? relevant : raw.slice(0, 6).map(classifyHotRelevance)).slice(0, 8);
			const nowSec = Math.floor(Date.now() / 1000);
			if (c.env.DB) {
				await setCachedJson(c.env.DB, cacheKey, "hot_list", items, RADAR_TTL_SEC, nowSec).catch(() => undefined);
			}
			const body: ZhihuRadarResponse = { source: "live", items, fetchedAt: nowSec };
			return c.json(body, 200, { "Cache-Control": "no-store" });
		} catch (error) {
			const reason = error instanceof ZhihuApiError && error.isRateLimited ? "rate_limited" : "upstream_error";
			log("zhihu radar fallback", { reason, code: error instanceof ZhihuApiError ? error.code : undefined });
			return c.json(snapshotRadar(reason), 200, { "Cache-Control": "no-store" });
		}
	});

	/**
	 * Beat 3: Compliant localization rewrite generator (`zhida-fast-1p5` → frugal OpenRouter → honest snapshot).
	 */
	app.post("/rewrite", async (c) => {
		const raw = await c.req.json<Partial<RewriteRequest>>().catch(() => undefined);
		const market = parseTargetMarket(raw?.market);
		if (!raw || !market || typeof raw.title !== "string" || !raw.title.trim()) {
			return c.json({ error: "bad_request", message: "Expected market (KR|US|SG|JP) and non-empty title" }, 400);
		}
		if (!raw.copy?.trim() && !raw.page?.trim()) {
			return c.json({ error: "bad_request", message: "请提供至少一段发布文案或落地页备注以生成改写建议。" }, 400);
		}
		const zhihuSecret = zhihuSecretFor(c.env);
		const llm = llmFor(c.env);
		if ((zhihuSecret || llm) && (await rateLimited(c))) {
			return c.json({ error: "rate_limited", message: "改写请求过于频繁，请稍后再试。" }, 429);
		}
		const req: RewriteRequest = {
			market,
			industry: raw.industry,
			title: raw.title.trim().slice(0, 120),
			copy: typeof raw.copy === "string" ? raw.copy.slice(0, 4000) : undefined,
			page: typeof raw.page === "string" ? raw.page.slice(0, 4000) : undefined,
			l1RuleIds: Array.isArray(raw.l1RuleIds) ? raw.l1RuleIds.filter((v): v is string => typeof v === "string").slice(0, 12) : undefined,
			auditSummary: typeof raw.auditSummary === "string" ? raw.auditSummary.slice(0, 2000) : undefined,
			instruction: typeof raw.instruction === "string" ? raw.instruction.slice(0, 300) : undefined,
		};
		const response = await generateRewrite(req, { zhihuSecret, llm, db: c.env.DB, fetcher });
		log("rewrite", { market, source: response.source, changes: response.changes.length });
		return c.json(response, 200, { "Cache-Control": "no-store" });
	});

	/**
	 * SSRF-hardened public landing-page extractor for pasting indie/crowdfunding/storefront URLs.
	 */
	app.post("/fetch-url", async (c) => {
		const raw = await c.req.json<{ url?: unknown }>().catch(() => undefined);
		if (!raw || typeof raw.url !== "string" || !raw.url.trim()) {
			return c.json({ error: "bad_request", message: "请提供要抓取的公开网页链接（https://...）。" }, 400);
		}
		if (await rateLimited(c)) {
			return c.json({ error: "rate_limited", message: "抓取请求过于频繁，请稍后再试。" }, 429);
		}
		try {
			const extracted = await fetchLandingPage(raw.url, fetcher);
			log("fetch_url", { host: new URL(extracted.finalUrl).hostname, privacyLinks: extracted.privacyLinks.length });
			return c.json(extracted, 200, { "Cache-Control": "no-store" });
		} catch (error) {
			if (error instanceof FetchUrlError) {
				return c.json({ error: error.code, message: error.message }, error.status as 400 | 502);
			}
			throw error;
		}
	});

	/**
	 * Optional bonus: List brand private/subscribed Zhihu Knowledge Bases (`GET /api/v1/knowledge/bases`).
	 */
	app.get("/zhihu/knowledge/bases", async (c) => {
		const rawScope = c.req.query("scope");
		const scope: "all" | "created" | "subscribed" = rawScope === "created" || rawScope === "subscribed" ? rawScope : "all";
		const secret = zhihuSecretFor(c.env);
		if (!secret) {
			return c.json(snapshotKnowledgeBases("unconfigured"), 200, { "Cache-Control": "no-store" });
		}
		try {
			const items = await listKnowledgeBases(secret, scope, fetcher);
			const body: ZhihuKnowledgeBasesResponse = { source: "live", items };
			return c.json(body, 200, { "Cache-Control": "no-store" });
		} catch (error) {
			const reason = error instanceof ZhihuApiError && error.isRateLimited ? "rate_limited" : "upstream_error";
			log("zhihu knowledge bases fallback", { reason, code: error instanceof ZhihuApiError ? error.code : undefined });
			return c.json(snapshotKnowledgeBases(reason), 200, { "Cache-Control": "no-store" });
		}
	});

	/**
	 * Optional bonus: Search private brand overseas playbook in Zhihu Knowledge Base (`POST /api/v1/knowledge/search`).
	 */
	app.post("/zhihu/knowledge/search", async (c) => {
		const raw = await c.req.json<Partial<ZhihuKnowledgeSearchRequest>>().catch(() => undefined);
		const query = typeof raw?.query === "string" ? raw.query.trim().slice(0, 200) : "";
		if (!query) {
			return c.json({ error: "bad_request", message: "请提供知识库检索关键词（query）。" }, 400);
		}
		const secret = zhihuSecretFor(c.env);
		if (!secret) {
			return c.json(snapshotKnowledgeSearch(query, "unconfigured"), 200, { "Cache-Control": "no-store" });
		}
		if (await rateLimited(c)) {
			return c.json({ error: "rate_limited", message: "知识库检索过于频繁，请稍后再试。" }, 429);
		}
		const knowledgeBaseIds = Array.isArray(raw?.knowledgeBaseIds)
			? raw.knowledgeBaseIds.filter((v): v is string => typeof v === "string" && /^\d+$/.test(v.trim())).slice(0, 5)
			: undefined;
		const validScopes = new Set<ZhihuKnowledgeRecallScope>(["personal", "subscription", "public"]);
		const recallScopes = Array.isArray(raw?.recallScopes)
			? raw.recallScopes.filter((v): v is ZhihuKnowledgeRecallScope => typeof v === "string" && validScopes.has(v as ZhihuKnowledgeRecallScope))
			: undefined;
		const limit = typeof raw?.limit === "number" && Number.isFinite(raw.limit) ? Math.max(1, Math.min(10, Math.round(raw.limit))) : 5;
		try {
			const items = await searchKnowledgeBase(
				secret,
				{
					query,
					...(knowledgeBaseIds?.length ? { knowledgeBaseIds } : {}),
					...(recallScopes?.length ? { recallScopes } : !knowledgeBaseIds?.length ? { recallScopes: ["personal"] } : {}),
					limit,
				},
				fetcher,
			);
			const body: ZhihuKnowledgeSearchResponse = { source: "live", query, items };
			return c.json(body, 200, { "Cache-Control": "no-store" });
		} catch (error) {
			const reason = error instanceof ZhihuApiError && error.isRateLimited ? "rate_limited" : "upstream_error";
			log("zhihu knowledge search fallback", { reason, code: error instanceof ZhihuApiError ? error.code : undefined });
			return c.json(snapshotKnowledgeSearch(query, reason), 200, { "Cache-Control": "no-store" });
		}
	});

	/**
	 * Cloud precheck history scoped to the authenticated Zhihu OAuth user (zero login wall: GET returns empty local mode if anonymous).
	 */
	app.get("/history", async (c) => {
		const session = await resolveOAuthSession(c);
		if (!session || !c.env.DB) {
			const body: HistoryListResponse = { storage: "local", authenticated: false, items: [] };
			return c.json(body, 200, { "Cache-Control": "no-store" });
		}
		const rows = await listScanHistory(c.env.DB, session.zhihuUid, 20);
		const items: ScanHistoryItem[] = [];
		for (const row of rows) {
			const market = parseTargetMarket(row.market);
			if (!market) continue;
			try {
				const summary = JSON.parse(row.summaryJson) as ScanHistorySummary;
				items.push({ id: row.id, title: row.title, market, summary, createdAt: row.createdAt });
			} catch {
				// Skip malformed legacy records cleanly
			}
		}
		const body: HistoryListResponse = { storage: "cloud", authenticated: true, items };
		return c.json(body, 200, { "Cache-Control": "no-store" });
	});

	app.post("/history", async (c) => {
		const session = await resolveOAuthSession(c);
		if (!session || !c.env.DB) {
			return c.json({ error: "unauthorized", message: "请先通过知乎 OAuth 登录以启用云端历史记录同步。" }, 401);
		}
		const raw = await c.req.json<{ title?: unknown; market?: unknown; summary?: unknown }>().catch(() => undefined);
		const market = parseTargetMarket(typeof raw?.market === "string" ? raw.market : undefined);
		const title = typeof raw?.title === "string" ? raw.title.trim().slice(0, 120) : "";
		if (!raw || !market || !title || !raw.summary || typeof raw.summary !== "object") {
			return c.json({ error: "bad_request", message: "Expected title, market (KR|US|SG|JP), and summary object" }, 400);
		}
		const s = raw.summary as Partial<ScanHistorySummary>;
		const summary: ScanHistorySummary = {
			market,
			...(s.industry && s.industry in INDUSTRY_LABEL ? { industry: s.industry } : {}),
			...(typeof s.score === "number" && Number.isFinite(s.score) ? { score: Math.max(0, Math.min(100, Math.round(s.score))) } : {}),
			findingsCount: typeof s.findingsCount === "number" && Number.isFinite(s.findingsCount) ? Math.max(0, Math.round(s.findingsCount)) : 0,
			ruleIds: Array.isArray(s.ruleIds) ? s.ruleIds.filter((v): v is string => typeof v === "string").slice(0, 20) : [],
			...(typeof s.source === "string" ? { source: s.source } : {}),
			...(typeof s.demoId === "string" ? { demoId: s.demoId.slice(0, 40) } : {}),
			...(typeof s.copySnippet === "string" ? { copySnippet: s.copySnippet.slice(0, 400) } : {}),
			...(typeof s.pageSnippet === "string" ? { pageSnippet: s.pageSnippet.slice(0, 400) } : {}),
		};
		const id = crypto.randomUUID();
		const createdAt = Math.floor(Date.now() / 1000);
		await saveScanHistory(c.env.DB, {
			id,
			zhihuUid: session.zhihuUid,
			title,
			market,
			summaryJson: JSON.stringify(summary),
			createdAt,
		});
		const item: ScanHistoryItem = { id, title, market, summary, createdAt };
		return c.json(item, 201, { "Cache-Control": "no-store" });
	});

	app.delete("/history/:id", async (c) => {
		const session = await resolveOAuthSession(c);
		if (!session || !c.env.DB) {
			return c.json({ error: "unauthorized", message: "请先登录知乎账号。" }, 401);
		}
		const id = c.req.param("id").trim();
		if (!id) return c.json({ error: "bad_request", message: "Missing history id" }, 400);
		await deleteScanHistory(c.env.DB, id, session.zhihuUid);
		return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
	});

	/** Zhihu Hackathon S3 OAuth login skeleton (`/api/auth/zhihu/*`). Zero login wall. */
	app.route("/auth/zhihu", createZhihuOAuthRoutes(fetcher));

	return app;
}

export const api = createApi();

export default {
	fetch: (request, env, ctx) => api.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
