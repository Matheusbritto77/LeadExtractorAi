import { Elysia } from 'elysia';
import { ManageWhatsAppInstanceUseCase } from '../../application/use-cases/manage-whatsapp-instance.use-case';

interface WhatsAppControllerDependencies {
  manageWhatsAppInstanceUseCase: ManageWhatsAppInstanceUseCase;
}

export function createWhatsAppController({ manageWhatsAppInstanceUseCase }: WhatsAppControllerDependencies) {
  return new Elysia({ prefix: '/api/whatsapp' })
    .get('/instance', async () => ({
      success: true,
      data: await manageWhatsAppInstanceUseCase.getState(),
    }))
    .post('/instance/connect', async ({ set }) => {
      const state = await manageWhatsAppInstanceUseCase.connect();
      set.status = 202;
      return {
        success: true,
        data: state,
      };
    })
    .post('/instance/disconnect', async () => ({
      success: true,
      data: await manageWhatsAppInstanceUseCase.disconnect(),
    }))
    .delete('/instance', async () => ({
      success: true,
      data: await manageWhatsAppInstanceUseCase.deleteInstance(),
    }));
}
