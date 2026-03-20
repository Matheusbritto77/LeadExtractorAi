import { Elysia, t } from 'elysia';
import { DispatchCampaignUseCase } from '../../application/use-cases/dispatch-campaign.use-case';
import { ManageCampaignsUseCase } from '../../application/use-cases/manage-campaigns.use-case';
import type { CreateCampaignDraftInput, SendCampaignInput } from '../../domain/entities/campaign';

interface CampaignControllerDependencies {
  manageCampaignsUseCase: ManageCampaignsUseCase;
  dispatchCampaignUseCase: DispatchCampaignUseCase;
}

export function createCampaignController({ manageCampaignsUseCase, dispatchCampaignUseCase }: CampaignControllerDependencies) {
  return new Elysia({ prefix: '/api/campaigns' })
    .get('/options', async ({ query }) => manageCampaignsUseCase.getAudienceOptions({
      segment: query.segment,
      segments: parseStringList(query.segments),
      country: query.country,
      state: query.state,
      city: query.city,
    }), {
      query: t.Object({
        segment: t.Optional(t.String()),
        segments: t.Optional(t.String()),
        country: t.Optional(t.String()),
        state: t.Optional(t.String()),
        city: t.Optional(t.String()),
      }),
    })
    .post('/preview', async ({ body }) => manageCampaignsUseCase.preview(normalizeCampaignFilters(body.filters), body.templateBody), {
      body: t.Object({
        filters: campaignFiltersSchema(),
        templateBody: t.String(),
      }),
    })
    .post('/drafts', async ({ body, set }) => {
      const input: CreateCampaignDraftInput = {
        name: body.name,
        channel: body.channel,
        filters: normalizeCampaignFilters(body.filters),
        template: body.template,
        dispatchSettings: body.dispatchSettings,
      };

      const draft = await manageCampaignsUseCase.saveDraft(input);
      set.status = 201;
      return {
        success: true,
        data: draft,
      };
    }, {
      body: t.Object({
        name: t.String(),
        channel: t.Literal('whatsapp'),
        filters: campaignFiltersSchema(),
        template: t.Object({
          body: t.String(),
          imageUrl: t.Optional(t.String()),
        }),
        dispatchSettings: t.Optional(t.Object({
          delayMs: t.Optional(t.Number()),
        })),
      }),
    })
    .post('/send', async ({ body, set }) => {
      const input: SendCampaignInput = {
        name: body.name,
        channel: body.channel,
        filters: normalizeCampaignFilters(body.filters),
        template: body.template,
        limit: body.limit,
        delayMs: body.delayMs,
      };

      try {
        const result = await dispatchCampaignUseCase.execute(input);
        set.status = 202;
        return {
          success: true,
          data: result,
        };
      } catch (error) {
        set.status = 400;
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Falha ao iniciar o disparo.',
        };
      }
    }, {
      body: t.Object({
        name: t.Optional(t.String()),
        channel: t.Literal('whatsapp'),
        filters: campaignFiltersSchema(),
        template: t.Object({
          body: t.String(),
          imageUrl: t.Optional(t.String()),
        }),
        limit: t.Optional(t.Number()),
        delayMs: t.Optional(t.Number()),
      }),
    })
    .get('/dispatches', async ({ query }) => ({
      data: await dispatchCampaignUseCase.list(parsePositiveInteger(query.limit, 10)),
    }), {
      query: t.Object({
        limit: t.Optional(t.String()),
      }),
    })
    .get('/dispatches/:id', async ({ params, set }) => {
      const dispatch = await dispatchCampaignUseCase.findById(params.id);

      if (!dispatch) {
        set.status = 404;
        return {
          success: false,
          error: 'Dispatch nao encontrado.',
        };
      }

      return {
        success: true,
        data: dispatch,
      };
    }, {
      params: t.Object({
        id: t.String(),
      }),
    })
    .post('/dispatches/:id/pause', async ({ params, set }) => {
      try {
        const dispatch = await dispatchCampaignUseCase.pause(params.id);
        return {
          success: true,
          data: dispatch,
        };
      } catch (error) {
        set.status = 400;
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Falha ao pausar o dispatch.',
        };
      }
    }, {
      params: t.Object({
        id: t.String(),
      }),
    })
    .post('/dispatches/:id/resume', async ({ params, set }) => {
      try {
        const dispatch = await dispatchCampaignUseCase.resume(params.id);
        return {
          success: true,
          data: dispatch,
        };
      } catch (error) {
        set.status = 400;
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Falha ao retomar o dispatch.',
        };
      }
    }, {
      params: t.Object({
        id: t.String(),
      }),
    })
    .delete('/dispatches/:id', async ({ params, set }) => {
      try {
        await dispatchCampaignUseCase.delete(params.id);
        return {
          success: true,
        };
      } catch (error) {
        set.status = 400;
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Falha ao excluir o dispatch.',
        };
      }
    }, {
      params: t.Object({
        id: t.String(),
      }),
    })
    .get('/drafts', async ({ query }) => ({
      data: await manageCampaignsUseCase.listDrafts(parsePositiveInteger(query.limit, 20)),
    }), {
      query: t.Object({
        limit: t.Optional(t.String()),
      }),
    })
    .get('/drafts/:id', async ({ params, set }) => {
      const draft = await manageCampaignsUseCase.findDraftById(params.id);

      if (!draft) {
        set.status = 404;
        return {
          success: false,
          error: 'Campanha nao encontrada.',
        };
      }

      return {
        success: true,
        data: draft,
      };
    }, {
      params: t.Object({
        id: t.String(),
      }),
    });
}

function campaignFiltersSchema() {
  return t.Object({
    segment: t.Optional(t.String()),
    segments: t.Optional(t.Array(t.String())),
    country: t.Optional(t.String()),
    state: t.Optional(t.String()),
    city: t.Optional(t.String()),
    neighborhood: t.Optional(t.String()),
    hasWebsite: t.Optional(t.Boolean()),
    hasEmail: t.Optional(t.Boolean()),
    hasWhatsApp: t.Optional(t.Boolean()),
  }) as unknown as ReturnType<typeof t.Object>;
}

function normalizeCampaignFilters<T extends { segment?: string; segments?: string[] }>(filters: T): T {
  const rawSegments = [
    ...(Array.isArray(filters.segments) ? filters.segments : []),
    ...(filters.segment ? [filters.segment] : []),
  ];

  const segments = Array.from(
    new Set(
      rawSegments
        .map((value) => value.trim())
        .filter(Boolean)
    )
  );

  return {
    ...filters,
    segment: segments[0],
    segments: segments.length ? segments : undefined,
  };
}

function parseStringList(value: string | undefined): string[] | undefined {
  if (!value) return undefined;

  const items = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return items.length ? Array.from(new Set(items)) : undefined;
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
