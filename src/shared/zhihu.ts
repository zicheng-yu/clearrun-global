/** Shared types for Landfall's Zhihu Open Platform tracks (search evidence, Zhida audit, hot radar, quota, OAuth). */
import type { Industry, TargetMarket } from "./knowledge.ts";

export type ZhihuEvidenceSource = "live" | "cache" | "snapshot";

export interface ZhihuContentItem {
	title: string;
	contentType: string;
	contentId: string;
	excerpt: string;
	url: string;
	voteUpCount: number;
	commentCount: number;
	authorName: string;
	authorAvatar?: string;
	authorBadgeText?: string;
	editTime?: number;
	comments: string[];
	authorityLevel?: string;
	origin: "zhihu" | "global";
}

export interface ZhihuEvidenceResponse {
	source: ZhihuEvidenceSource;
	reason?: "unconfigured" | "rate_limited" | "upstream_error";
	market: TargetMarket;
	zhihuQuery: string;
	globalQuery: string;
	zhihuItems: ZhihuContentItem[];
	globalItems: ZhihuContentItem[];
	fetchedAt?: number;
}

export type ZhidaModel = "zhida-thinking-1p5" | "zhida-fast-1p5" | "zhida-agent";

export interface ZhihuAuditRequest {
	market: TargetMarket;
	industry?: Industry;
	title: string;
	copy?: string;
	page?: string;
	l1RuleIds?: string[];
	signals?: string[];
	model?: ZhidaModel;
	followUp?: string;
	previousAudit?: string;
}

export interface ZhihuHotItem {
	title: string;
	url: string;
	thumbnailUrl: string;
	summary: string;
	relevanceTag?: string;
}

export interface ZhihuRadarResponse {
	source: ZhihuEvidenceSource;
	reason?: "unconfigured" | "rate_limited" | "upstream_error";
	items: ZhihuHotItem[];
	fetchedAt?: number;
}

export interface ZhihuQuotaItem {
	apiId: string;
	apiName: string;
	totalQuota: number;
	totalUsed: number;
	remainingQuota: number;
}

export interface ZhihuOAuthUser {
	/** Preserved as a lossless string because Zhihu int64 UIDs can exceed Number.MAX_SAFE_INTEGER. */
	uid: string;
	hashId: string;
	fullname: string;
	headline: string;
	avatarPath: string;
	url: string;
}

export interface ZhihuAuthState {
	configured: boolean;
	authenticated: boolean;
	user?: ZhihuOAuthUser;
}

export type ZhihuKnowledgeRecallScope = "personal" | "subscription" | "public";

export interface ZhihuKnowledgeBase {
	/** Preserved as decimal string per official Zhihu Knowledge API contract. */
	knowledgeBaseId: string;
	name: string;
	relation: string;
	isDefault: boolean;
	visibility: string;
	contentCount: number;
	updatedAt?: string;
	description?: string;
}

export interface ZhihuKnowledgeBasesResponse {
	source: "live" | "snapshot";
	reason?: "unconfigured" | "rate_limited" | "upstream_error";
	items: ZhihuKnowledgeBase[];
}

export interface ZhihuKnowledgeHit {
	recallContentId: string;
	knowledgeBaseId?: string;
	title: string;
	/** Ordered chunks preserved as array[string] per official spec (never lossily concatenated). */
	content: string[];
	originUrl?: string;
}

export interface ZhihuKnowledgeSearchRequest {
	query: string;
	knowledgeBaseIds?: string[];
	recallScopes?: ZhihuKnowledgeRecallScope[];
	limit?: number;
}

export interface ZhihuKnowledgeSearchResponse {
	source: "live" | "snapshot";
	reason?: "unconfigured" | "rate_limited" | "upstream_error";
	query: string;
	items: ZhihuKnowledgeHit[];
}
