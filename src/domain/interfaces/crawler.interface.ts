import type { Lead, LeadSeed } from '../entities/lead';

export interface SearchOptions {
  limit?: number;
  offset?: number;
  pages?: number;
  ultra?: boolean;
  location?: string;
  searchRunId?: string;
  excludeCompanyHints?: string[];
}

export type EnrichmentFocus = 'general' | 'phone' | 'email' | 'location';

export interface EnrichmentOptions {
  focus?: EnrichmentFocus;
}

export interface ICrawler {
  name: string;
  search(query: string, options?: SearchOptions): Promise<LeadSeed[]>;
  enrich(lead: Lead, options?: EnrichmentOptions): Promise<LeadSeed>;
}
