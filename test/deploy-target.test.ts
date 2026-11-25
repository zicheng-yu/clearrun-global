import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	DEFAULT_OAUTH_REDIRECT_URI,
	DEMO_D1,
	DEMO_HOSTNAME,
	LANDFALL_HOSTNAME,
	LIVE_D1_PLACEHOLDER,
	ORIGINAL_HOSTNAME,
	ORIGINAL_WORKER_NAME,
	PREVIOUS_HOSTNAME,
	PREVIOUS_WORKER_NAME,
	WORKER_NAME,
	modeTarget,
} from "../src/shared/deploy-target.ts";
import { OAUTH_SESSIONS_SCHEMA, SCAN_HISTORY_SCHEMA, ZHIHU_CACHE_SCHEMA } from "../src/shared/ledger.ts";

describe("Landfall deploy target isolation", () => {
	it("isolates Landfall onto its own worker, hostname, and placeholder D1 away from legacy ClearRun deployments", () => {
		expect(WORKER_NAME).toBe("landfall");
		expect(LANDFALL_HOSTNAME).toBe("landfall.zichengyu.com");
		expect(DEFAULT_OAUTH_REDIRECT_URI).toBe("https://landfall.zichengyu.com/api/auth/zhihu/callback");

		const mock = modeTarget("mock");
		expect(mock.workerName).toBe("landfall");
		expect(mock.workerName).not.toBe(ORIGINAL_WORKER_NAME);
		expect(mock.workerName).not.toBe(PREVIOUS_WORKER_NAME);
		expect(mock.scanMode).toBe("mock");
		expect(mock.d1).toEqual(DEMO_D1);
		expect(mock.domains).toEqual([DEMO_HOSTNAME]);
		expect(mock.domains).not.toContain(ORIGINAL_HOSTNAME);
		expect(mock.domains).not.toContain(PREVIOUS_HOSTNAME);
		expect(mock.domains).not.toContain("clearrun-global.zichengyu.com");
		expect(mock.requiresOpenRouterSecret).toBe(false);

		for (const mode of [undefined, "production", "development", "live"]) {
			const live = modeTarget(mode);
			expect(live.mock, mode ?? "undefined").toBe(false);
			expect(live.scanMode).toBe("live");
			expect(live.d1).toEqual(LIVE_D1_PLACEHOLDER);
			expect(live.d1.id).not.toBe(DEMO_D1.id);
			expect(live.d1.id).not.toBe("1537b307-566a-40fc-8bf9-04ae80dac074");
			expect(live.domains).toEqual([]);
			expect(live.requiresOpenRouterSecret).toBe(true);
		}
	});

	it("does not hard-code legacy ClearRun hostnames or workers into cloudflare.config.ts", () => {
		const source = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");
		expect(source).toContain("modeTarget");
		expect(source).toContain("ZHIHU_ACCESS_SECRET");
		expect(source).toContain("ZHIHU_OAUTH_APP_KEY");
		expect(source).not.toContain("clearrun-global.zichengyu.com");
		expect(source).not.toContain(ORIGINAL_HOSTNAME);
		expect(source).not.toContain(PREVIOUS_HOSTNAME);
		expect(source).not.toMatch(/name:\s*"clearrun"/);
	});

	it("keeps migrations/0002_zhihu.sql synchronized with shared D1 DDL schemas and free of secrets", () => {
		const sql = readFileSync(new URL("../migrations/0002_zhihu.sql", import.meta.url), "utf8");
		expect(sql).toContain(ZHIHU_CACHE_SCHEMA);
		expect(sql).toContain(OAUTH_SESSIONS_SCHEMA);
		expect(sql).toContain(SCAN_HISTORY_SCHEMA);
		expect(sql).not.toMatch(/clearrun\.zichengyu\.com|OPENROUTER|ACCESS_SECRET|APP_KEY/i);
	});
});
