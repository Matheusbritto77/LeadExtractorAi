import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  CampaignDispatchDetails,
  SendCampaignInput,
} from '../../domain/entities/campaign';
import type { ICampaignRepository } from '../../domain/interfaces/campaign-repository.interface';
import type { IWhatsAppInstanceManager } from '../../domain/interfaces/whatsapp-instance-manager.interface';

const DEFAULT_DISPATCH_LIMIT = 50;
const MAX_DISPATCH_LIMIT = 100;
const DEFAULT_DELAY_MS = 1_500;
const MAX_DELAY_MS = 120_000;

interface QueuedCampaignDispatchJob {
  dispatchId: string;
  delayMs: number;
  imageUrl?: string;
  status: 'queued' | 'running' | 'paused' | 'cancelled' | 'completed' | 'partial' | 'failed';
  nextRecipientIndex: number;
  processedCount: number;
  sentCount: number;
  failedCount: number;
  startedAt?: Date;
  finishedAt?: Date;
  lastError?: string;
  recipients: Array<{
    leadId: string;
    displayName: string;
    destination: string;
    phoneE164: string;
    whatsappJid: string;
    renderedBody: string;
    imageUrl?: string;
  }>;
}

export class CampaignDispatchWorkerService {
  private readonly queue: string[] = [];
  private readonly jobs = new Map<string, QueuedCampaignDispatchJob>();
  private isProcessing = false;

  constructor(
    private readonly repository: ICampaignRepository,
    private readonly whatsappManager: IWhatsAppInstanceManager
  ) {}

  async enqueue(input: SendCampaignInput): Promise<CampaignDispatchDetails> {
    const state = await this.whatsappManager.getState();
    if (state.status !== 'connected') {
      throw new Error('Conecte a instância do WhatsApp antes de iniciar o disparo.');
    }

    const sendLimit = this.clampInteger(input.limit, DEFAULT_DISPATCH_LIMIT, 1, MAX_DISPATCH_LIMIT);
    const delayMs = this.clampInteger(input.delayMs, DEFAULT_DELAY_MS, 0, MAX_DELAY_MS);
    const campaignKey = this.buildCampaignKey(input);
    const audienceFetchLimit = Math.min(MAX_DISPATCH_LIMIT, Math.max(sendLimit, sendLimit * 3));
    const audience = await this.repository.resolveCampaignAudience(input.filters, input.template.body, { limit: audienceFetchLimit });
    const duplicateLeadIds = await this.repository.findDuplicateCampaignRecipients(
      campaignKey,
      audience.recipients.map((recipient) => recipient.leadId)
    );
    const recipients = audience.recipients
      .filter((recipient) => !duplicateLeadIds.has(recipient.leadId))
      .slice(0, sendLimit);
    const dispatch = await this.repository.createCampaignDispatchLog({
      name: input.name,
      channel: input.channel,
      campaignKey,
      filters: input.filters,
      template: input.template,
      delayMs,
      sendLimit,
      matchedLeadsCount: audience.matchedLeadsCount,
      sendableAudienceCount: audience.sendableAudienceCount,
      targetCount: recipients.length,
      duplicateSuppressedCount: duplicateLeadIds.size,
    });

    if (recipients.length === 0) {
      await this.repository.updateCampaignDispatchLog({
        dispatchId: dispatch.id,
        status: 'completed',
        processedCount: 0,
        sentCount: 0,
        failedCount: 0,
        startedAt: dispatch.createdAt,
        finishedAt: dispatch.createdAt,
      });

      return this.requireDispatch(dispatch.id);
    }

    this.jobs.set(dispatch.id, {
      dispatchId: dispatch.id,
      delayMs,
      imageUrl: input.template.imageUrl,
      status: 'queued',
      nextRecipientIndex: 0,
      processedCount: 0,
      sentCount: 0,
      failedCount: 0,
      recipients,
    });
    this.queue.push(dispatch.id);
    void this.processQueue();

    return this.requireDispatch(dispatch.id);
  }

  async findById(dispatchId: string): Promise<CampaignDispatchDetails | null> {
    return this.repository.findCampaignDispatchById(dispatchId);
  }

  async list(limit?: number) {
    return this.repository.listCampaignDispatches(limit);
  }

