export interface FetchUrlRequest {
	url: string;
}

export interface FetchUrlResponse {
	url: string;
	finalUrl: string;
	title: string;
	description: string;
	copy: string;
	page: string;
	language?: string;
	privacyLinks: string[];
	warnings: string[];
}
