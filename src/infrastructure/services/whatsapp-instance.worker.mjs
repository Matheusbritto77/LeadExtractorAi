import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { Agent as HttpsAgent } from 'node:https';
import https from 'node:https';
import path from 'node:path';
import { Agent as FetchAgent } from 'undici';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';

const INSTANCE_ID = 'primary';
const RECONNECT_DELAY_MS = 3_000;
const DEFAULT_WA_VERSION = [2, 3000, 1027934701];

class WhatsAppWorkerRuntime {
  constructor() {
    this.instanceNameDefault = (process.env.WHATSAPP_INSTANCE_NAME || 'Axioma Primary').trim() || 'Axioma Primary';
    this.basePath = path.resolve(process.cwd(), 'storage', 'whatsapp');
    this.sessionPath = path.join(this.basePath, 'primary-session');
    this.preferencesPath = path.join(this.basePath, 'primary-instance.json');

    this.socket = null;
    this.status = 'disconnected';
    this.qrCodeDataUrl = undefined;
    this.hasPersistedSession = false;
    this.updatedAt = new Date().toISOString();
    this.lastError = undefined;
    this.connectedName = undefined;
    this.connectedPhone = undefined;
    this.lastDisconnectReason = undefined;
    this.desiredConnection = false;
    this.reconnectTimer = null;
    this.connectionToken = 0;
    this.preferences = {
      instanceName: this.instanceNameDefault,
      autoConnect: false,
      updatedAt: new Date().toISOString(),
    };
    this.operationQueue = Promise.resolve();
    this.insecureTls = /^(1|true)$/i.test(process.env.WHATSAPP_TLS_INSECURE || '');
    this.networkAgent = this.insecureTls ? new HttpsAgent({ rejectUnauthorized: false }) : undefined;
    this.fetchAgent = new FetchAgent({
      connect: this.insecureTls ? { rejectUnauthorized: false } : undefined,
    });
    this.cachedWaVersion = DEFAULT_WA_VERSION;
    this.cachedWaVersionAt = 0;
    this.logger = this.createLogger({ class: 'baileys' });
  }

  async bootstrap() {
    await mkdir(this.basePath, { recursive: true });
    this.preferences = await this.readPreferences();
    this.hasPersistedSession = await this.detectPersistedSession();
    this.connectedName = this.preferences.lastKnownUserName;
    this.connectedPhone = this.preferences.lastKnownPhone;
    this.emitState();

    if (!this.hasPersistedSession || !this.preferences.autoConnect) {
      return;
    }

    this.desiredConnection = true;
    await this.connect().catch((error) => {
      this.registerError(error, 'Falha ao restaurar a instância do WhatsApp.');
    });
  }

  async getState() {
    this.hasPersistedSession = await this.detectPersistedSession();
    return this.snapshot();
  }

  async connect() {
    return this.runExclusive(async () => {
      const hasActiveSocket = this.socket && this.status !== 'error' && this.status !== 'disconnected';
      if (this.status === 'connected' || this.status === 'qr_ready' || (this.status === 'connecting' && hasActiveSocket)) {
        return this.snapshot();
      }

      this.desiredConnection = true;
      this.clearReconnectTimer();
      await this.persistPreferences({ autoConnect: true });

      try {
        await this.startSocket();
      } catch (error) {
        this.registerError(error, 'Falha ao iniciar a conexão do WhatsApp.');
      }

      return this.snapshot();
    });
  }

  async disconnect() {
    return this.runExclusive(async () => {
      this.desiredConnection = false;
      this.clearReconnectTimer();
      await this.persistPreferences({ autoConnect: false });

      this.touch('disconnecting', { clearError: true });
      this.invalidateSocket();
      this.touch('disconnected', { clearQr: true, clearError: true });

      return this.snapshot();
    });
  }

