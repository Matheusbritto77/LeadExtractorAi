import { Elysia, t } from 'elysia';
import { SearchRunnerService } from '../../application/services/search-runner.service';
import type { SearchLeadsUseCase } from '../../application/use-cases/search-leads.use-case';
import { ListLeadsUseCase } from '../../application/use-cases/list-leads.use-case';
import type { LeadExportRow } from '../../domain/entities/lead';
import type { LeadListFilters, PaginationOptions } from '../../domain/interfaces/lead-repository.interface';

interface LeadControllerDependencies {
  searchLeadsUseCase: SearchLeadsUseCase;
  searchRunnerService: SearchRunnerService;
  listLeadsUseCase: ListLeadsUseCase;
}

export function createLeadController({
  searchLeadsUseCase,
  searchRunnerService,
  listLeadsUseCase,
}: LeadControllerDependencies) {
  return new Elysia({ prefix: '/api' })
    .get('/health', () => ({
      status: 'ok',
      timestamp: new Date().toISOString(),
    }))
    .get('/search', async ({ query }) => {
      const { q, l, limit, pages, ultra } = query;
      const results = await searchLeadsUseCase.execute(q, {
        location: l,
        limit: parsePositiveInteger(limit, 10),
        pages: parsePositiveInteger(pages, 1),
        ultra: parseBoolean(ultra),
      });

      return {
        success: true,
        data: results,
        metadata: {
          count: results.length,
          query: q,
          location: l,
          timestamp: new Date().toISOString(),
        },
      };
    }, {
      query: t.Object({
        q: t.String(),
        l: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        pages: t.Optional(t.String()),
        ultra: t.Optional(t.String()),
      }),
    })
    .post('/search-runs', async ({ body, set }) => {
      const searchRun = await searchRunnerService.start(body.query, {
        location: body.location,
        limit: body.limit,
        pages: body.pages,
        ultra: body.ultra,
      });

      set.status = 202;
      return {
        success: true,
        data: searchRun,
      };
    }, {
      body: t.Object({
        query: t.String(),
        location: t.Optional(t.String()),
        limit: t.Optional(t.Number()),
        pages: t.Optional(t.Number()),
        ultra: t.Optional(t.Boolean()),
      }),
    })
    .get('/leads', async ({ query }) => {
      const { filters, pagination } = parseListQuery(query);
      return listLeadsUseCase.execute(filters, pagination);
    }, {
      query: t.Object({
        q: t.Optional(t.String()),
        country: t.Optional(t.String()),
        neighborhood: t.Optional(t.String()),
        city: t.Optional(t.String()),
        state: t.Optional(t.String()),
        zipCode: t.Optional(t.String()),
        segment: t.Optional(t.String()),
        status: t.Optional(t.String()),
        hasPhone: t.Optional(t.String()),
        hasWhatsApp: t.Optional(t.String()),
        hasEmail: t.Optional(t.String()),
        hasWebsite: t.Optional(t.String()),
        scoreGrade: t.Optional(t.String()),
        minPriorityScore: t.Optional(t.String()),
        searchRunId: t.Optional(t.String()),
        page: t.Optional(t.String()),
        pageSize: t.Optional(t.String()),
        sortBy: t.Optional(t.String()),
        sortOrder: t.Optional(t.String()),
      }),
    })
    .get('/leads/export.csv', async ({ query, set }) => {
      const { filters } = parseListQuery(query);
      const rows = await listLeadsUseCase.export(filters);

      set.headers['content-type'] = 'text/csv; charset=utf-8';
      set.headers['content-disposition'] = 'attachment; filename="leads.csv"';

      return toCsv(rows);
    }, {
      query: t.Object({
        q: t.Optional(t.String()),
        country: t.Optional(t.String()),
        neighborhood: t.Optional(t.String()),
        city: t.Optional(t.String()),
        state: t.Optional(t.String()),
        zipCode: t.Optional(t.String()),
        segment: t.Optional(t.String()),
        status: t.Optional(t.String()),
        hasPhone: t.Optional(t.String()),
        hasWhatsApp: t.Optional(t.String()),
        hasEmail: t.Optional(t.String()),
        hasWebsite: t.Optional(t.String()),
        scoreGrade: t.Optional(t.String()),
        minPriorityScore: t.Optional(t.String()),
        searchRunId: t.Optional(t.String()),
      }),
    })
    .get('/dashboard', async ({ query }) => {
      const { filters } = parseListQuery(query);
      return listLeadsUseCase.dashboard(filters);
    }, {
      query: t.Object({
        q: t.Optional(t.String()),
        country: t.Optional(t.String()),
        neighborhood: t.Optional(t.String()),
        city: t.Optional(t.String()),
        state: t.Optional(t.String()),
        zipCode: t.Optional(t.String()),
        segment: t.Optional(t.String()),
        status: t.Optional(t.String()),
        hasPhone: t.Optional(t.String()),
        hasWhatsApp: t.Optional(t.String()),
        hasEmail: t.Optional(t.String()),
        hasWebsite: t.Optional(t.String()),
        scoreGrade: t.Optional(t.String()),
        minPriorityScore: t.Optional(t.String()),
        searchRunId: t.Optional(t.String()),
      }),
    })
    .get('/search-runs', async ({ query }) => {
      const limit = parsePositiveInteger(query.limit, 20);
      return {
        data: await listLeadsUseCase.listSearchRuns(limit),
      };
    }, {
      query: t.Object({
        limit: t.Optional(t.String()),
      }),
    })
    .get('/search-runs/:id', async ({ params, set }) => {
      const searchRun = await listLeadsUseCase.findSearchRunById(params.id);

      if (!searchRun) {
        set.status = 404;
        return {
          success: false,
          error: 'Search run nao encontrado.',
        };
      }

      return {
        success: true,
        data: searchRun,
      };
    }, {
      params: t.Object({
        id: t.String(),
      }),
    });
}

