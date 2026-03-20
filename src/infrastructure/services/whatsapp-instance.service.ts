import { fileURLToPath } from 'node:url';
import { fork, type ChildProcess } from 'node:child_process';
import type {
  WhatsAppInstanceState,
  WhatsAppOutboundMessage,
  WhatsAppSendResult,
} from '../../domain/entities/whatsapp-instance';
import type { IWhatsAppInstanceManager } from '../../domain/interfaces/whatsapp-instance-manager.interface';

interface WorkerRequestMessage {
  id: string;
  type: 'get_state' | 'connect' | 'disconnect' | 'delete_instance' | 'send_message';
  payload?: WhatsAppOutboundMessage;
}

interface WorkerResponseMessage {
  id: string;
  ok: boolean;
  data?: WhatsAppInstanceState | WhatsAppSendResult;
  error?: string;
}

interface WorkerStateMessage {
  type: 'state';
  data: WhatsAppInstanceState;
}

type WorkerMessage = WorkerResponseMessage | WorkerStateMessage;

const REQUEST_TIMEOUT_MS = 15_000;
const SEND_REQUEST_TIMEOUT_MS = 45_000;

export class WhatsAppInstanceService implements IWhatsAppInstanceManager {
  private child: ChildProcess | null = null;
  private requestSequence = 0;
  private latestState: WhatsAppInstanceState = {
    id: 'primary',
    instanceName: (process.env.WHATSAPP_INSTANCE_NAME || 'Axioma Primary').trim() || 'Axioma Primary',
    status: 'disconnected',
    statusLabel: 'Disconnected',
    details: 'Conecte para gerar o QR Code e habilitar o canal de WhatsApp.',
    hasPersistedSession: false,
    canConnect: true,
    canDisconnect: false,
    canDelete: false,
    updatedAt: new Date().toISOString(),
  };
  private readonly pendingRequests = new Map<string, {
    resolve: (value: WhatsAppInstanceState | WhatsAppSendResult) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
  }>();

  async bootstrap(): Promise<void> {
    await this.getState().catch(() => this.latestState);
  }

  async getState(): Promise<WhatsAppInstanceState> {
    return this.sendRequest('get_state') as Promise<WhatsAppInstanceState>;
  }

  async connect(): Promise<WhatsAppInstanceState> {
    return this.sendRequest('connect') as Promise<WhatsAppInstanceState>;
  }

  async disconnect(): Promise<WhatsAppInstanceState> {
    return this.sendRequest('disconnect') as Promise<WhatsAppInstanceState>;
  }

  async deleteInstance(): Promise<WhatsAppInstanceState> {
    return this.sendRequest('delete_instance') as Promise<WhatsAppInstanceState>;
  }

  async sendMessage(message: WhatsAppOutboundMessage): Promise<WhatsAppSendResult> {
    return this.sendRequest('send_message', message) as Promise<WhatsAppSendResult>;
  }

  private async sendRequest(
    type: WorkerRequestMessage['type'],
    payload?: WhatsAppOutboundMessage
  ): Promise<WhatsAppInstanceState | WhatsAppSendResult> {
    const child = this.ensureWorker();
    const id = String(++this.requestSequence);

    return new Promise<WhatsAppInstanceState | WhatsAppSendResult>((resolve, reject) => {
      const timeoutMs = type === 'send_message' ? SEND_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error('Tempo limite ao falar com o worker do WhatsApp.'));
      }, timeoutMs);

      this.pendingRequests.set(id, { resolve, reject, timeout });

      child.send({ id, type, payload } satisfies WorkerRequestMessage, (error) => {
        if (!error) {
          return;
        }

        const pending = this.pendingRequests.get(id);
        if (!pending) {
          return;
        }

        clearTimeout(pending.timeout);
        this.pendingRequests.delete(id);
        reject(error);
      });
    });
  }

  private ensureWorker(): ChildProcess {
    if (this.child && this.child.connected) {
      return this.child;
    }

    const workerPath = fileURLToPath(new URL('./whatsapp-instance.worker.mjs', import.meta.url));
    const child = fork(workerPath, {
      cwd: process.cwd(),
      execPath: 'node',
      execArgv: ['--use-system-ca'],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    child.on('message', (message: WorkerMessage) => {
      this.handleWorkerMessage(message);
    });

    child.on('exit', (code, signal) => {
      this.child = null;
      const error = new Error(`Worker do WhatsApp finalizado (${signal || code || 'unknown'}).`);
      this.rejectPendingRequests(error);
    });

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const text = String(chunk).trim();
      if (text) {
        console.log('[whatsapp-worker]', text);
      }
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = String(chunk).trim();
      if (text) {
        console.error('[whatsapp-worker]', text);
      }
    });

    this.child = child;
    return child;
  }

  private handleWorkerMessage(message: WorkerMessage): void {
    if ('type' in message && message.type === 'state') {
      this.latestState = message.data;
      return;
    }

    if (!('id' in message)) {
      return;
    }

    const pending = this.pendingRequests.get(message.id);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timeout);
    this.pendingRequests.delete(message.id);

    if (message.ok && message.data) {
      if (this.isInstanceState(message.data)) {
        this.latestState = message.data;
      }

      pending.resolve(message.data);
      return;
    }

    pending.reject(new Error(message.error || 'Falha no worker do WhatsApp.'));
  }

  private rejectPendingRequests(error: Error): void {
    this.pendingRequests.forEach((pending) => {
      clearTimeout(pending.timeout);
      pending.reject(error);
    });
    this.pendingRequests.clear();
  }

  private isInstanceState(value: WhatsAppInstanceState | WhatsAppSendResult): value is WhatsAppInstanceState {
    return 'status' in value;
  }
}
