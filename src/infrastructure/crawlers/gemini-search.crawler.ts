import { GoogleGenerativeAI } from '@google/generative-ai';
import { createHash } from 'node:crypto';
import type { Lead, LeadAddress, LeadSeed, LeadSocialProfile, LeadSource } from '../../domain/entities/lead';
import type { EnrichmentFocus, EnrichmentOptions, ICrawler, SearchOptions } from '../../domain/interfaces/crawler.interface';

export class GeminiSearchCrawler implements ICrawler {
  public readonly name = 'gemini_search';
  private readonly genAI: GoogleGenerativeAI | null;
  private static readonly maxGenerateAttempts = 3;
  private static readonly maxInitialPhoneRefocusLeads = 2;
  private static readonly responseCacheLimit = 200;
  private readonly responseCache = new Map<string, any>();

  constructor(apiKey: string) {
    this.genAI = apiKey ? new GoogleGenerativeAI(apiKey) : null;
  }

  async search(query: string, options: SearchOptions = {}): Promise<LeadSeed[]> {
    if (!this.genAI) {
      console.warn('[GeminiSearchCrawler] GEMINI_API_KEY ausente. Busca ignorada.');
      return [];
    }

    const { limit = 10, offset = 0, location, excludeCompanyHints = [] } = options;
    const fullQuery = location ? `${query} em ${location}` : query;
    const excludeHintsBlock = this.buildExcludeHintsBlock(excludeCompanyHints);
    const prompt = `
      Voce e o Robô Prospectador Axioma.
      Use Google Search para encontrar o lote ${Math.floor(offset / limit) + 1} com ate ${Math.max(limit, 20)} leads relacionados a "${fullQuery}".
      Priorize negocios reais no Brasil e retorne apenas JSON valido no formato:
      Objetivo principal ja na primeira etapa: encontrar telefone comercial e WhatsApp confirmados para contato.
      Aproveite bem a janela de contexto e retorne o maior volume util de empresas distintas neste lote, sem repetir blocos desnecessarios.
      Antes de desistir de um numero, tente Google Business Profile/Maps, pagina de contato, rodape do site, links tel:, wa.me, api.whatsapp.com, Instagram, Facebook, LinkedIn, schema.org e diretorios empresariais.
      Capture o maximo de telefones e todos os enderecos que encontrar. Para cada endereco, tente informar pais, estado, cidade, bairro, rua, numero e CEP.
      Nao repita empresas retornadas em lotes anteriores desta mesma busca.
      Se encontrar a mesma empresa novamente, so a repita se ela trouxer novos dados concretos, principalmente telefone, email, site ou endereco mais completo.
      ${excludeHintsBlock}
      {
        "leads": [
          {
            "externalId": "id opcional da fonte",
            "displayName": "nome da empresa",
            "legalName": "razao social se existir",
            "tradeName": "nome fantasia se existir",
            "description": "resumo curto",
            "segment": "segmento principal",
            "subsegment": "subsegmento",
            "keywords": ["palavra chave"],
            "locationLabel": "${location || ''}",
            "phones": ["telefone"],
            "emails": ["email"],
            "websites": ["https://site.com"],
            "addresses": [
              {
                "formattedAddress": "endereco completo",
                "country": "pais",
                "street": "rua",
                "number": "123",
                "neighborhood": "bairro",
                "city": "cidade",
                "state": "UF",
                "zipCode": "CEP"
              }
            ],
            "socialProfiles": [
              {
                "platform": "instagram",
                "url": "https://instagram.com/exemplo",
                "handle": "@exemplo"
              }
            ],
            "services": ["servico"],
            "serviceArea": "area atendida",
            "openingHours": ["seg-sex 09h-18h"],
            "rating": 4.5,
            "reviewCount": 120,
            "cnpj": "00000000000000",
            "sourceUrl": "https://fonte.com",
            "sourceType": "search",
            "confidence": 0.0,
            "sources": [
              {
                "sourceType": "search",
                "sourceName": "google_search",
                "sourceUrl": "https://fonte.com",
                "evidence": "texto curto com evidencia",
                "confidence": 0.0
              }
            ]
          }
        ]
      }
    `;

    const data = await this.generate(prompt, 'search');
    const rawLeads = Array.isArray(data?.leads) ? data.leads : [];

    const searchSeeds = rawLeads.map((item: Record<string, any>) => this.mapToLeadSeed(item, {
      location,
      query,
      sourceType: 'search',
    }));

    return this.refocusSearchSeedsForPhones(searchSeeds);
  }

