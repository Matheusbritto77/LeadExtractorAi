import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { createContainer } from './container';
import { createCampaignController } from './presentation/controllers/campaign.controller';
import { createLeadController } from './presentation/controllers/lead.controller';
import { createWhatsAppController } from './presentation/controllers/whatsapp.controller';
import { renderHomePage } from './presentation/pages/home.page';

const {
  searchLeadsUseCase,
  searchRunnerService,
  listLeadsUseCase,
  manageCampaignsUseCase,
  dispatchCampaignUseCase,
  manageWhatsAppInstanceUseCase,
} = createContainer();

const app = new Elysia()
  .use(cors())
  .use(createLeadController({ searchLeadsUseCase, searchRunnerService, listLeadsUseCase }))
  .use(createCampaignController({ manageCampaignsUseCase, dispatchCampaignUseCase }))
  .use(createWhatsAppController({ manageWhatsAppInstanceUseCase }))
  .get('/', () => new Response(renderHomePage(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
    },
  }))
  .ws('/ws', {
    open() {
      console.log('[WS] Cliente conectado.');
    },
    close(ws) {
      const state = (ws as typeof ws & { data?: { unsubscribeSearchRun?: () => void } }).data;
      state?.unsubscribeSearchRun?.();
    },
    async message(ws, message: unknown) {
      const payload = typeof message === 'string'
        ? safeJsonParse(message)
        : message;

      if (!isStartPayload(payload)) {
        ws.send(JSON.stringify({ type: 'status', payload: 'Payload invalido recebido.' }));
        return;
      }

      if (payload.action === 'subscribe_search_run') {
        const searchRunId = typeof payload.searchRunId === 'string' ? payload.searchRunId.trim() : '';
        if (!searchRunId) {
          ws.send(JSON.stringify({ type: 'error', payload: 'Informe um searchRunId valido.' }));
          return;
        }

        const currentState = (ws as typeof ws & { data?: { unsubscribeSearchRun?: () => void } }).data;
        currentState?.unsubscribeSearchRun?.();

        const unsubscribeSearchRun = searchRunnerService.subscribe(searchRunId, (event) => {
          ws.send(JSON.stringify(event));
        });

        (ws as typeof ws & { data?: { unsubscribeSearchRun?: () => void } }).data = {
          ...(currentState || {}),
          unsubscribeSearchRun,
        };

        ws.send(JSON.stringify({ type: 'subscribed', searchRunId }));
        return;
      }

      if (payload.action !== 'start') {
        ws.send(JSON.stringify({ type: 'status', payload: 'Acao nao suportada.' }));
        return;
      }

      const query = typeof payload.query === 'string' ? payload.query.trim() : '';
      const location = typeof payload.location === 'string' ? payload.location.trim() : '';

      if (!query) {
        ws.send(JSON.stringify({ type: 'status', payload: 'Informe um segmento valido.' }));
        return;
      }

      try {
        await searchLeadsUseCase.execute(
          query,
          { location, ultra: true },
          (lead) => ws.send(JSON.stringify({ type: 'lead', payload: lead })),
          (status) => ws.send(JSON.stringify({ type: 'status', payload: status }))
        );
        ws.send(JSON.stringify({ type: 'done' }));
      } catch (error) {
        console.error('[WS] Falha na busca:', error);
        ws.send(JSON.stringify({ type: 'status', payload: 'Falha ao executar a busca.' }));
      }
    },
  })
  .listen({ hostname: '0.0.0.0', port: 3000 });

console.log('\x1b[36mExtrator de Leads\x1b[0m em http://localhost:3000');

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isStartPayload(value: unknown): value is { action: string; query?: unknown; location?: unknown; searchRunId?: unknown } {
  return value !== null && typeof value === 'object' && 'action' in value;
}
