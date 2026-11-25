import { describe, expect, it, vi } from "vitest";
import { createApi } from "../../src/worker/index.ts";
import {
	PENDING_COOKIE,
	SESSION_COOKIE,
	buildAuthorizeUrl,
	extractAuthorizationCode,
	parseTokenExchangeJson,
	parseZhihuUserJson,
} from "../../src/worker/zhihu-oauth.ts";
import { createMockD1 } from "./zhihu-client.test.ts";

describe("Zhihu OAuth protocol compatibility helpers", () => {
	it("extracts authorization_code as primary callback param and falls back to code", () => {
		expect(extractAuthorizationCode(new URL("https://landfall.zichengyu.com/api/auth/zhihu/callback?authorization_code=abc123"))).toBe("abc123");
		expect(extractAuthorizationCode(new URL("https://landfall.zichengyu.com/api/auth/zhihu/callback?code=fallback456"))).toBe("fallback456");
		expect(extractAuthorizationCode(new URL("https://landfall.zichengyu.com/api/auth/zhihu/callback"))).toBeUndefined();
	});

	it("preserves int64 uid losslessly beyond JS Number.MAX_SAFE_INTEGER and accepts code:20000", () => {
		const rawProfile = '{"code":20000,"uid":9007199254740993123,"hash_id":"0e4f7a","fullname":"湾区开发者","headline":"出海工程师","avatar_path":"https://picx.zhimg.com/a.jpg","url":"https://openapi.zhihu.com/users/9007199254740993123"}';
		const user = parseZhihuUserJson(rawProfile);
		expect(user?.uid).toBe("9007199254740993123");
		expect(user?.fullname).toBe("湾区开发者");
		expect(user?.hashId).toBe("0e4f7a");

		// Historical error payload returned with HTTP 200 must be rejected.
		expect(parseZhihuUserJson('{"code":404,"data":"User don\'t exist"}')).toBeUndefined();
	});

	it("parses token response with business code 20000", () => {
		const token = parseTokenExchangeJson('{"code":20000,"access_token":"tok_live_1","token_type":"Bearer","expires_in":3600}');
		expect(token).toEqual({ accessToken: "tok_live_1", expiresIn: 3600 });
		expect(parseTokenExchangeJson('{"code":40001,"message":"invalid_grant"}')).toBeUndefined();
	});

	it("builds the authorize redirect URL with exact redirect_uri", () => {
		const url = buildAuthorizeUrl({
			appId: "app-s3",
			appKey: "secret-key",
			redirectUri: "https://landfall.zichengyu.com/api/auth/zhihu/callback",
		});
		const parsed = new URL(url);
		expect(parsed.origin + parsed.pathname).toBe("https://openapi.zhihu.com/authorize");
		expect(parsed.searchParams.get("app_id")).toBe("app-s3");
		expect(parsed.searchParams.get("response_type")).toBe("code");
		expect(parsed.searchParams.get("redirect_uri")).toBe("https://landfall.zichengyu.com/api/auth/zhihu/callback");
		expect(url).not.toContain("secret-key");
	});
});

describe("Zhihu OAuth end-to-end Worker flow", () => {
	it("stays cleanly unconfigured with no login wall, then supports full login -> callback -> me -> logout without leaking tokens", async () => {
		const db = createMockD1();
		const oauthFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/access_token")) {
				const form = new URLSearchParams(String(init?.body ?? ""));
				expect(form.get("code")).toBe("zh_auth_code_99");
				expect(form.get("grant_type")).toBe("authorization_code");
				return new Response(JSON.stringify({ code: 20000, access_token: "server_only_oauth_token", expires_in: 3600 }), { status: 200 });
			}
			if (url.endsWith("/user")) {
				expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer server_only_oauth_token");
				return new Response(
					'{"uid":969570047710216201,"hash_id":"h123","fullname":"测试创作者","headline":"AI出海","avatar_path":"","url":""}',
					{ status: 200 },
				);
			}
			return new Response("not found", { status: 404 });
		});
		const api = createApi(oauthFetch);

		// 1. Unconfigured
		const unconf = await api.request("/api/auth/zhihu/me", {}, { DB: db });
		expect(await unconf.json()).toEqual({ configured: false, authenticated: false });

		const env = {
			DB: db,
			ZHIHU_OAUTH_APP_ID: "app_s3_id",
			ZHIHU_OAUTH_APP_KEY: "app_s3_secret_never_leak",
			ZHIHU_OAUTH_REDIRECT_URI: "https://landfall.zichengyu.com/api/auth/zhihu/callback",
		};

		// 2. Login redirect sets HttpOnly pending marker cookie
		const loginResp = await api.request("https://landfall.zichengyu.com/api/auth/zhihu/login", {}, env);
		expect(loginResp.status).toBe(302);
		expect(loginResp.headers.get("location")).toContain("https://openapi.zhihu.com/authorize?");
		const pendingCookie = loginResp.headers.get("set-cookie") ?? "";
		expect(pendingCookie).toContain(`${PENDING_COOKIE}=`);
		expect(pendingCookie).toContain("HttpOnly");

		// 3. Callback without pending cookie is rejected
		const rejected = await api.request(
			"https://landfall.zichengyu.com/api/auth/zhihu/callback?authorization_code=zh_auth_code_99",
			{},
			env,
		);
		expect(rejected.status).toBe(302);
		expect(rejected.headers.get("location")).toBe("/?auth_error=session_mismatch");

		// 4. Callback with pending cookie succeeds and issues HttpOnly session cookie
		const pendingPair = pendingCookie.split(";")[0];
		const cbResp = await api.request(
			"https://landfall.zichengyu.com/api/auth/zhihu/callback?authorization_code=zh_auth_code_99",
			{ headers: { Cookie: pendingPair } },
			env,
		);
		expect(cbResp.status).toBe(302);
		expect(cbResp.headers.get("location")).toBe("/");
		const setCookies = cbResp.headers.get("set-cookie") ?? "";
		const sessionMatch = setCookies.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
		expect(sessionMatch?.[1]).toBeTruthy();

		// 5. /me returns user profile with lossless int64 uid and NEVER leaks OAuth access_token or app_key
		const meResp = await api.request(
			"https://landfall.zichengyu.com/api/auth/zhihu/me",
			{ headers: { Cookie: `${SESSION_COOKIE}=${sessionMatch?.[1]}` } },
			env,
		);
		const meText = await meResp.text();
		expect(meText).not.toContain("server_only_oauth_token");
		expect(meText).not.toContain("app_s3_secret_never_leak");
		expect(JSON.parse(meText)).toEqual({
			configured: true,
			authenticated: true,
			user: {
				uid: "969570047710216201",
				hashId: "h123",
				fullname: "测试创作者",
				headline: "AI出海",
				avatarPath: "",
				url: "",
			},
		});

		// 6. Logout clears session
		const logoutResp = await api.request(
			"https://landfall.zichengyu.com/api/auth/zhihu/logout",
			{ method: "POST", headers: { Cookie: `${SESSION_COOKIE}=${sessionMatch?.[1]}` } },
			env,
		);
		expect(logoutResp.status).toBe(200);
		const afterLogout = await api.request(
			"https://landfall.zichengyu.com/api/auth/zhihu/me",
			{ headers: { Cookie: `${SESSION_COOKIE}=${sessionMatch?.[1]}` } },
			env,
		);
		expect(await afterLogout.json()).toEqual({ configured: true, authenticated: false });
	});
});
