import { ManageWhatsAppInstanceUseCase } from './application/use-cases/manage-whatsapp-instance.use-case';
import { DispatchCampaignUseCase } from './application/use-cases/dispatch-campaign.use-case';
import { CampaignDispatchWorkerService } from './application/services/campaign-dispatch-worker.service';
import { ManageCampaignsUseCase } from './application/use-cases/manage-campaigns.use-case';
import { SearchRunnerService } from './application/services/search-runner.service';
import { ListLeadsUseCase } from './application/use-cases/list-leads.use-case';
import { SearchLeadsUseCase } from './application/use-cases/search-leads.use-case';
import { GeminiSearchCrawler } from './infrastructure/crawlers/gemini-search.crawler';
import { SQLiteLeadRepository } from './infrastructure/repositories/sqlite-lead.repository';
import { WhatsAppInstanceService } from './infrastructure/services/whatsapp-instance.service';

export function createContainer() {
  const repository = new SQLiteLeadRepository();
  const crawler = new GeminiSearchCrawler(process.env.GEMINI_API_KEY || '');
  const searchLeadsUseCase = new SearchLeadsUseCase(crawler, repository);
  const searchRunnerService = new SearchRunnerService(searchLeadsUseCase);
  const listLeadsUseCase = new ListLeadsUseCase(repository);
  const manageCampaignsUseCase = new ManageCampaignsUseCase(repository);
  const whatsappInstanceService = new WhatsAppInstanceService();
  const manageWhatsAppInstanceUseCase = new ManageWhatsAppInstanceUseCase(whatsappInstanceService);
  const campaignDispatchWorkerService = new CampaignDispatchWorkerService(repository, whatsappInstanceService);
  const dispatchCampaignUseCase = new DispatchCampaignUseCase(campaignDispatchWorkerService);

  void whatsappInstanceService.bootstrap();

  return {
    repository,
    crawler,
    searchLeadsUseCase,
    searchRunnerService,
    listLeadsUseCase,
    manageCampaignsUseCase,
    dispatchCampaignUseCase,
    campaignDispatchWorkerService,
    whatsappInstanceService,
    manageWhatsAppInstanceUseCase,
  };
}