  async pause(dispatchId: string): Promise<CampaignDispatchDetails> {
    const job = this.jobs.get(dispatchId);
    if (!job) {
      const dispatch = await this.requireExistingDispatch(dispatchId);
      if (dispatch.status === 'paused') {
        return dispatch;
      }

      throw new Error('So e possivel pausar dispatches ativos desta sessao do servidor.');
    }

    if (job.status === 'cancelled') {
      throw new Error('Nao e possivel pausar um dispatch cancelado.');
    }

    if (job.status === 'paused') {
      return this.requireDispatch(dispatchId);
    }

    job.status = 'paused';
    await this.repository.updateCampaignDispatchLog({
      dispatchId,
      status: 'paused',
      processedCount: job.processedCount,
      sentCount: job.sentCount,
      failedCount: job.failedCount,
      lastError: job.lastError,
      startedAt: job.startedAt,
      finishedAt: undefined,
    });

    return this.requireDispatch(dispatchId);
  }

  async resume(dispatchId: string): Promise<CampaignDispatchDetails> {
    const job = this.jobs.get(dispatchId);
    if (!job) {
      const dispatch = await this.requireExistingDispatch(dispatchId);
      if (dispatch.status === 'paused') {
        throw new Error('Nao foi possivel retomar este dispatch. Ele nao esta mais carregado na memoria do worker.');
      }

      return dispatch;
    }

    if (job.status === 'cancelled') {
      throw new Error('Nao e possivel retomar um dispatch cancelado.');
    }

    if (job.status !== 'paused') {
      return this.requireDispatch(dispatchId);
    }

    job.status = 'queued';
    if (!this.queue.includes(dispatchId)) {
      this.queue.unshift(dispatchId);
    }

    await this.repository.updateCampaignDispatchLog({
      dispatchId,
      status: 'queued',
      processedCount: job.processedCount,
      sentCount: job.sentCount,
      failedCount: job.failedCount,
      lastError: job.lastError,
      startedAt: job.startedAt,
      finishedAt: undefined,
    });

    void this.processQueue();
    return this.requireDispatch(dispatchId);
  }

  async delete(dispatchId: string): Promise<void> {
    await this.requireExistingDispatch(dispatchId);
    const job = this.jobs.get(dispatchId);
    if (job) {
      if (job.status === 'running') {
        throw new Error('Pause o dispatch antes de excluir para evitar interromper um envio em andamento.');
      }

      job.status = 'cancelled';
      this.jobs.delete(dispatchId);
    }

    this.removeFromQueue(dispatchId);
    await this.repository.deleteCampaignDispatch(dispatchId);
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) {
      return;
    }

