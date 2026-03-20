import type { SearchRun } from '../../domain/entities/lead';
import type { Lead } from '../../domain/entities/lead';
import type { SearchOptions } from '../../domain/interfaces/crawler.interface';
import { SearchLeadsUseCase } from '../use-cases/search-leads.use-case';

export type SearchRunEvent =
  | { type: 'status'; searchRunId: string; payload: string }
  | { type: 'lead'; searchRunId: string; payload: Lead }
  | { type: 'done'; searchRunId: string }
  | { type: 'error'; searchRunId: string; payload: string };

export class SearchRunnerService {
  private readonly activeRuns = new Map<string, Promise<void>>();
  private readonly listeners = new Map<string, Set<(event: SearchRunEvent) => void>>();

  constructor(private readonly searchLeadsUseCase: SearchLeadsUseCase) {}

  async start(query: string, options?: SearchOptions): Promise<SearchRun> {
    const searchRun = await this.searchLeadsUseCase.prepareSearchRun(query, options);

    const task = this.searchLeadsUseCase
      .executePrepared(
        searchRun,
        query,
        options,
        (lead) => this.emit({ type: 'lead', searchRunId: searchRun.id, payload: lead }),
        (status) => this.emit({ type: 'status', searchRunId: searchRun.id, payload: status })
      )
      .then(() => {
        this.emit({ type: 'done', searchRunId: searchRun.id });
      })
      .then(() => undefined)
      .catch((error) => {
        console.error(`[SearchRunner] Falha no search run ${searchRun.id}:`, error);
        this.emit({
          type: 'error',
          searchRunId: searchRun.id,
          payload: error instanceof Error ? error.message : 'Falha ao executar o search run.',
        });
      })
      .finally(() => {
        this.activeRuns.delete(searchRun.id);
        this.listeners.delete(searchRun.id);
      });

    this.activeRuns.set(searchRun.id, task);
    return searchRun;
  }

  isActive(searchRunId: string): boolean {
    return this.activeRuns.has(searchRunId);
  }

  subscribe(searchRunId: string, listener: (event: SearchRunEvent) => void): () => void {
    const current = this.listeners.get(searchRunId) ?? new Set<(event: SearchRunEvent) => void>();
    current.add(listener);
    this.listeners.set(searchRunId, current);

    return () => {
      const scopedListeners = this.listeners.get(searchRunId);
      if (!scopedListeners) return;
      scopedListeners.delete(listener);
      if (scopedListeners.size === 0 && !this.activeRuns.has(searchRunId)) {
        this.listeners.delete(searchRunId);
      }
    };
  }

  private emit(event: SearchRunEvent): void {
    const scopedListeners = this.listeners.get(event.searchRunId);
    if (!scopedListeners?.size) {
      return;
    }

    scopedListeners.forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        console.error(`[SearchRunner] Listener failure for ${event.searchRunId}:`, error);
      }
    });
  }
}
