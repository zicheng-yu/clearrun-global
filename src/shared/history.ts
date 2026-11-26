import type { ScanSource } from "./api.ts";
import type { Industry, TargetMarket } from "./knowledge.ts";

export interface ScanHistorySummary {
	market: TargetMarket;
	industry?: Industry;
	score?: number;
	findingsCount: number;
	ruleIds: string[];
	source?: ScanSource;
	demoId?: string;
	copySnippet?: string;
	pageSnippet?: string;
}

export interface ScanHistoryItem {
	id: string;
	title: string;
	market: TargetMarket;
	summary: ScanHistorySummary;
	createdAt: number;
}

export interface HistoryListResponse {
	storage: "cloud" | "local";
	authenticated: boolean;
	items: ScanHistoryItem[];
}
