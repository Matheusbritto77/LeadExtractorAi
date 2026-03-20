import type {
  ILeadRepository,
  LeadListFilters,
  LeadListResult,
  PaginationOptions,
} from '../../domain/interfaces/lead-repository.interface';
import type { LeadExportRow, LeadsDashboard, SearchRun } from '../../domain/entities/lead';

export class ListLeadsUseCase {
  constructor(private readonly repository: ILeadRepository) {}

  async execute(filters?: LeadListFilters, pagination?: PaginationOptions): Promise<LeadListResult> {
    return this.repository.listLeads(filters, pagination);
  }

  async export(filters?: LeadListFilters): Promise<LeadExportRow[]> {
    return this.repository.exportLeads(filters);
  }

  async dashboard(filters?: LeadListFilters): Promise<LeadsDashboard> {
    return this.repository.getDashboard(filters);
  }

  async findSearchRunById(searchRunId: string): Promise<SearchRun | null> {
    return this.repository.findSearchRunById(searchRunId);
  }

  async listSearchRuns(limit?: number): Promise<SearchRun[]> {
    return this.repository.listSearchRuns(limit);
  }
}
