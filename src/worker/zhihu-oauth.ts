/**
 * Zhihu Hackathon S3 OAuth login skeleton.
 * Implements all four verified protocol behaviors from official Skill docs (`oauth.md`,
 * `hackathon-oauth.md`, `hackathon-user-profile-api.md`):
 *   1. Callback code arrives as `authorization_code` (with fallback to `code`); token exchange uses `code`.
 *   2. Zhihu's callback currently omits `state`; we set a short-lived HttpOnly same-browser marker cookie
 *      `lf_oauth_pending` before redirecting and verify it on callback.
 *   3. `/access_token` and `/user` may return business `code: 20000` on success; verify presence of
 *      `access_token` / user identity fields instead of treating all non-zero `code` as failures.
 *   4. `/user` returns int64 `uid` that can exceed JS `Number.MAX_SAFE_INTEGER`; we preserve `uid`
 *      losslessly as a string before `JSON.parse`.
 *
 * Security boundaries:
 *   - `ZHIHU_OAUTH_APP_KEY` and user OAuth `access_token` stay strictly server-side (D1 `oauth_sessions`).
 *   - Browser only holds an opaque `HttpOnly; Secure; SameSite=Lax` session cookie (`lf_session`).
 *   - Never falls back to `ZHIHU_ACCESS_SECRET` when a user's OAuth session expires or fails.
 */
import { Hono, type Context } from "hono";
import type { ZhihuAuthState, ZhihuOAuthUser } from "../shared/zhihu.ts";
import { deleteOAuthSession, getOAuthSession, saveOAuthSession } from "./store.ts";
import type { FetchLike } from "./zhihu.ts";

export const ZHIHU_OAUTH_BASE = "https://openapi.zhihu.com";
export const SESSION_COOKIE = "lf_session";
export const PENDING_COOKIE = "lf_oauth_pending";

export interface ZhihuOAuthConfig {
	appId: string;
	appKey: string;
	redirectUri: string;
}

export function oauthConfigFor(env: Partial<Pick<Env, "ZHIHU_OAUTH_APP_ID" | "ZHIHU_OAUTH_APP_KEY" | "ZHIHU_OAUTH_REDIRECT_URI">>): ZhihuOAuthConfig | undefined {
	const appId = env.ZHIHU_OAUTH_APP_ID?.trim();
	const appKey = env.ZHIHU_OAUTH_APP_KEY?.trim();
	const redirectUri = env.ZHIHU_OAUTH_REDIRECT_URI?.trim();
	if (!appId || !appKey || !redirectUri) return undefined;
	return { appId, appKey, redirectUri };
}

export function buildAuthorizeUrl(config: ZhihuOAuthConfig): string {
	const url = new URL(`${ZHIHU_OAUTH_BASE}/authorize`);
	url.searchParams.set("redirect_uri", config.redirectUri);
	url.searchParams.set("app_id", config.appId);
	url.searchParams.set("response_type", "code");
	return url.toString();
}

/** Primary callback param observed in live Zhihu OAuth is `authorization_code`; tolerate `code` too. */
export function extractAuthorizationCode(url: URL): string | undefined {
	const raw = url.searchParams.get("authorization_code") ?? url.searchParams.get("code");
	const code = raw?.trim();
	return code ? code : undefined;
}

/**
 * Losslessly quotes top-level or nested integer `"uid": 969570047710216200` before `JSON.parse`,
 * preventing IEEE-754 precision loss on 64-bit Zhihu UIDs.
 */
export function parseZhihuUserJson(rawText: string): ZhihuOAuthUser | undefined {
	const lossless = rawText.replace(/("uid"\s*:\s*)(-?\d+)(?=\s*[,}\]])/g, '$1"$2"');
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(lossless) as Record<string, unknown>;
	} catch {
		return undefined;
	}
	if (!parsed || typeof parsed !== "object") return undefined;
	// Explicit error shapes such as HTTP 200 `{"code":404,"data":"User don't exist"}`.
	const maybeCode = typeof parsed.code === "number" ? parsed.code : undefined;
	if (maybeCode !== undefined && maybeCode !== 0 && maybeCode !== 200 && maybeCode !== 20000) return undefined;
	const root =
		parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
			? (parsed.data as Record<string, unknown>)
			: parsed;
	const uid = typeof root.uid === "string" ? root.uid.trim() : "";
	const hashId = typeof root.hash_id === "string" ? root.hash_id.trim() : "";
	const fullname = typeof root.fullname === "string" ? root.fullname.trim() : "";
	if (!uid && !hashId) return undefined;
	return {
		uid,
		hashId,
		fullname: fullname || "知乎用户",
		headline: typeof root.headline === "string" ? root.headline : "",
		avatarPath: typeof root.avatar_path === "string" ? root.avatar_path : "",
		url: typeof root.url === "string" ? root.url : "",
	};
}

export function parseTokenExchangeJson(rawText: string): { accessToken: string; expiresIn: number } | undefined {
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(rawText) as Record<string, unknown>;
	} catch {
		return undefined;
	}
	const root =
		parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
			? (parsed.data as Record<string, unknown>)
			: parsed;
	const accessToken = typeof root.access_token === "string" ? root.access_token.trim() : "";
	if (!accessToken) return undefined;
	const expiresIn = typeof root.expires_in === "number" && Number.isFinite(root.expires_in) && root.expires_in > 0 ? root.expires_in : 3600;
	return { accessToken, expiresIn };
}