  async deleteInstance() {
    return this.runExclusive(async () => {
      this.desiredConnection = false;
      this.clearReconnectTimer();
      this.touch('disconnecting', { clearError: true });
      await this.persistPreferences({ autoConnect: false });

      this.invalidateSocket(true);
      await rm(this.sessionPath, { recursive: true, force: true });
      await rm(this.preferencesPath, { force: true });

      this.preferences = {
        instanceName: this.instanceNameDefault,
        autoConnect: false,
        updatedAt: new Date().toISOString(),
      };
      this.hasPersistedSession = false;
      this.connectedName = undefined;
      this.connectedPhone = undefined;
      this.touch('disconnected', { clearQr: true, clearError: true });

      return this.snapshot();
    });
  }

  async handleRequest(message) {
    switch (message.type) {
      case 'get_state':
        return this.getState();
      case 'connect':
        return this.connect();
      case 'disconnect':
        return this.disconnect();
      case 'delete_instance':
        return this.deleteInstance();
      case 'send_message':
        return this.sendMessage(message.payload);
      default:
        throw new Error('Ação do worker do WhatsApp não suportada.');
    }
  }

  async runExclusive(operation) {
    const next = this.operationQueue.then(operation, operation);
    this.operationQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  async startSocket() {
    this.connectionToken += 1;
    const token = this.connectionToken;

    await mkdir(this.sessionPath, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(this.sessionPath);
    this.touch('connecting', { clearQr: true, clearError: true });
    const version = await this.resolveWaWebVersion();

    const socket = makeWASocket({
      auth: state,
      browser: Browsers.macOS('Chrome'),
      logger: this.logger,
      version,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      fetchAgent: this.fetchAgent,
      ...(this.networkAgent ? { agent: this.networkAgent } : {}),
    });

    this.socket = socket;

    socket.ev.on('creds.update', () => {
      void saveCreds()
        .then(async () => {
          this.hasPersistedSession = await this.detectPersistedSession();
          this.emitState();
        })
        .catch((error) => {
          this.registerError(error, 'Falha ao salvar as credenciais do WhatsApp.');
        });
    });

    socket.ev.on('connection.update', (update) => {
      void this.handleConnectionUpdate(token, socket, update);
    });

    socket.ws.on('error', (error) => {
      if (token !== this.connectionToken || socket !== this.socket) {
        return;
      }

      this.socket = null;
      this.qrCodeDataUrl = undefined;
      this.handleSocketFailure(error, 'Falha de conexão com o WhatsApp Web.');
    });
  }

  async sendMessage(payload) {
    return this.runExclusive(async () => {
      if (!payload || typeof payload !== 'object') {
        throw new Error('Payload de envio do WhatsApp inválido.');
      }

      if (!this.socket || this.status !== 'connected') {
        throw new Error('A instância do WhatsApp precisa estar conectada para enviar mensagens.');
      }

      const jid = typeof payload.jid === 'string' ? payload.jid.trim() : '';
      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      const imageUrl = typeof payload.imageUrl === 'string' ? payload.imageUrl.trim() : '';

      if (!jid) {
        throw new Error('Destino do WhatsApp inválido.');
      }

      if (!text && !imageUrl) {
        throw new Error('Defina um texto ou imagem para o disparo.');
      }

      const destinationNumber = jid.replace(/@.+$/, '');
      const [exists] = await this.socket.onWhatsApp(destinationNumber);
      if (!exists?.exists) {
        throw new Error('O número informado não está disponível no WhatsApp.');
      }

      const imagePayload = imageUrl ? this.buildImagePayload(imageUrl, text) : null;
      const content = imagePayload || { text };
      let response;
      try {
        response = await this.socket.sendMessage(jid, content);
      } catch (error) {
        throw new Error(this.normalizeSendError(error));
      }

      return {
        jid,
        messageId: response?.key?.id,
        sentAt: new Date().toISOString(),
      };
    });
  }

  async handleConnectionUpdate(token, socket, update) {
    if (token !== this.connectionToken || socket !== this.socket) {
      return;
    }

    if (update.qr) {
      this.touch('qr_ready', { clearError: true });
      const qrCodeDataUrl = await this.generateQrCode(update.qr, token);
      if (qrCodeDataUrl && token === this.connectionToken) {
        this.qrCodeDataUrl = qrCodeDataUrl;
        this.updatedAt = new Date().toISOString();
        this.emitState();
      }
    }

    if (update.connection === 'connecting' && this.status !== 'qr_ready') {
      this.touch('connecting', { clearError: true });
    }

    if (update.connection === 'open') {
      this.clearReconnectTimer();
      this.hasPersistedSession = await this.detectPersistedSession();
      this.connectedName = socket.user?.name || this.preferences.lastKnownUserName;
      this.connectedPhone = this.extractPhone(socket.user?.id) || this.preferences.lastKnownPhone;
      this.lastDisconnectReason = undefined;
      await this.persistPreferences({
        autoConnect: true,
        lastKnownPhone: this.connectedPhone,
        lastKnownUserName: this.connectedName,
      });
      this.touch('connected', { clearQr: true, clearError: true });
      return;
    }

    if (update.connection === 'close') {
      const statusCode = this.extractStatusCode(update.lastDisconnect?.error);
      const isLoggedOut = statusCode === DisconnectReason.loggedOut;
      const shouldReconnect = this.shouldReconnect(statusCode);
      const disconnectMessage = this.describeDisconnect(update.lastDisconnect?.error, statusCode);
      const disconnectDetails = this.serializeDisconnectError(update.lastDisconnect?.error);

      if (disconnectDetails) {
        console.error(JSON.stringify({
          level: 'warn',
          class: 'baileys',
          msg: `WhatsApp disconnect details: ${disconnectDetails}`,
        }));
      }

      this.socket = null;
      this.qrCodeDataUrl = undefined;
      this.lastDisconnectReason = disconnectMessage;

      if (isLoggedOut) {
        await rm(this.sessionPath, { recursive: true, force: true }).catch(() => undefined);
        this.hasPersistedSession = false;
        await this.persistPreferences({
          autoConnect: false,
          lastKnownPhone: undefined,
          lastKnownUserName: undefined,
        });
        this.connectedName = undefined;
        this.connectedPhone = undefined;
      }

      if (shouldReconnect) {
        this.lastError = disconnectMessage;
        this.touch('connecting', { clearQr: true });
        this.scheduleReconnect();
        return;
      }

      if (isLoggedOut || !this.desiredConnection) {
        this.touch('disconnected', { clearQr: true, clearError: true });
        return;
      }

      this.registerError(update.lastDisconnect?.error, disconnectMessage || 'A conexão do WhatsApp foi encerrada.');
    }
  }

  scheduleReconnect() {
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      void this.connect().catch((error) => {
        this.registerError(error, 'Falha ao reconectar a instância do WhatsApp.');
      });
    }, RECONNECT_DELAY_MS);
  }

