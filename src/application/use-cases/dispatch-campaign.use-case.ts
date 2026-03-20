import type {
  CampaignDispatchDetails,
  CampaignDispatchSummary,
  SendCampaignInput,
} from '../../domain/entities/campaign';
import { CampaignDispatchWorkerService } from '../services/campaign-dispatch-worker.service';

export class DispatchCampaignUseCase {
  constructor(private readonly worker: CampaignDispatchWorkerService) {}

  async execute(input: SendCampaignInput): Promise<CampaignDispatchDetails> {
    return this.worker.enqueue(input);
  }

  async findById(dispatchId: string): Promise<CampaignDispatchDetails | null> {
    return this.worker.findById(dispatchId);
  }

  async list(limit?: number): Promise<CampaignDispatchSummary[]> {
    return this.worker.list(limit);
  }

  async pause(dispatchId: string): Promise<CampaignDispatchDetails> {
    return this.worker.pause(dispatchId);
  }

  async resume(dispatchId: string): Promise<CampaignDispatchDetails> {
    return this.worker.resume(dispatchId);
  }

  async delete(dispatchId: string): Promise<void> {
    return this.worker.delete(dispatchId);
  }
}