export function readCookie(header: string | undefined, name: string): string | undefined {
	if (!header) return undefined;
	for (const part of header.split(";")) {
		const idx = part.indexOf("=");
		if (idx <= 0) continue;
		const key = part.slice(0, idx).trim();
		if (key === name) return decodeURIComponent(part.slice(idx + 1).trim());
	}
	return undefined;
}

function cookieAttrs(requestUrl: string, maxAge: number): string {
	const secure = new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
	return `Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${maxAge}`;
}

export function createZhihuOAuthRoutes(fetcher: FetchLike = fetch) {
	const auth = new Hono<{ Bindings: Env }>();

	auth.get("/login", (c) => {
		const config = oauthConfigFor(c.env);
		if (!config) {
			return c.json(
				{ error: "oauth_unconfigured", message: "知乎 OAuth 尚未配置凭证（App ID / App Key）。核心预检功能无需登录即可使用。" },
				503,
			);
		}
		const marker = crypto.randomUUID();
		c.header("Set-Cookie", `${PENDING_COOKIE}=${encodeURIComponent(marker)}; ${cookieAttrs(c.req.url, 600)}`);
		return c.redirect(buildAuthorizeUrl(config), 302);
	});

	auth.get("/callback", async (c) => {
		const config = oauthConfigFor(c.env);
		if (!config || !c.env.DB) {
			return c.redirect("/?auth_error=unconfigured", 302);
		}
		const code = extractAuthorizationCode(new URL(c.req.url));
		if (!code) {
			return c.redirect("/?auth_error=missing_code", 302);
		}
		const pending = readCookie(c.req.header("cookie"), PENDING_COOKIE);
		if (!pending) {
			return c.redirect("/?auth_error=session_mismatch", 302);
		}

		// Clear pending login cookie immediately.
		c.header("Set-Cookie", `${PENDING_COOKIE}=; ${cookieAttrs(c.req.url, 0)}`, { append: true });

		const form = new URLSearchParams({
			app_id: config.appId,
			app_key: config.appKey,
			grant_type: "authorization_code",
			redirect_uri: config.redirectUri,
			code,
		});
		const tokenResp = await fetcher(`${ZHIHU_OAUTH_BASE}/access_token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: form.toString(),
		}).catch(() => undefined);
		if (!tokenResp?.ok) {
			return c.redirect("/?auth_error=token_exchange_failed", 302);
		}
		const token = parseTokenExchangeJson(await tokenResp.text());
		if (!token) {
			return c.redirect("/?auth_error=invalid_token_payload", 302);
		}

		const userResp = await fetcher(`${ZHIHU_OAUTH_BASE}/user`, {
			method: "GET",
			headers: { Authorization: `Bearer ${token.accessToken}` },
		}).catch(() => undefined);
		if (!userResp?.ok) {
			return c.redirect("/?auth_error=profile_failed", 302);
		}
		const user = parseZhihuUserJson(await userResp.text());
		if (!user) {
			return c.redirect("/?auth_error=invalid_profile", 302);
		}

		const nowSec = Math.floor(Date.now() / 1000);
		const sessionId = crypto.randomUUID();
		await saveOAuthSession(c.env.DB, {
			sessionId,
			zhihuUid: user.uid || user.hashId,
			profileJson: JSON.stringify(user),
			accessToken: token.accessToken,
			expiresAt: nowSec + token.expiresIn,
			createdAt: nowSec,
		});
		c.header("Set-Cookie", `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; ${cookieAttrs(c.req.url, token.expiresIn)}`, { append: true });
		return c.redirect("/", 302);
	});

	auth.get("/me", async (c: Context<{ Bindings: Env }>) => {
		const configured = Boolean(oauthConfigFor(c.env));
		const resolved = await resolveOAuthSession(c);
		if (!resolved) {
			const hadCookie = Boolean(readCookie(c.req.header("cookie"), SESSION_COOKIE));
			if (hadCookie) c.header("Set-Cookie", `${SESSION_COOKIE}=; ${cookieAttrs(c.req.url, 0)}`);
			const body: ZhihuAuthState = { configured, authenticated: false };
			return c.json(body, 200, { "Cache-Control": "no-store" });
		}
		const body: ZhihuAuthState = { configured, authenticated: true, user: resolved.user };
		return c.json(body, 200, { "Cache-Control": "no-store" });
	});

	auth.post("/logout", async (c) => {
		const sessionId = readCookie(c.req.header("cookie"), SESSION_COOKIE);
		if (sessionId && c.env.DB) {
			await deleteOAuthSession(c.env.DB, sessionId);
		}
		c.header("Set-Cookie", `${SESSION_COOKIE}=; ${cookieAttrs(c.req.url, 0)}`);
		return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
	});

	return auth;
}

/** Resolves the currently signed-in Zhihu OAuth session from the HttpOnly session cookie (returns undefined if anonymous/expired). */
export async function resolveOAuthSession(
	c: Context<{ Bindings: Env }>,
): Promise<{ sessionId: string; zhihuUid: string; user: ZhihuOAuthUser } | undefined> {
	const sessionId = readCookie(c.req.header("cookie"), SESSION_COOKIE);
	if (!sessionId || !c.env.DB) return undefined;
	const session = await getOAuthSession(c.env.DB, sessionId);
	if (!session) return undefined;
	try {
		const user = JSON.parse(session.profileJson) as ZhihuOAuthUser;
		return { sessionId: session.sessionId, zhihuUid: session.zhihuUid, user };
	} catch {
		await deleteOAuthSession(c.env.DB, sessionId);
		return undefined;
	}
}
