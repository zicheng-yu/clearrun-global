import { describe, expect, it, vi } from "vitest";
import { extractLandingPage, fetchLandingPage, FetchUrlError, validatePublicHttpUrl } from "../../src/worker/fetch-url.ts";
import { createApi } from "../../src/worker/index.ts";

describe("validatePublicHttpUrl SSRF guard", () => {
	it("allows standard public https and http URLs", () => {
		expect(validatePublicHttpUrl("https://example.com/launch").hostname).toBe("example.com");
		expect(validatePublicHttpUrl("http://shop.example.co.jp/product?a=1").hostname).toBe("shop.example.co.jp");
	});

	it("rejects localhost, private IPs, cloud metadata, numeric IPs, credentials, non-standard ports, and non-http protocols", () => {
		const blocked = [
			"http://localhost/admin",
			"http://api.localhost/test",
			"http://127.0.0.1/",
			"http://169.254.169.254/latest/meta-data/",
			"http://10.0.0.1/internal",
			"http://192.168.1.1/",
			"http://[::1]/",
			"http://[::ffff:127.0.0.1]/",
			"http://0x7f000001/",
			"http://2130706433/",
			"http://metadata.google.internal/computeMetadata/v1/",
			"http://service.internal/secret",
			"https://user:pass@example.com/",
			"https://example.com:8787/",
			"file:///etc/passwd",
			"javascript:alert(1)",
			"ftp://example.com/file",
		];
		for (const url of blocked) {
			expect(() => validatePublicHttpUrl(url), url).toThrow(FetchUrlError);
		}
	});
});

describe("extractLandingPage & fetchLandingPage", () => {
	it("extracts title, meta description, clean copy, and privacy notes while stripping scripts", () => {
		const html = `<!doctype html>
		<html lang="ja">
			<head>
				<title>LumaRing 日本先行販売</title>
				<meta name="description" content="重さ3.2gのスマートリング" />
				<style>.hidden { display: none; }</style>
				<script>window.__SECRET__ = "ignore";</script>
			</head>
			<body>
				<h1>顧客満足度 No.1！通常価格 ¥29,800 → 今だけ ¥9,800</h1>
				<p>着けるだけで不眠症を改善し、睡眠時無呼吸も自動ケアします。</p>
				<footer><a href="/privacy-policy">プライバシーポリシー</a></footer>
			</body>
		</html>`;
		const out = extractLandingPage(html, "https://lumaring.example.jp/", "https://lumaring.example.jp/");
		expect(out.title).toBe("LumaRing 日本先行販売");
		expect(out.language).toBe("ja");
		expect(out.copy).toContain("顧客満足度 No.1");
		expect(out.copy).not.toContain("__SECRET__");
		expect(out.privacyLinks).toContain("https://lumaring.example.jp/privacy-policy");
		expect(out.page).toContain("privacy-policy");
	});

	it("blocks SSRF redirects to internal cloud metadata endpoints", async () => {
		const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest/meta-data/" } }));
		await expect(fetchLandingPage("https://public.example.com/promo", fetcher)).rejects.toMatchObject({
			status: 400,
			code: "blocked_host",
		});
	});

	it("serves POST /api/fetch-url and returns 400 for blocked URLs", async () => {
		const fetcher = vi.fn(
			async () =>
				new Response(
					`<html lang="en"><head><title>Mira Launch</title></head><body><h1>100% accurate AI assistant</h1><p>Fire your assistant today and switch to automated workflows.</p></body></html>`,
					{ status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
				),
		);
		const api = createApi(fetcher);
		const env = { SCAN_MODE: "mock" } as Env;

		const okRes = await api.request(
			"/api/fetch-url",
			{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://mira.example.com/" }) },
			env,
		);
		expect(okRes.status).toBe(200);
		const okBody = (await okRes.json()) as { title: string; copy: string; page: string };
		expect(okBody.title).toBe("Mira Launch");
		expect(okBody.copy).toContain("100% accurate AI assistant");
		expect(okBody.page).toContain("未在页面链接中检测到隐私政策");

		const blockedRes = await api.request(
			"/api/fetch-url",
			{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "http://127.0.0.1:8787/" }) },
			env,
		);
		expect(blockedRes.status).toBe(400);
	});
});
