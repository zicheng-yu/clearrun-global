/**
 * Deployment target isolation for Landfall (Zhihu Hackathon S3 · AI × 出海).
 * Mock is selected only with `--mode mock`. Default mode stays on live settings with placeholder D1
 * until a dedicated Landfall D1 database is provisioned. Nothing in this module creates DNS or
 * uploads a Worker. Never point Landfall at the legacy `clearrun` or `clearrun-global` Workers.
 */

export const CLOUDFLARE_ACCOUNT_ID = "8bd3c442c3f8ce8003575fc10f2cb079";
/** zichengyu.com. Kept for publish notes; the config does not create a route from this id. */
export const ZICHENGYU_ZONE_ID = "4d5cd4ce4448701dfa3de49e4ef55601";

/** Landfall's dedicated Worker. Never rename onto legacy clearrun or clearrun-global Workers. */
export const WORKER_NAME = "landfall";
export const ORIGINAL_WORKER_NAME = "clearrun";
export const PREVIOUS_WORKER_NAME = "clearrun-global";
export const ORIGINAL_HOSTNAME = "clearrun.zichengyu.com";
export const PREVIOUS_HOSTNAME = "global-clearrun.zichengyu.com";

/** Landfall's dedicated hostname under zichengyu.com. */
export const LANDFALL_HOSTNAME = "landfall.zichengyu.com";
export const DEMO_HOSTNAME = LANDFALL_HOSTNAME;
export const DEFAULT_OAUTH_REDIRECT_URI = `https://${LANDFALL_HOSTNAME}/api/auth/zhihu/callback`;

/** Placeholder D1 for mock/demo mode until a dedicated Landfall D1 is created. */
export const DEMO_D1 = {
	id: "00000000-0000-4000-8000-00000000c1a2",
	name: "landfall-demo",
} as const;

/** Placeholder D1 for live mode until a dedicated Landfall live database is created. */
export const LIVE_D1_PLACEHOLDER = {
	id: "00000000-0000-4000-8000-00000000c1a1",
	name: "landfall-db",
} as const;

export interface ModeTarget {
	mock: boolean;
	workerName: typeof WORKER_NAME;
	scanMode: "mock" | "live";
	d1: { readonly id: string; readonly name: string };
	domains: string[];
	requiresOpenRouterSecret: boolean;
}

export function modeTarget(mode: string | undefined): ModeTarget {
	const mock = mode === "mock";
	return {
		mock,
		workerName: WORKER_NAME,
		scanMode: mock ? "mock" : "live",
		d1: mock ? DEMO_D1 : LIVE_D1_PLACEHOLDER,
		domains: mock ? [DEMO_HOSTNAME] : [],
		requiresOpenRouterSecret: !mock,
	};
}
