import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };
import { CLOUDFLARE_ACCOUNT_ID, DEFAULT_OAUTH_REDIRECT_URI, modeTarget } from "./src/shared/deploy-target.ts";

export default defineConfig(({ mode }) => {
	// Default mode is live. Mock is opt-in (`cf dev|build|deploy --mode mock`).
	// Never point Landfall at the legacy `clearrun` or `clearrun-global` Workers or databases.
	const target = modeTarget(mode);
	return {
		accountId: CLOUDFLARE_ACCOUNT_ID,
		worker: {
			name: target.workerName,
			compatibilityDate: "2026-10-06",
			compatibilityFlags: ["nodejs_compat"],
			entrypoint,
			assets: {
				notFoundHandling: "single-page-application",
				runWorkerFirst: ["/api/*"],
			},
			...(target.domains.length ? { domains: target.domains } : {}),
			observability: {
				enabled: true,
				logs: { enabled: true, headSamplingRate: 1 },
			},
			env: {
				SCAN_MODE: bindings.text<"mock" | "live">(target.scanMode),
				// OpenRouter model IDs for multimodal visual perception (optional; Zhihu APIs run independently).
				VISION_MODEL: bindings.text("anthropic/claude-sonnet-5.5"),
				VISION_FALLBACK_MODELS: bindings.text("anthropic/claude-haiku-5.5"),
				// Spending caps in US dollars, enforced before every OpenRouter call (ledger in D1).
				LLM_DAILY_USD: bindings.text("1"),
				LLM_TOTAL_USD: bindings.text("10"),
				// Zhihu Hackathon S3 OAuth public config (non-secret). Leave APP_ID empty to hide login button.
				ZHIHU_OAUTH_APP_ID: bindings.text(""),
				ZHIHU_OAUTH_REDIRECT_URI: bindings.text(DEFAULT_OAUTH_REDIRECT_URI),
				...(target.requiresOpenRouterSecret
					? {
							OPENROUTER_API_KEY: bindings.secret(),
							ZHIHU_ACCESS_SECRET: bindings.secret(),
							ZHIHU_OAUTH_APP_KEY: bindings.secret(),
						}
					: {}),
				ASSETS: bindings.assets(),
				DB: bindings.d1({ id: target.d1.id, name: target.d1.name }),
				// Per-IP limit on model / live API calls.
				RATE_LIMITER: bindings.rateLimit({ namespace: "7312", simple: { limit: 10, period: 60 } }),
			},
		},
	};
});
