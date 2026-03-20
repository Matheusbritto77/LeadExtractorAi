import type { Lead } from './lead';

export type CampaignChannel = 'whatsapp';
export type CampaignStatus = 'draft';
export type CampaignDispatchStatus = 'queued' | 'running' | 'paused' | 'completed' | 'partial' | 'failed' | 'cancelled';

export interface CampaignAudienceFilters {
  segment?: string;
  segments?: string[];
  country?: string;
  state?: string;
  city?: string;
  neighborhood?: string;
  hasWebsite?: boolean;
  hasEmail?: boolean;
  hasWhatsApp?: boolean;
}

export interface CampaignTemplateVariable {
  key: string;
  label: string;
  example: string;
}

export interface CampaignTemplate {
  body: string;
  imageUrl?: string;
  variables: CampaignTemplateVariable[];
}

export interface CampaignDispatchSettings {
  delayMs?: number;
}

export interface CampaignAudienceOptions {
  segments: string[];
  countries: string[];
  states: string[];
  cities: string[];
  neighborhoods: string[];
  channels: CampaignChannel[];
  templateVariables: CampaignTemplateVariable[];
  filterCatalog: Array<{
    key: keyof CampaignAudienceFilters;
    label: string;
    description: string;
  }>;
}

export interface CampaignPreviewMessage {
  leadId: string;
  displayName: string;
  destination: string;
  phoneE164?: string;
  whatsappJid?: string;
  isSendable: boolean;
  renderedBody: string;
}

export interface CampaignPreview {
  matchedLeadsCount: number;
  audienceCount: number;
  blockedAudienceCount: number;
  sampleLeads: Lead[];
  sampleMessages: CampaignPreviewMessage[];
  availableVariables: CampaignTemplateVariable[];
}

export interface CampaignRecipient {
  leadId: string;
  displayName: string;
  destination: string;
  phoneE164: string;
  whatsappJid: string;
  renderedBody: string;
  imageUrl?: string;
}

export interface CampaignAudienceSnapshot {
  matchedLeadsCount: number;
  sendableAudienceCount: number;
  blockedAudienceCount: number;
  recipients: CampaignRecipient[];
}

export interface CreateCampaignDispatchLogInput {
  name?: string;
  channel: CampaignChannel;
  campaignKey: string;
  filters: CampaignAudienceFilters;
  template: {
    body: string;
    imageUrl?: string;
  };
  delayMs: number;
  sendLimit: number;
  matchedLeadsCount: number;
  sendableAudienceCount: number;
  targetCount: number;
  duplicateSuppressedCount: number;
}

export interface CampaignDispatchLogItemInput {
  dispatchId: string;
  leadId: string;
  destination: string;
  phoneE164: string;
  whatsappJid: string;
  renderedBody: string;
  imageUrl?: string;
  status: 'sent' | 'failed';
  messageId?: string;
  error?: string;
  sentAt?: Date;
}

export interface CampaignDraft {
  id: string;
  name: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  filters: CampaignAudienceFilters;
  template: CampaignTemplate;
  dispatchSettings: CampaignDispatchSettings;
  audienceCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateCampaignDraftInput {
  name: string;
  channel: CampaignChannel;
  filters: CampaignAudienceFilters;
  template: {
    body: string;
    imageUrl?: string;
  };
  dispatchSettings?: CampaignDispatchSettings;
}

export interface SendCampaignInput {
  name?: string;
  channel: CampaignChannel;
  filters: CampaignAudienceFilters;
  template: {
    body: string;
    imageUrl?: string;
  };
  limit?: number;
  delayMs?: number;
}

export interface CampaignDispatchItem {
  leadId: string;
  displayName: string;
  destination: string;
  phoneE164: string;
  whatsappJid: string;
  renderedBody: string;
  imageUrl?: string;
  status: 'sent' | 'failed';
  messageId?: string;
  error?: string;
}

export interface CampaignDispatchSummary {
  dispatchId: string;
  name?: string;
  channel: CampaignChannel;
  campaignKey: string;
  matchedLeadsCount: number;
  sendableAudienceCount: number;
  duplicateSuppressedCount: number;
  audienceCount: number;
  processedCount: number;
  sentCount: number;
  failedCount: number;
  status: CampaignDispatchStatus;
  delayMs: number;
  sendLimit: number;
  createdAt: Date;
  startedAt?: Date;
  finishedAt?: Date;
  lastError?: string;
}

export interface CampaignDispatchDetails extends CampaignDispatchSummary {
  filters: CampaignAudienceFilters;
  template: {
    body: string;
    imageUrl?: string;
  };
  items: CampaignDispatchItem[];
}

export interface PendingCampaignDispatch {
  dispatchId: string;
  name?: string;
  channel: CampaignChannel;
  campaignKey: string;
  filters: CampaignAudienceFilters;
  template: {
    body: string;
    imageUrl?: string;
  };
  delayMs: number;
  sendLimit: number;
  createdAt: Date;
}