  clearReconnectTimer() {
    if (!this.reconnectTimer) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  invalidateSocket(logout = false) {
    this.connectionToken += 1;

    if (!this.socket) {
      return;
    }

    const socket = this.socket;
    this.socket = null;

    if (logout) {
      void socket.logout('Manual logout').catch(() => undefined);
    }

    try {
      socket.end(new Error(logout ? 'Manual delete' : 'Manual disconnect'));
    } catch {
      // noop
    }

    try {
      socket.ws.close();
    } catch {
      // noop
    }
  }

  async detectPersistedSession() {
    try {
      const dir = await stat(this.sessionPath);
      if (!dir.isDirectory()) return false;
      const files = await readdir(this.sessionPath);
      return files.length > 0;
    } catch {
      return false;
    }
  }

  async readPreferences() {
    try {
      const raw = await readFile(this.preferencesPath, 'utf8');
      const parsed = JSON.parse(raw);

      return {
        instanceName: typeof parsed.instanceName === 'string' && parsed.instanceName.trim()
          ? parsed.instanceName.trim()
          : this.instanceNameDefault,
        autoConnect: Boolean(parsed.autoConnect),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        lastKnownPhone: typeof parsed.lastKnownPhone === 'string' ? parsed.lastKnownPhone : undefined,
        lastKnownUserName: typeof parsed.lastKnownUserName === 'string' ? parsed.lastKnownUserName : undefined,
      };
    } catch {
      return {
        instanceName: this.instanceNameDefault,
        autoConnect: false,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  async persistPreferences(input) {
    this.preferences = {
      ...this.preferences,
      ...input,
      instanceName: this.preferences.instanceName || this.instanceNameDefault,
      updatedAt: new Date().toISOString(),
    };

    await mkdir(this.basePath, { recursive: true });
    await writeFile(this.preferencesPath, JSON.stringify(this.preferences, null, 2), 'utf8');
  }

  async generateQrCode(qr, token) {
    try {
      return await QRCode.toDataURL(qr, {
        errorCorrectionLevel: 'M',
        margin: 1,
        scale: 8,
        color: {
          dark: '#FFFFFF',
          light: '#000000',
        },
      });
    } catch (error) {
      if (token === this.connectionToken) {
        this.registerError(error, 'Falha ao gerar o QR Code do WhatsApp.');
      }
      return undefined;
    }
  }

  extractPhone(value) {
    if (!value) return undefined;
    const match = value.match(/^(\d+)/);
    return match?.[1];
  }

  buildImagePayload(imageSource, caption) {
    if (imageSource.startsWith('data:')) {
      const match = imageSource.match(/^data:([^;,]+)?;base64,(.+)$/);
      if (!match?.[2]) {
        throw new Error('A imagem enviada para o WhatsApp está inválida.');
      }

      return {
        image: Buffer.from(match[2], 'base64'),
        mimetype: match[1] || 'image/jpeg',
        caption: caption || undefined,
      };
    }

    return {
      image: { url: imageSource },
      caption: caption || undefined,
    };
  }

  normalizeSendError(error) {
    const message = error instanceof Error && error.message
      ? error.message
      : 'Falha ao enviar mensagem pelo WhatsApp.';

    if (message.includes('Media upload failed on all hosts') || message.includes('fetch failed')) {
      return 'Falha ao subir a imagem para o WhatsApp. Verifique a conectividade/TLS do ambiente ou tente uma imagem menor.';
    }

    return message;
  }

  extractStatusCode(error) {
    if (!error || typeof error !== 'object') {
      return undefined;
    }

    const output = error.output;
    return typeof output?.statusCode === 'number' ? output.statusCode : undefined;
  }

  serializeDisconnectError(error) {
    if (!error || typeof error !== 'object') {
      return undefined;
    }

    try {
      return JSON.stringify({
        message: error instanceof Error ? error.message : undefined,
        name: typeof error.name === 'string' ? error.name : undefined,
        statusCode: this.extractStatusCode(error),
        data: error.data,
        output: error.output,
        cause: error.cause instanceof Error
          ? { message: error.cause.message, name: error.cause.name }
          : error.cause,
      });
    } catch {
      return undefined;
    }
  }

  shouldReconnect(statusCode) {
    if (!this.desiredConnection) {
      return false;
    }

    if (statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.multideviceMismatch) {
      return false;
    }

    return true;
  }

  describeDisconnect(error, statusCode) {
    const rawMessage = error instanceof Error && error.message
      ? error.message
      : 'A conexão do WhatsApp foi encerrada.';

    if (rawMessage.includes('unable to get local issuer certificate')) {
      return 'Falha TLS ao conectar no WhatsApp Web. Instale o certificado da rede no sistema ou use WHATSAPP_TLS_INSECURE=true apenas em ambiente local controlado.';
    }

    switch (statusCode) {
      case DisconnectReason.restartRequired:
        return 'O WhatsApp pediu reinicialização da sessão após o pareamento. Vou reconectar automaticamente.';
      case DisconnectReason.connectionClosed:
        return 'A conexão com o WhatsApp Web foi fechada. Tentando reconectar automaticamente.';
      case DisconnectReason.connectionLost:
      case DisconnectReason.timedOut:
        return 'A conexão com o WhatsApp Web caiu ou expirou. Tentando reconectar automaticamente.';
      case DisconnectReason.connectionReplaced:
        return 'Esta sessão do WhatsApp foi substituída por outra conexão.';
      case DisconnectReason.badSession:
        return 'A sessão salva do WhatsApp ficou inválida. Exclua a instância e conecte novamente.';
      case DisconnectReason.multideviceMismatch:
        return 'A conta não aceitou a sessão multi-dispositivo. Reconecte após revisar o pareamento no WhatsApp.';
      case DisconnectReason.loggedOut:
        return 'A sessão do WhatsApp foi encerrada. Conecte novamente para gerar um novo QR Code.';
      default:
        return rawMessage;
    }
  }

  handleSocketFailure(error, fallback) {
    const statusCode = this.extractStatusCode(error);
    const message = this.describeDisconnect(error, statusCode) || fallback;
    this.lastDisconnectReason = message;

    if (this.shouldReconnect(statusCode)) {
      this.lastError = message;
      this.touch('connecting', { clearQr: true });
      this.scheduleReconnect();
      return;
    }

    this.registerError(error, fallback);
  }

  registerError(error, fallback) {
    const rawMessage = error instanceof Error && error.message ? error.message : fallback;
    const details = this.serializeDisconnectError(error);
    const message = rawMessage.includes('unable to get local issuer certificate')
      ? 'Falha TLS ao conectar no WhatsApp Web. Instale o certificado da rede no sistema ou use WHATSAPP_TLS_INSECURE=true apenas em ambiente local controlado.'
      : details ? `${rawMessage} (${details})` : rawMessage;
    this.lastError = message;
    this.touch('error', { clearQr: true });
  }

  touch(status, options = {}) {
    this.status = status;
    this.updatedAt = new Date().toISOString();

    if (options.clearQr) {
      this.qrCodeDataUrl = undefined;
    }

    if (options.clearError) {
      this.lastError = undefined;
    }

    this.emitState();
  }

  snapshot() {
    const statusLabel = this.resolveStatusLabel();
    const details = this.resolveDetails();

    return {
      id: INSTANCE_ID,
      instanceName: this.preferences.instanceName || this.instanceNameDefault,
      status: this.status,
      statusLabel,
      details,
      connectedName: this.connectedName,
      connectedPhone: this.connectedPhone,
      qrCodeDataUrl: this.qrCodeDataUrl,
      hasPersistedSession: this.hasPersistedSession,
      canConnect: this.status === 'disconnected' || this.status === 'error',
      canDisconnect: this.status === 'connected' || this.status === 'connecting' || this.status === 'qr_ready',
      canDelete: this.hasPersistedSession || this.status !== 'disconnected' || Boolean(this.qrCodeDataUrl),
      updatedAt: this.updatedAt,
      lastError: this.lastError,
    };
  }

  resolveStatusLabel() {
    switch (this.status) {
      case 'connected':
        return 'Connected';
      case 'connecting':
        return 'Connecting';
      case 'qr_ready':
        return 'Waiting for QR';
      case 'disconnecting':
        return 'Disconnecting';
      case 'error':
        return 'Connection Error';
      default:
        return 'Disconnected';
    }
  }

  resolveDetails() {
    if (this.status === 'connected') {
      const connectedIdentity = this.connectedName || this.connectedPhone || 'instância ativa';
      return `Instância pronta para disparo. Conectado como ${connectedIdentity}.`;
    }

    if (this.status === 'qr_ready') {
      return 'Escaneie o QR Code no WhatsApp para concluir a conexão desta instância.';
    }

    if (this.status === 'connecting') {
      if (this.lastError) {
        return `${this.lastError} Preparando uma nova tentativa de conexão.`;
      }

      return 'Obtendo QR Code e preparando a instância única para conexão.';
    }

    if (this.status === 'disconnecting') {
      return 'Encerrando a sessão ativa do WhatsApp.';
    }

    if (this.status === 'error') {
      return this.lastError || 'Não foi possível estabelecer a conexão com o WhatsApp.';
    }

    if (this.hasPersistedSession) {
      return 'Sessão salva localmente. Você pode reconectar sem perder a instância.';
    }

    return 'Conecte para gerar o QR Code e habilitar o canal de WhatsApp.';
  }

  emitState() {
    if (typeof process.send === 'function') {
      process.send({
        type: 'state',
        data: this.snapshot(),
      });
    }
  }

  createLogger(context = {}) {
    return {
      level: 'info',
      child: (bindings) => this.createLogger({ ...context, ...bindings }),
      trace: (obj, msg) => this.handleLoggerEvent('trace', context, obj, msg),
      debug: (obj, msg) => this.handleLoggerEvent('debug', context, obj, msg),
      info: (obj, msg) => this.handleLoggerEvent('info', context, obj, msg),
      warn: (obj, msg) => this.handleLoggerEvent('warn', context, obj, msg),
      error: (obj, msg) => this.handleLoggerEvent('error', context, obj, msg),
    };
  }

  handleLoggerEvent(level, context, obj, msg) {
    const objectMessage = obj && typeof obj === 'object' && typeof obj.msg === 'string' ? obj.msg : '';
    const traceMessage = obj && typeof obj === 'object' && typeof obj.trace === 'string' ? obj.trace : '';
    const objectError = obj instanceof Error ? obj.message : '';
    const combinedMessage = [msg, objectMessage, objectError, traceMessage].filter(Boolean).join(' | ');

    if (combinedMessage.includes('unable to get local issuer certificate')) {
      this.socket = null;
      this.qrCodeDataUrl = undefined;
      this.registerError(new Error(combinedMessage), 'Falha TLS ao conectar no WhatsApp Web.');
      return;
    }

    if (level === 'warn' || level === 'error') {
      console.error(JSON.stringify({ level, ...context, msg: combinedMessage || 'Baileys warning' }));
    }
  }

  async resolveWaWebVersion() {
    const now = Date.now();
    if (now - this.cachedWaVersionAt < 6 * 60 * 60 * 1000) {
      return this.cachedWaVersion;
    }

    try {
      const swJs = await this.fetchText('https://web.whatsapp.com/sw.js');
      const match = swJs.match(/client_revision[^0-9]+(\d+)/);

      if (match?.[1]) {
        this.cachedWaVersion = [2, 3000, Number(match[1])];
        this.cachedWaVersionAt = now;
        return this.cachedWaVersion;
      }
    } catch (error) {
      console.error(JSON.stringify({
        level: 'warn',
        class: 'baileys',
        msg: `Falha ao obter a client revision atual do WhatsApp Web: ${error instanceof Error ? error.message : 'unknown error'}`,
      }));
    }

    this.cachedWaVersionAt = now;
    return this.cachedWaVersion;
  }

  fetchText(url) {
    return new Promise((resolve, reject) => {
      const request = https.get(url, {
        agent: this.networkAgent,
        headers: {
          'sec-fetch-site': 'none',
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4_1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      }, (response) => {
        if (!response.statusCode || response.statusCode >= 400) {
          reject(new Error(`HTTP ${response.statusCode || 'unknown'}`));
          response.resume();
          return;
        }

        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          resolve(body);
        });
      });

      request.setTimeout(10_000, () => {
        request.destroy(new Error('Timeout ao consultar o WhatsApp Web.'));
      });
      request.on('error', reject);
    });
  }
}

const runtime = new WhatsAppWorkerRuntime();

process.on('message', (message) => {
  if (!message || typeof message !== 'object' || !('id' in message) || !('type' in message)) {
    return;
  }

  void runtime.handleRequest(message)
    .then((data) => {
      process.send?.({
        id: message.id,
        ok: true,
        data,
      });
    })
    .catch((error) => {
      process.send?.({
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : 'Falha interna no worker do WhatsApp.',
      });
    });
});

process.on('SIGTERM', async () => {
  await runtime.disconnect().catch(() => undefined);
  process.exit(0);
});

void runtime.bootstrap();