  async enrich(lead: Lead, options: EnrichmentOptions = {}): Promise<LeadSeed> {
    if (!this.genAI) {
      return this.mapLeadToSeed(lead);
    }

    const focus = options.focus ?? 'general';
    const prompt = this.buildEnrichmentPrompt(lead, focus);
    const cacheKey = this.buildEnrichmentCacheKey(lead, focus);

    let data: any;

    if (cacheKey && this.responseCache.has(cacheKey)) {
      data = this.responseCache.get(cacheKey);
    } else {
      try {
        data = await this.generate(prompt, 'enrichment');
        if (cacheKey) {
          this.writeCache(cacheKey, data);
        }
      } catch (error) {
        console.warn('[GeminiSearchCrawler] Enriquecimento indisponivel, mantendo lead bruto.', error);
        return this.mapLeadToSeed(lead);
      }
    }

    const rawLead = data?.lead ?? {};
    const enrichedSeed = this.mapToLeadSeed(rawLead, {
      location: lead.locationLabel,
      query: lead.displayName,
      sourceType: 'enrichment',
    });

    return {
      ...this.mapLeadToSeed(lead),
      ...enrichedSeed,
      displayName: enrichedSeed.displayName || lead.displayName,
      phones: this.mergeStringLists(lead.phones.map((item) => item.phoneOriginal), enrichedSeed.phones),
      emails: this.mergeStringLists(lead.emails.map((item) => item.email), enrichedSeed.emails),
      websites: this.mergeStringLists(lead.websites.map((item) => item.websiteUrl), enrichedSeed.websites),
      addresses: [...lead.addresses, ...enrichedSeed.addresses] as Array<Partial<LeadAddress>>,
      socialProfiles: [...lead.socialProfiles, ...enrichedSeed.socialProfiles] as Array<Partial<LeadSocialProfile>>,
      services: this.mergeStringLists(lead.services, enrichedSeed.services),
      openingHours: this.mergeStringLists(lead.openingHours, enrichedSeed.openingHours),
      sources: [
        ...lead.sources,
        ...enrichedSeed.sources,
      ] as Array<Partial<LeadSource>>,
      rawPayload: {
        searchLead: lead.rawPayload,
        enrichmentLead: rawLead,
      },
    };
  }

  private async generate(prompt: string, stage: 'search' | 'enrichment'): Promise<any> {
    const model = this.genAI?.getGenerativeModel({
      model: 'gemini-2.0-flash',
      tools: [{ googleSearch: {} }] as never,
    });

    if (!model) return null;
    const cacheKey = this.buildPromptCacheKey(stage, prompt);
    if (this.responseCache.has(cacheKey)) {
      return this.responseCache.get(cacheKey);
    }

    for (let attempt = 1; attempt <= GeminiSearchCrawler.maxGenerateAttempts; attempt += 1) {
      try {
        const result = await model.generateContent(prompt);
        const parsed = this.parseDeepJSON(result.response.text());
        this.writeCache(cacheKey, parsed);
        return parsed;
      } catch (error) {
        const errorDetails = this.describeGenerateError(error);
        const isRetriable = this.isRetriableGenerateError(errorDetails.status);
        const hasMoreAttempts = attempt < GeminiSearchCrawler.maxGenerateAttempts;

        if (isRetriable && hasMoreAttempts) {
          const waitMs = 800 * attempt;
          console.warn(
            `[GeminiSearchCrawler] Falha transitória no Gemini (${stage}) [tentativa ${attempt}/${GeminiSearchCrawler.maxGenerateAttempts}] ${errorDetails.summary}. Nova tentativa em ${waitMs}ms.`
          );
          await this.sleep(waitMs);
          continue;
        }

        console.error(`[GeminiSearchCrawler] Erro ao gerar conteudo (${stage}):`, error);
        throw new Error(
          `Falha do Gemini na etapa de ${stage}: ${errorDetails.summary}`,
          { cause: error }
        );
      }
    }

    return null;
  }

