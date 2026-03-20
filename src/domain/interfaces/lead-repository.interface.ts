import type { Lead, LeadExportRow, LeadStatus, LeadsDashboard, SearchRun } from '../entities/lead';

export interface LeadListFilters {
  q?: string;
  country?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  segment?: string;
  segments?: string[];
  status?: LeadStatus;
  hasPhone?: boolean;
  hasWhatsApp?: boolean;
  hasEmail?: boolean;
  hasWebsite?: boolean;
  scoreGrade?: string;
  minPriorityScore?: number;
  searchRunId?: string;
}

export interface PaginationOptions {
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'updatedAt' | 'displayName' | 'priorityScore';
  sortOrder?: 'asc' | 'desc';
}

export interface LeadListResult {
  data: Lead[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateSearchRunInput {
  query: string;
  location?: string;
}

export interface FinishSearchRunInput {
  totalFound: number;
  totalEnriched: number;
  status: SearchRun['status'];
}

export interface ILeadRepository {
  findLeadById(leadId: string): Promise<Lead | null>;
  resolveLeadMatch(candidate: Lead): Promise<Lead | null>;
  applySegmentTaxonomy(lead: Lead): Promise<Lead>;
  saveLead(lead: Lead): Promise<void>;
  saveLeadsBatch(leads: Lead[]): Promise<void>;
  saveSnapshot(lead: Lead, snapshotType: 'raw' | 'enriched'): Promise<void>;
  saveSnapshotsBatch(items: Array<{ lead: Lead; snapshotType: 'raw' | 'enriched' }>): Promise<void>;
  recordSearchResult(searchRunId: string, lead: Lead, rankPosition: number): Promise<void>;
  recordSearchResultsBatch(searchRunId: string, items: Array<{ lead: Lead; rankPosition: number }>): Promise<void>;
  listLeads(filters?: LeadListFilters, pagination?: PaginationOptions): Promise<LeadListResult>;
  exportLeads(filters?: LeadListFilters): Promise<LeadExportRow[]>;
  getDashboard(filters?: LeadListFilters): Promise<LeadsDashboard>;
  createSearchRun(input: CreateSearchRunInput): Promise<SearchRun>;
  finishSearchRun(searchRunId: string, input: FinishSearchRunInput): Promise<void>;
  findSearchRunById(searchRunId: string): Promise<SearchRun | null>;
  listSearchRuns(limit?: number): Promise<SearchRun[]>;
}
