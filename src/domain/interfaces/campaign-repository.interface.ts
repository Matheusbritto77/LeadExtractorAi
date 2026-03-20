import type {
  CampaignAudienceFilters,
  CampaignAudienceSnapshot,
  CampaignAudienceOptions,
  CampaignDispatchDetails,
  CampaignDispatchLogItemInput,
  CampaignDispatchSummary,
  CampaignDispatchStatus,
  CampaignDraft,
  PendingCampaignDispatch,
  CampaignPreview,
  CreateCampaignDispatchLogInput,
  CreateCampaignDraftInput,
} from '../entities/campaign';

export interface ICampaignRepository {
  getCampaignAudienceOptions(filters?: Pick<CampaignAudienceFilters, 'segment' | 'segments' | 'country' | 'state' | 'city'>): Promise<CampaignAudienceOptions>;
  resolveCampaignAudience(filters: CampaignAudienceFilters, templateBody: string, options?: { limit?: number }): Promise<CampaignAudienceSnapshot>;
  previewCampaign(filters: CampaignAudienceFilters, templateBody: string): Promise<CampaignPreview>;
  saveCampaignDraft(input: CreateCampaignDraftInput): Promise<CampaignDraft>;
  listCampaignDrafts(limit?: number): Promise<CampaignDraft[]>;
  findCampaignDraftById(campaignId: string): Promise<CampaignDraft | null>;
  createCampaignDispatchLog(input: CreateCampaignDispatchLogInput): Promise<{ id: string; createdAt: Date }>;
  recordCampaignDispatchItem(input: CampaignDispatchLogItemInput): Promise<void>;
  updateCampaignDispatchLog(input: {
    dispatchId: string;
    status: CampaignDispatchStatus;
    processedCount: number;
    sentCount: number;
    failedCount: number;
    lastError?: string;
    startedAt?: Date;
    finishedAt?: Date;
  }): Promise<void>;
  findCampaignDispatchById(dispatchId: string): Promise<CampaignDispatchDetails | null>;
  listCampaignDispatches(limit?: number): Promise<CampaignDispatchSummary[]>;
  listPendingCampaignDispatches(): Promise<PendingCampaignDispatch[]>;
  deleteCampaignDispatch(dispatchId: string): Promise<void>;
  findDuplicateCampaignRecipients(campaignKey: string, leadIds: string[]): Promise<Set<string>>;
}