    this.isProcessing = true;
    try {
      while (this.queue.length > 0) {
        const dispatchId = this.queue.shift();
        if (!dispatchId) {
          continue;
        }

        const job = this.jobs.get(dispatchId);
        if (!job) {
          continue;
        }

        await this.processJob(job);
        if (job.status === 'cancelled') {
          this.jobs.delete(dispatchId);
          continue;
        }

        if (job.status === 'paused') {
          continue;
        }

        this.jobs.delete(dispatchId);
      }
    } finally {
      this.isProcessing = false;
      if (this.queue.length > 0) {
        void this.processQueue();
      }
    }
  }

  private async processJob(job: QueuedCampaignDispatchJob): Promise<void> {
    if (job.status === 'paused' || job.status === 'cancelled') {
      return;
    }

    const startedAt = job.startedAt || new Date();
    job.startedAt = startedAt;
    job.status = 'running';

    await this.repository.updateCampaignDispatchLog({
      dispatchId: job.dispatchId,
      status: 'running',
      processedCount: job.processedCount,
      sentCount: job.sentCount,
      failedCount: job.failedCount,
      startedAt,
    });

    while (job.nextRecipientIndex < job.recipients.length) {
      if (this.isJobCancelled(job)) {
        await this.repository.updateCampaignDispatchLog({
          dispatchId: job.dispatchId,
          status: 'cancelled',
          processedCount: job.processedCount,
          sentCount: job.sentCount,
          failedCount: job.failedCount,
          lastError: job.lastError,
          startedAt,
          finishedAt: new Date(),
        });
        return;
      }

      if (this.isJobPaused(job)) {
        await this.repository.updateCampaignDispatchLog({
          dispatchId: job.dispatchId,
          status: 'paused',
          processedCount: job.processedCount,
          sentCount: job.sentCount,
          failedCount: job.failedCount,
          lastError: job.lastError,
          startedAt,
          finishedAt: undefined,
        });
        return;
      }

      const recipient = job.recipients[job.nextRecipientIndex];
      if (!recipient) {
        break;
      }
      try {
        const result = await this.whatsappManager.sendMessage({
          jid: recipient.whatsappJid,
          text: recipient.renderedBody,
          imageUrl: job.imageUrl,
        });

        await this.repository.recordCampaignDispatchItem({
          dispatchId: job.dispatchId,
          leadId: recipient.leadId,
          destination: recipient.destination,
          phoneE164: recipient.phoneE164,
          whatsappJid: recipient.whatsappJid,
          renderedBody: recipient.renderedBody,
          imageUrl: job.imageUrl,
          status: 'sent',
          messageId: result.messageId,
          sentAt: new Date(result.sentAt),
        });
        job.sentCount += 1;
      } catch (error) {
        job.lastError = this.toErrorMessage(error);
        await this.repository.recordCampaignDispatchItem({
          dispatchId: job.dispatchId,
          leadId: recipient.leadId,
          destination: recipient.destination,
          phoneE164: recipient.phoneE164,
          whatsappJid: recipient.whatsappJid,
          renderedBody: recipient.renderedBody,
          imageUrl: job.imageUrl,
          status: 'failed',
          error: job.lastError,
        });
        job.failedCount += 1;
      }

      job.processedCount += 1;
      job.nextRecipientIndex += 1;
      await this.repository.updateCampaignDispatchLog({
        dispatchId: job.dispatchId,
        status: 'running',
        processedCount: job.processedCount,
        sentCount: job.sentCount,
        failedCount: job.failedCount,
        lastError: job.lastError,
        startedAt,
      });

      if (job.delayMs > 0 && job.nextRecipientIndex < job.recipients.length) {
        await delay(job.delayMs);
      }
    }

    const finishedAt = new Date();
    job.finishedAt = finishedAt;
    job.status = 'completed';
    const status = job.sentCount === 0
      ? 'failed'
      : job.failedCount === 0
        ? 'completed'
        : 'partial';

    await this.repository.updateCampaignDispatchLog({
      dispatchId: job.dispatchId,
      status,
      processedCount: job.processedCount,
      sentCount: job.sentCount,
      failedCount: job.failedCount,
      lastError: job.lastError,
      startedAt,
      finishedAt,
    });
  }

  private requireDispatch(dispatchId: string): Promise<CampaignDispatchDetails> {
    return this.repository.findCampaignDispatchById(dispatchId).then((dispatch) => {
      if (!dispatch) {
        throw new Error('Dispatch não encontrado após o enfileiramento.');
      }

      return dispatch;
    });
  }

  private requireExistingDispatch(dispatchId: string): Promise<CampaignDispatchDetails> {
    return this.repository.findCampaignDispatchById(dispatchId).then((dispatch) => {
      if (!dispatch) {
        throw new Error('Dispatch nao encontrado.');
      }

      return dispatch;
    });
  }

  private removeFromQueue(dispatchId: string): void {
    let index = this.queue.indexOf(dispatchId);
    while (index >= 0) {
      this.queue.splice(index, 1);
      index = this.queue.indexOf(dispatchId);
    }
  }

  private isJobPaused(job: QueuedCampaignDispatchJob): boolean {
    return job.status === 'paused';
  }

  private isJobCancelled(job: QueuedCampaignDispatchJob): boolean {
    return job.status === 'cancelled';
  }

  private buildCampaignKey(input: SendCampaignInput): string {
    const normalizedImageValue = input.template.imageUrl?.trim() || '';
    const payload = JSON.stringify({
      channel: input.channel,
      filters: this.sortObject(input.filters || {}),
      template: {
        body: input.template.body.trim(),
        imageHash: normalizedImageValue ? createHash('sha1').update(normalizedImageValue).digest('hex') : '',
      },
    });

    return createHash('sha1').update(payload).digest('hex');
  }

  private sortObject<T extends object>(value: T): T {
    return Object.keys(value)
      .sort()
      .reduce((accumulator, key) => {
        const entry = value[key as keyof T];
        if (entry === undefined) {
          return accumulator;
        }

        accumulator[key as keyof T] = entry as T[keyof T];
        return accumulator;
      }, {} as T);
  }

  private clampInteger(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
    if (!Number.isFinite(value)) {
      return fallback;
    }

    return Math.min(maximum, Math.max(minimum, Math.trunc(value as number)));
  }

  private toErrorMessage(error: unknown): string {
    return error instanceof Error && error.message
      ? error.message
      : 'Falha ao enviar mensagem pelo WhatsApp.';
  }
}
