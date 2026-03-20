import type {
  WhatsAppInstanceState,
  WhatsAppOutboundMessage,
  WhatsAppSendResult,
} from '../../domain/entities/whatsapp-instance';
import type { IWhatsAppInstanceManager } from '../../domain/interfaces/whatsapp-instance-manager.interface';

export class ManageWhatsAppInstanceUseCase {
  constructor(private readonly manager: IWhatsAppInstanceManager) {}

  async getState(): Promise<WhatsAppInstanceState> {
    return this.manager.getState();
  }

  async connect(): Promise<WhatsAppInstanceState> {
    return this.manager.connect();
  }

  async disconnect(): Promise<WhatsAppInstanceState> {
    return this.manager.disconnect();
  }

  async deleteInstance(): Promise<WhatsAppInstanceState> {
    return this.manager.deleteInstance();
  }

  async sendMessage(message: WhatsAppOutboundMessage): Promise<WhatsAppSendResult> {
    return this.manager.sendMessage(message);
  }
}