  private parseDeepJSON(text: string): any {
    const candidates: string[] = [];
    const fencedBlock = text.match(/```json([\s\S]*?)```/i);
    if (fencedBlock?.[1]) {
      candidates.push(fencedBlock[1]);
    }

    const wideObject = text.match(/\{[\s\S]*\}/);
    if (wideObject?.[0]) {
      candidates.push(wideObject[0]);
    }

    const objectMatches = text.match(/\{[\s\S]*?\}/g) || [];
    candidates.push(...objectMatches);

    for (const candidate of candidates) {
      const content = candidate
        .replace(/^```json/i, '')
        .replace(/^```/i, '')
        .replace(/```$/i, '')
        .replace(/,\s*([}\]])/g, '$1')
        .trim();

      try {
        return JSON.parse(content);
      } catch {
        continue;
      }
    }

    console.error('[GeminiSearchCrawler] Nenhum JSON valido encontrado na resposta.');
    return null;
  }

  private describeGenerateError(error: unknown): { status?: number; statusText?: string; summary: string } {
    if (!(error instanceof Error)) {
      return { summary: 'Erro desconhecido ao chamar o Gemini.' };
    }

    const errorWithStatus = error as Error & { status?: number; statusText?: string };
    const status = typeof errorWithStatus.status === 'number' ? errorWithStatus.status : undefined;
    const statusText = typeof errorWithStatus.statusText === 'string' ? errorWithStatus.statusText : undefined;
    const summary = status
      ? `[${status}${statusText ? ` ${statusText}` : ''}] ${error.message}`
      : error.message;

    return {
      status,
      statusText,
      summary,
    };
  }

  private isRetriableGenerateError(status?: number): boolean {
    return status === 429 || status === 500 || status === 503;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private buildPromptCacheKey(stage: 'search' | 'enrichment', prompt: string): string {
    return `${stage}:${createHash('sha1').update(prompt).digest('hex')}`;
  }

  private buildEnrichmentCacheKey(lead: Lead, focus: EnrichmentFocus): string {
    const identity = [
      focus,
      lead.normalizedName,
      lead.addresses[0]?.country || '',
      lead.addresses[0]?.state || '',
      lead.addresses[0]?.city || '',
      lead.addresses[0]?.street || '',
      lead.addresses[0]?.number || '',
      lead.websites[0]?.domain || lead.websites[0]?.websiteUrl || '',
    ].join('::');

    if (!lead.normalizedName) {
      return '';
    }

    return `enrich:${createHash('sha1').update(identity).digest('hex')}`;
  }

  private writeCache(key: string, value: any): void {
    if (!key) return;
    if (this.responseCache.has(key)) {
      this.responseCache.delete(key);
    }
    this.responseCache.set(key, value);

    if (this.responseCache.size > GeminiSearchCrawler.responseCacheLimit) {
      const oldestKey = this.responseCache.keys().next().value;
      if (oldestKey) {
        this.responseCache.delete(oldestKey);
      }
    }
  }

  private buildExcludeHintsBlock(excludeCompanyHints: string[]): string {
    if (excludeCompanyHints.length === 0) {
      return 'Nenhuma empresa ja encontrada neste search run.';
    }

    const hints = excludeCompanyHints
      .slice(-20)
      .map((hint) => `- ${hint}`)
      .join('\n');

    return `Empresas para NAO repetir neste lote:\n${hints}`;
  }

  private async refocusSearchSeedsForPhones(seeds: LeadSeed[]): Promise<LeadSeed[]> {
    const refocusedSeeds = [...seeds];
    const candidates = refocusedSeeds
      .map((seed, index) => ({ seed, index }))
      .filter(({ seed }) => seed.phones.length === 0 && (seed.websites.length > 0 || seed.emails.length > 0 || Boolean(seed.sourceUrl)))
      .slice(0, GeminiSearchCrawler.maxInitialPhoneRefocusLeads);

    for (const { seed, index } of candidates) {
      const phoneSeed = await this.findPhoneFocusedSeedForSearch(seed);
      if (!phoneSeed) {
        continue;
      }

      refocusedSeeds[index] = this.mergeLeadSeeds(seed, phoneSeed);
    }

    return refocusedSeeds;
  }

  private async findPhoneFocusedSeedForSearch(seed: LeadSeed): Promise<LeadSeed | null> {
    const prompt = `
      Voce e o Axioma Contact Hunter.
      Objetivo unico: encontrar telefone comercial ou WhatsApp confirmado ja na primeira etapa da prospeccao.
      Empresa: "${seed.displayName}"
      Localizacao: "${seed.locationLabel || 'Brasil'}"
      Site conhecido: "${seed.websites[0] || ''}"
      Procure em Google Business Profile/Maps, pagina de contato, rodape do site, links tel:, wa.me, api.whatsapp.com, Instagram, Facebook, LinkedIn, schema.org e diretorios.
      Se nao encontrar telefone confiavel, retorne "phones": [].
      Retorne apenas JSON valido no formato:
      {
        "lead": {
          "displayName": "${seed.displayName}",
          "phones": ["telefone"],
          "emails": ["email"],
          "websites": ["https://site.com"],
          "sourceUrl": "https://fonte.com",
          "sourceType": "search",
          "confidence": 0.0,
          "sources": [
            {
              "sourceType": "search",
              "sourceName": "google_search",
              "sourceUrl": "https://fonte.com",
              "evidence": "fonte do telefone",
              "confidence": 0.0
            }
          ]
        }
      }
    `;

    try {
      const data = await this.generate(prompt, 'search');
      const rawLead = data?.lead ?? {};
      const phoneSeed = this.mapToLeadSeed(rawLead, {
        location: seed.locationLabel,
        query: seed.displayName,
        sourceType: 'search',
      });

      return phoneSeed.phones.length > 0 ? phoneSeed : null;
    } catch (error) {
      console.warn('[GeminiSearchCrawler] Refoco inicial de telefone falhou.', error);
      return null;
    }
  }

  private buildEnrichmentPrompt(lead: Lead, focus: EnrichmentFocus): string {
    const primaryWebsite = lead.websites[0]?.websiteUrl || '';
    const baseContext = `
      Empresa: "${lead.displayName}"
      Localizacao: "${lead.locationLabel || 'Brasil'}"
      Site conhecido: "${primaryWebsite}"
    `;

    switch (focus) {
      case 'phone':
        return `
          Voce e o Axioma Enrich Agent.
          Enriqueca a empresa abaixo com foco maximo em telefone comercial e WhatsApp confirmados.
          ${baseContext}
          Procure primeiro em Google Business Profile/Maps, pagina de contato, rodape do site, links tel:, wa.me, api.whatsapp.com, schema.org, redes sociais e diretorios empresariais.
          Se nao encontrar telefone confiavel, retorne "phones": [].
          Retorne apenas JSON valido no formato:
          ${this.buildLeadJsonResponseTemplate(lead)}
        `;
      case 'email':
        return `
          Voce e o Axioma Enrich Agent.
          Enriqueca a empresa abaixo com foco maximo em email comercial valido.
          ${baseContext}
          Procure em pagina de contato, rodape do site, paginas institucionais, Google Business Profile/Maps, redes sociais e diretorios empresariais.
          Priorize email corporativo da empresa. Se nao houver email confiavel, retorne "emails": [].
          Retorne apenas JSON valido no formato:
          ${this.buildLeadJsonResponseTemplate(lead)}
        `;
      case 'location':
        return `
          Voce e o Axioma Enrich Agent.
          Enriqueca a empresa abaixo com foco maximo em endereco completo e preciso.
          ${baseContext}
          Procure em Google Business Profile/Maps, pagina de contato, rodape do site e diretorios empresariais.
          Priorize pais, estado, cidade, bairro, rua, numero e CEP.
          Retorne apenas JSON valido no formato:
          ${this.buildLeadJsonResponseTemplate(lead)}
        `;
      case 'general':
      default:
        return `
          Voce e o Axioma Enrich Agent.
          Enriqueca os dados da empresa abaixo usando Google Search.
          ${baseContext}
          Prioridade de captura: 1) telefone comercial/WhatsApp, 2) email, 3) site, 4) endereco completo.
          Procure em Google Business Profile/Maps, pagina de contato, rodape do site, links tel:, wa.me, api.whatsapp.com, schema.org, redes sociais e diretorios empresariais.
          Capture todos os telefones e enderecos relevantes. Para cada endereco, tente informar pais, estado, cidade, bairro, rua, numero e CEP.
          Retorne apenas JSON valido no formato:
          ${this.buildLeadJsonResponseTemplate(lead)}
        `;
    }
  }

  private buildLeadJsonResponseTemplate(lead: Lead): string {
    return `
      {
        "lead": {
          "displayName": "${lead.displayName}",
          "legalName": "razao social se existir",
          "tradeName": "nome fantasia se existir",
          "description": "resumo curto",
          "segment": "segmento principal",
          "subsegment": "subsegmento",
          "keywords": ["palavra chave"],
          "locationLabel": "${lead.locationLabel || ''}",
          "phones": ["telefone"],
          "emails": ["email"],
          "websites": ["https://site.com"],
          "addresses": [
            {
              "formattedAddress": "endereco completo",
              "country": "pais",
              "street": "rua",
              "number": "123",
              "neighborhood": "bairro",
              "city": "cidade",
              "state": "UF",
              "zipCode": "CEP"
            }
          ],
          "socialProfiles": [
            {
              "platform": "linkedin",
              "url": "https://linkedin.com/company/exemplo",
              "handle": "exemplo"
            }
          ],
          "services": ["servico"],
          "serviceArea": "area atendida",
          "openingHours": ["seg-sex 09h-18h"],
          "rating": 4.5,
          "reviewCount": 120,
          "cnpj": "00000000000000",
          "sourceUrl": "https://fonte.com",
          "sourceType": "enrichment",
          "confidence": 0.0,
          "sources": [
            {
              "sourceType": "enrichment",
              "sourceName": "google_search",
              "sourceUrl": "https://fonte.com",
              "evidence": "texto curto com evidencia",
              "confidence": 0.0
            }
          ]
        }
      }
    `;
  }

  private mergeLeadSeeds(base: LeadSeed, incoming: LeadSeed): LeadSeed {
    return {
      ...base,
      ...incoming,
      displayName: incoming.displayName || base.displayName,
      legalName: incoming.legalName || base.legalName,
      tradeName: incoming.tradeName || base.tradeName,
      description: incoming.description || base.description,
      segment: incoming.segment || base.segment,
      subsegment: incoming.subsegment || base.subsegment,
      keywords: this.mergeStringLists(base.keywords, incoming.keywords),
      locationLabel: incoming.locationLabel || base.locationLabel,
      phones: this.mergeStringLists(base.phones, incoming.phones),
      emails: this.mergeStringLists(base.emails, incoming.emails),
      websites: this.mergeStringLists(base.websites, incoming.websites),
      addresses: [...base.addresses, ...incoming.addresses],
      socialProfiles: [...base.socialProfiles, ...incoming.socialProfiles],
      services: this.mergeStringLists(base.services, incoming.services),
      openingHours: this.mergeStringLists(base.openingHours, incoming.openingHours),
      sourceUrl: incoming.sourceUrl || base.sourceUrl,
      confidence: incoming.confidence ?? base.confidence,
      sources: [...base.sources, ...incoming.sources],
      rawPayload: {
        base: base.rawPayload,
        incoming: incoming.rawPayload,
      },
    };
  }

  private mapToLeadSeed(
    input: Record<string, any>,
    context: { location?: string; query: string; sourceType: string }
  ): LeadSeed {
    const displayName = this.asString(input.displayName || input.name || input.tradeName || 'Empresa sem nome');
    const websites = this.asStringList(input.websites || (input.website ? [input.website] : []));
    const emails = this.asStringList(input.emails || (input.email ? [input.email] : []));
    const phones = this.asStringList(input.phones || input.phoneNumbers || []);
    const addresses = this.asAddressList(input.addresses || (input.address ? [input.address] : []));
    const socialProfiles = this.asSocialProfiles(input.socialProfiles || []);
    const sources = this.asSources(input.sources || [], input.sourceUrl, context.sourceType);

    return {
      externalId: this.asOptionalString(input.externalId || input.id),
      displayName,
      legalName: this.asOptionalString(input.legalName),
      tradeName: this.asOptionalString(input.tradeName),
      description: this.asOptionalString(input.description),
      segment: this.asOptionalString(input.segment),
      subsegment: this.asOptionalString(input.subsegment),
      keywords: this.asStringList(input.keywords || []),
      locationLabel: this.asOptionalString(input.locationLabel || context.location),
      phones,
      emails,
      websites,
      addresses,
      socialProfiles,
      services: this.asStringList(input.services || []),
      serviceArea: this.asOptionalString(input.serviceArea),
      openingHours: this.asStringList(input.openingHours || []),
      rating: typeof input.rating === 'number' ? input.rating : undefined,
      reviewCount: typeof input.reviewCount === 'number' ? input.reviewCount : undefined,
      cnpj: this.asOptionalString(input.cnpj),
      source: this.name,
      sourceType: this.asOptionalString(input.sourceType) || context.sourceType,
      sourceUrl: this.asOptionalString(input.sourceUrl),
      confidence: typeof input.confidence === 'number' ? input.confidence : undefined,
      sources,
      rawPayload: input,
    };
  }

  private mapLeadToSeed(lead: Lead): LeadSeed {
    return {
      externalId: lead.externalId,
      displayName: lead.displayName,
      legalName: lead.legalName,
      tradeName: lead.tradeName,
      description: lead.description,
      segment: lead.segment,
      subsegment: lead.subsegment,
      keywords: lead.keywords,
      locationLabel: lead.locationLabel,
      phones: lead.phones.map((item) => item.phoneOriginal),
      emails: lead.emails.map((item) => item.email),
      websites: lead.websites.map((item) => item.websiteUrl),
      addresses: lead.addresses,
      socialProfiles: lead.socialProfiles,
      services: lead.services,
      serviceArea: lead.serviceArea,
      openingHours: lead.openingHours,
      rating: lead.rating,
      reviewCount: lead.reviewCount,
      cnpj: lead.cnpj,
      source: lead.source,
      sourceType: lead.sourceType,
      sourceUrl: lead.sourceUrl,
      confidence: lead.confidence,
      sources: lead.sources,
      rawPayload: lead.rawPayload,
    };
  }

  private asStringList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => this.asString(item))
      .filter(Boolean);
  }

  private asAddressList(value: unknown): Array<Partial<LeadAddress>> {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => item && typeof item === 'object')
      .map((item: any) => ({
        formattedAddress: this.asOptionalString(item.formattedAddress),
        country: this.asOptionalString(item.country),
        street: this.asOptionalString(item.street),
        number: this.asOptionalString(item.number),
        neighborhood: this.asOptionalString(item.neighborhood),
        city: this.asOptionalString(item.city),
        state: this.asOptionalString(item.state),
        zipCode: this.asOptionalString(item.zipCode),
      }))
      .filter((item) => Object.values(item).some(Boolean));
  }

  private asSocialProfiles(value: unknown): Array<Partial<LeadSocialProfile>> {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => item && typeof item === 'object')
      .map((item: any) => ({
        platform: this.asOptionalString(item.platform),
        url: this.asOptionalString(item.url),
        handle: this.asOptionalString(item.handle),
      }))
      .filter((item) => item.platform && item.url);
  }

  private asSources(value: unknown, fallbackUrl: string | undefined, sourceType: string): Array<Partial<LeadSource>> {
    if (!Array.isArray(value)) {
      return fallbackUrl ? [{
        sourceType,
        sourceName: this.name,
        sourceUrl: fallbackUrl,
      }] : [];
    }

    return value
      .filter((item) => item && typeof item === 'object')
      .map((item: any) => ({
        sourceType: this.asOptionalString(item.sourceType) || sourceType,
        sourceName: this.asOptionalString(item.sourceName) || this.name,
        sourceUrl: this.asOptionalString(item.sourceUrl),
        evidence: this.asOptionalString(item.evidence),
        confidence: typeof item.confidence === 'number' ? item.confidence : undefined,
      }))
      .filter((item) => item.sourceType || item.sourceUrl || item.evidence);
  }

  private mergeStringLists(base: string[], incoming: string[]): string[] {
    return Array.from(new Set([...base, ...incoming].filter(Boolean)));
  }

  private asString(value: unknown): string {
    return String(value || '').trim();
  }

  private asOptionalString(value: unknown): string | undefined {
    const normalized = this.asString(value);
    return normalized || undefined;
  }
}