function parseListQuery(query: Record<string, string | undefined>): {
  filters: LeadListFilters;
  pagination: PaginationOptions;
} {
  return {
    filters: {
      q: query.q,
      country: query.country,
      neighborhood: query.neighborhood,
      city: query.city,
      state: query.state,
      zipCode: query.zipCode,
      segment: query.segment,
      status: query.status as LeadListFilters['status'],
      hasPhone: parseOptionalBoolean(query.hasPhone),
      hasWhatsApp: parseOptionalBoolean(query.hasWhatsApp),
      hasEmail: parseOptionalBoolean(query.hasEmail),
      hasWebsite: parseOptionalBoolean(query.hasWebsite),
      scoreGrade: query.scoreGrade,
      minPriorityScore: query.minPriorityScore ? Number(query.minPriorityScore) : undefined,
      searchRunId: query.searchRunId,
    },
    pagination: {
      page: parsePositiveInteger(query.page, 1),
      pageSize: parsePositiveInteger(query.pageSize, 20),
      sortBy: parseSortBy(query.sortBy),
      sortOrder: parseSortOrder(query.sortOrder),
    },
  };
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBoolean(value: string | undefined): boolean {
  return String(value).toLowerCase() === 'true';
}

function parseOptionalBoolean(value: string | undefined): boolean | undefined {
  if (typeof value !== 'string') return undefined;
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  return undefined;
}

function parseSortBy(value: string | undefined): PaginationOptions['sortBy'] {
  if (value === 'displayName' || value === 'updatedAt' || value === 'priorityScore' || value === 'createdAt') {
    return value;
  }

  return 'createdAt';
}

function parseSortOrder(value: string | undefined): PaginationOptions['sortOrder'] {
  return value?.toLowerCase() === 'asc' ? 'asc' : 'desc';
}

function toCsv(rows: LeadExportRow[]): string {
  const headers = [
    'id',
    'displayName',
    'status',
    'country',
    'segment',
    'neighborhood',
    'street',
    'number',
    'city',
    'state',
    'zipCode',
    'primaryPhone',
    'primaryEmail',
    'primaryWebsite',
    'priorityScore',
    'scoreGrade',
    'createdAt',
  ];

  const dataRows = rows.map((row) => headers.map((header) => escapeCsv(String((row as Record<string, unknown>)[header] ?? ''))).join(','));
  return [headers.join(','), ...dataRows].join('\n');
}

function escapeCsv(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }

  return value;
}
