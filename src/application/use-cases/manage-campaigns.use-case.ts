import type {
  CampaignAudienceFilters,
  CampaignAudienceOptions,
  CampaignDraft,
  CampaignPreview,
  CreateCampaignDraftInput,
} from '../../domain/entities/campaign';
import type { ICampaignRepository } from '../../domain/interfaces/campaign-repository.interface';

export class ManageCampaignsUseCase {
  constructor(private readonly repository: ICampaignRepository) {}

  async getAudienceOptions(filters?: Pick<CampaignAudienceFilters, 'segment' | 'segments' | 'country' | 'state' | 'city'>): Promise<CampaignAudienceOptions> {
    return this.repository.getCampaignAudienceOptions(filters);
  }

  async preview(filters: CampaignAudienceFilters, templateBody: string): Promise<CampaignPreview> {
    return this.repository.previewCampaign(filters, templateBody);
  }

  async saveDraft(input: CreateCampaignDraftInput): Promise<CampaignDraft> {
    return this.repository.saveCampaignDraft(input);
  }

  async listDrafts(limit?: number): Promise<CampaignDraft[]> {
    return this.repository.listCampaignDrafts(limit);
  }

  async findDraftById(campaignId: string): Promise<CampaignDraft | null> {
    return this.repository.findCampaignDraftById(campaignId);
  }
}
