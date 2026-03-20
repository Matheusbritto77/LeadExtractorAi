import type {
  WhatsAppInstanceState,
  WhatsAppOutboundMessage,
  WhatsAppSendResult,
} from '../entities/whatsapp-instance';

export interface IWhatsAppInstanceManager {
  bootstrap(): Promise<void>;
  getState(): Promise<WhatsAppInstanceState>;
  connect(): Promise<WhatsAppInstanceState>;
  disconnect(): Promise<WhatsAppInstanceState>;
  deleteInstance(): Promise<WhatsAppInstanceState>;
  sendMessage(message: WhatsAppOutboundMessage): Promise<WhatsAppSendResult>;
}
