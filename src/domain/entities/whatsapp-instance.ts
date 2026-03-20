export type WhatsAppInstanceId = 'primary';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected'
  | 'disconnecting'
  | 'error';

export interface WhatsAppInstanceState {
  id: WhatsAppInstanceId;
  instanceName: string;
  status: WhatsAppConnectionStatus;
  statusLabel: string;
  details: string;
  connectedName?: string;
  connectedPhone?: string;
  qrCodeDataUrl?: string;
  hasPersistedSession: boolean;
  canConnect: boolean;
  canDisconnect: boolean;
  canDelete: boolean;
  updatedAt: string;
  lastError?: string;
}

export interface WhatsAppOutboundMessage {
  jid: string;
  text: string;
  imageUrl?: string;
}

export interface WhatsAppSendResult {
  jid: string;
  messageId?: string;
  sentAt: string;
}
