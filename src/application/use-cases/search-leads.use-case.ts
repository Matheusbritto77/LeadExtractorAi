import type { Lead, SearchRun } from '../../domain/entities/lead';
import type { EnrichmentFocus, ICrawler, SearchOptions } from '../../domain/interfaces/crawler.interface';
import type { ILeadRepository } from '../../domain/interfaces/lead-repository.interface';
import { LeadMergerService } from '../../domain/services/lead-merger.service';
import { LeadNormalizerService } from '../../domain/services/lead-normalizer.service';
import { LeadScoringService } from '../../domain/services/lead-scoring.service';

type LeadCallback = (lead: Lead) => void;
type StatusCallback = (status: string) => void;

export class SearchLeadsUseCase {
  private static readonly enrichmentBatchSize = 50;

  constructor(
    private readonly crawler: ICrawler,
    private readonly repository: ILeadRepository,
    private readonly normalizer = new LeadNormalizerService(),
    private readonly scorer = new LeadScoringService(),
    private readonly merger = new LeadMergerService()
  ) {}

  async execute(
    query: string,
    options?: SearchOptions,
    onLeadExtracted?: LeadCallback,
    onStatus?: StatusCallback
  ): Promise<Lead[]> {
    const searchRun = await this.prepareSearchRun(query, options);
    return this.executePrepared(searchRun, query, options, onLeadExtracted, onStatus);
  }

  async prepareSearchRun(query: string, options?: SearchOptions): Promise<SearchRun> {
    return this.repository.createSearchRun({ query, location: options?.location });
  }

  async executePrepared(
    searchRun: SearchRun,
    query: string,
    options?: SearchOptions,
    onLeadExtracted?: LeadCallback,
    onStatus?: StatusCallback
  ): Promise<Lead[]> {
    const { limit = 10, offset = 0, pages = 1, ultra = false, location } = options || {};
    const targetPages = ultra ? 10 : pages;

    const rawLeadMap = new Map<string, Lead>();
    const processingKeyMap = new Map<string, string>();
    const resolvedLeadCache = new Map<string, Lead | null>();
    const taxonomyCache = new Map<string, Pick<Lead, 'segmentOriginal' | 'segmentCanonical' | 'subsegmentCanonical' | 'segmentTaxonomyId' | 'segment' | 'subsegment'>>();
    const companyRanks = new Map<string, number>();
    let currentOffset = offset;
    let totalEnriched = 0;

    try {
      for (let pageIndex = 0; pageIndex < targetPages; pageIndex += 1) {
        const statusMessage = `Buscando lote ${pageIndex + 1} (${currentOffset}-${currentOffset + limit})`;
        onStatus?.(statusMessage);

        const seeds = await this.crawler.search(query, {
          ...options,
          limit,
          offset: currentOffset,
          searchRunId: searchRun.id,
          excludeCompanyHints: this.buildExcludeCompanyHints(rawLeadMap),
        });

        if (seeds.length === 0) {
          break;
        }

        const leadsToPersist: Lead[] = [];
        const snapshotsToPersist: Array<{ lead: Lead; snapshotType: 'raw' | 'enriched' }> = [];
        const searchResultsToPersist: Array<{ lead: Lead; rankPosition: number }> = [];

        for (const [seedIndex, seed] of seeds.entries()) {
          const normalizedRawLead = await this.createScoredLead(seed, {
            searchRunId: searchRun.id,
            status: 'raw',
          }, query, location, taxonomyCache);
          const processingKey = this.buildProcessingKey(normalizedRawLead);
          const knownLeadId = processingKeyMap.get(processingKey);
          const knownLead = knownLeadId ? rawLeadMap.get(knownLeadId) || await this.repository.findLeadById(knownLeadId) : null;
          const candidateLead = knownLead
            ? this.scorer.score(
                this.merger.merge(knownLead, {
                  ...normalizedRawLead,
                  id: knownLead.id,
                  createdAt: knownLead.createdAt,
                }),
                { query, location }
              )
            : normalizedRawLead;

          const matchedLead = await this.resolveLeadMatchCached(candidateLead, processingKey, resolvedLeadCache);
          const mergedLead = this.scorer.score(
            this.merger.merge(matchedLead, candidateLead),
            { query, location }
          );
          const rankPosition = currentOffset + seedIndex + 1;
          companyRanks.set(mergedLead.id, Math.min(companyRanks.get(mergedLead.id) ?? rankPosition, rankPosition));
          const existingLead = rawLeadMap.get(mergedLead.id);

          if (existingLead && !this.hasMeaningfulLeadDelta(existingLead, mergedLead)) {
            processingKeyMap.set(processingKey, mergedLead.id);
            searchResultsToPersist.push({
              lead: mergedLead,
              rankPosition: companyRanks.get(mergedLead.id) ?? rankPosition,
            });
            continue;
          }

          leadsToPersist.push(mergedLead);
          snapshotsToPersist.push({ lead: mergedLead, snapshotType: 'raw' });
          searchResultsToPersist.push({
            lead: mergedLead,
            rankPosition: companyRanks.get(mergedLead.id) ?? rankPosition,
          });
          processingKeyMap.set(processingKey, mergedLead.id);

          const batchLead = this.scorer.score(
            this.merger.merge(rawLeadMap.get(mergedLead.id) ?? null, mergedLead),
            { query, location }
          );

          rawLeadMap.set(batchLead.id, batchLead);
          onLeadExtracted?.(batchLead);
        }

        await this.repository.saveLeadsBatch(leadsToPersist);
        await this.repository.saveSnapshotsBatch(snapshotsToPersist);
        await this.repository.recordSearchResultsBatch(searchRun.id, searchResultsToPersist);

        currentOffset += limit;
      }

      totalEnriched += await this.runEnrichmentPass({
        rawLeadMap,
        searchRun,
        query,
        location,
        companyRanks,
        onLeadExtracted,
        onStatus,
        focus: 'phone',
        statusLabel: 'Refinando telefones',
        shouldProcess: (lead) => lead.phones.length === 0,
        resolvedLeadCache,
        taxonomyCache,
      });

      totalEnriched += await this.runEnrichmentPass({
        rawLeadMap,
        searchRun,
        query,
        location,
        companyRanks,
        onLeadExtracted,
        onStatus,
        focus: 'email',
        statusLabel: 'Refinando emails',
        shouldProcess: (lead) => lead.emails.length === 0 && this.shouldEnrichEmail(lead),
        resolvedLeadCache,
        taxonomyCache,
      });

      totalEnriched += await this.runEnrichmentPass({
        rawLeadMap,
        searchRun,
        query,
        location,
        companyRanks,
        onLeadExtracted,
        onStatus,
        focus: 'location',
        statusLabel: 'Refinando localizacao',
        shouldProcess: (lead) => !this.hasCompleteLocation(lead) && this.shouldEnrichLocation(lead),
        resolvedLeadCache,
        taxonomyCache,
      });

      totalEnriched += await this.runEnrichmentPass({
        rawLeadMap,
        searchRun,
        query,
        location,
        companyRanks,
        onLeadExtracted,
        onStatus,
        focus: 'general',
        statusLabel: 'Consolidando enriquecimento final',
        shouldProcess: (lead) => this.shouldEnrich(lead) && this.shouldDeepEnrich(lead),
        resolvedLeadCache,
        taxonomyCache,
      });

      await this.repository.finishSearchRun(searchRun.id, {
        totalFound: rawLeadMap.size,
        totalEnriched,
        status: 'completed',
      });

      onStatus?.(`Busca concluida com ${rawLeadMap.size} leads`);
      return Array.from(rawLeadMap.values());
    } catch (error) {
      await this.repository.finishSearchRun(searchRun.id, {
        totalFound: rawLeadMap.size,
        totalEnriched,
        status: 'failed',
      });

      throw error;
    }
  }

  private async createScoredLead(
    seed: Parameters<LeadNormalizerService['normalize']>[0],
    context: Parameters<LeadNormalizerService['normalize']>[1],
    query: string,
    location?: string,
    taxonomyCache?: Map<string, Pick<Lead, 'segmentOriginal' | 'segmentCanonical' | 'subsegmentCanonical' | 'segmentTaxonomyId' | 'segment' | 'subsegment'>>
  ): Promise<Lead> {
    const normalizedLead = this.normalizer.normalize(seed, context);
    const taxonomyKey = `${normalizedLead.segment || ''}::${normalizedLead.subsegment || ''}`;
    const cachedTaxonomy = taxonomyKey !== '::' ? taxonomyCache?.get(taxonomyKey) : undefined;
    const taxonomyLead = cachedTaxonomy
      ? {
          ...normalizedLead,
          ...cachedTaxonomy,
        }
      : await this.repository.applySegmentTaxonomy(normalizedLead);

    if (!cachedTaxonomy && taxonomyKey !== '::') {
      taxonomyCache?.set(taxonomyKey, {
        segmentOriginal: taxonomyLead.segmentOriginal,
        segmentCanonical: taxonomyLead.segmentCanonical,
        subsegmentCanonical: taxonomyLead.subsegmentCanonical,
        segmentTaxonomyId: taxonomyLead.segmentTaxonomyId,
        segment: taxonomyLead.segment,
        subsegment: taxonomyLead.subsegment,
      });
    }

    return this.scorer.score(taxonomyLead, { query, location });
  }

  private async resolveLeadMatchCached(
    candidateLead: Lead,
    processingKey: string,
    resolvedLeadCache: Map<string, Lead | null>
  ): Promise<Lead | null> {
    if (resolvedLeadCache.has(processingKey)) {
      return resolvedLeadCache.get(processingKey) ?? null;
    }

    const matchedLead = await this.repository.resolveLeadMatch(candidateLead);
    resolvedLeadCache.set(processingKey, matchedLead);
    return matchedLead;
  }

  private buildProcessingKey(lead: Lead): string {
    return this.normalizer.buildCompanyReferenceKey({
      normalizedName: lead.normalizedName,
      addresses: lead.addresses,
      locationLabel: lead.locationLabel,
    });
  }

  private buildExcludeCompanyHints(rawLeadMap: Map<string, Lead>): string[] {
    return Array.from(rawLeadMap.values())
      .slice(-20)
      .map((lead) => {
        const primaryAddress = lead.addresses[0];
        const locationHint = primaryAddress?.formattedAddress
          || [primaryAddress?.street, primaryAddress?.number, primaryAddress?.neighborhood, primaryAddress?.city, primaryAddress?.state]
            .filter(Boolean)
            .join(', ')
          || lead.locationLabel
          || 'localizacao indisponivel';

        return `${lead.displayName} | ${locationHint}`;
      });
  }

  private hasMeaningfulLeadDelta(existingLead: Lead, candidateLead: Lead): boolean {
    return existingLead.status !== candidateLead.status
      || existingLead.displayName !== candidateLead.displayName
      || existingLead.description !== candidateLead.description
      || existingLead.segmentOriginal !== candidateLead.segmentOriginal
      || existingLead.segmentCanonical !== candidateLead.segmentCanonical
      || existingLead.subsegmentCanonical !== candidateLead.subsegmentCanonical
      || existingLead.segmentTaxonomyId !== candidateLead.segmentTaxonomyId
      || existingLead.segment !== candidateLead.segment
      || existingLead.subsegment !== candidateLead.subsegment
      || existingLead.locationLabel !== candidateLead.locationLabel
      || existingLead.phones.length !== candidateLead.phones.length
      || existingLead.emails.length !== candidateLead.emails.length
      || existingLead.websites.length !== candidateLead.websites.length
      || existingLead.addresses.length !== candidateLead.addresses.length
      || existingLead.socialProfiles.length !== candidateLead.socialProfiles.length
      || existingLead.services.length !== candidateLead.services.length
      || existingLead.sources.length !== candidateLead.sources.length
      || existingLead.cnpj !== candidateLead.cnpj
      || existingLead.rating !== candidateLead.rating
      || existingLead.reviewCount !== candidateLead.reviewCount
      || existingLead.sourceUrl !== candidateLead.sourceUrl;
  }

  private hasCompleteLocation(lead: Lead): boolean {
    const primaryAddress = lead.addresses[0];
    return Boolean(
      primaryAddress?.country
      && primaryAddress?.state
      && primaryAddress?.city
      && primaryAddress?.street
      && primaryAddress?.number
    );
  }

  private shouldEnrich(lead: Lead): boolean {
    const missingCoreContacts = lead.phones.length === 0 || lead.emails.length === 0 || lead.websites.length === 0;
    const missingAddress = lead.addresses.length === 0;
    const lowConfidence = lead.confidenceScore < 55;
    return missingCoreContacts || missingAddress || lowConfidence;
  }

  private shouldEnrichLocation(lead: Lead): boolean {
    return lead.priorityScore >= 35 || lead.websites.length > 0 || lead.phones.length > 0 || lead.emails.length > 0;
  }

  private shouldEnrichEmail(lead: Lead): boolean {
    return lead.priorityScore >= 30 || lead.websites.length > 0 || lead.phones.length > 0;
  }

  private shouldDeepEnrich(lead: Lead): boolean {
    return lead.priorityScore >= 55
      || (lead.phones.length === 0 && lead.websites.length > 0)
      || (lead.emails.length === 0 && lead.phones.length > 0)
      || (!this.hasCompleteLocation(lead) && lead.phones.length > 0);
  }

  private async runEnrichmentPass(params: {
    rawLeadMap: Map<string, Lead>;
    searchRun: SearchRun;
    query: string;
    location?: string;
    companyRanks: Map<string, number>;
    focus: EnrichmentFocus;
    statusLabel: string;
    shouldProcess: (lead: Lead) => boolean;
    onLeadExtracted?: LeadCallback;
    onStatus?: StatusCallback;
    resolvedLeadCache: Map<string, Lead | null>;
    taxonomyCache: Map<string, Pick<Lead, 'segmentOriginal' | 'segmentCanonical' | 'subsegmentCanonical' | 'segmentTaxonomyId' | 'segment' | 'subsegment'>>;
  }): Promise<number> {
    const {
      rawLeadMap,
      searchRun,
      query,
      location,
      companyRanks,
      focus,
      statusLabel,
      shouldProcess,
      onLeadExtracted,
      onStatus,
      resolvedLeadCache,
      taxonomyCache,
    } = params;

    const candidates = Array.from(rawLeadMap.values()).filter(shouldProcess);
    if (candidates.length === 0) {
      return 0;
    }

      let updatedCount = 0;

    for (let batchStart = 0; batchStart < candidates.length; batchStart += SearchLeadsUseCase.enrichmentBatchSize) {
      const batch = candidates.slice(batchStart, batchStart + SearchLeadsUseCase.enrichmentBatchSize);
      const batchIndex = Math.floor(batchStart / SearchLeadsUseCase.enrichmentBatchSize) + 1;
      const totalBatches = Math.ceil(candidates.length / SearchLeadsUseCase.enrichmentBatchSize);
      onStatus?.(`${statusLabel} lote ${batchIndex}/${totalBatches}`);

      const enrichedBatch = await Promise.all(batch.map(async (candidate) => {
        const currentLead = rawLeadMap.get(candidate.id) ?? candidate;
        if (!shouldProcess(currentLead)) {
          return null;
        }

        const enrichmentSeed = await this.crawler.enrich(currentLead, { focus });
        return {
          currentLead,
          enrichmentSeed,
        };
      }));

      const leadsToPersist: Lead[] = [];
      const snapshotsToPersist: Array<{ lead: Lead; snapshotType: 'raw' | 'enriched' }> = [];
      const searchResultsToPersist: Array<{ lead: Lead; rankPosition: number }> = [];

      for (const [indexInBatch, enrichmentResult] of enrichedBatch.entries()) {
        if (!enrichmentResult) {
          continue;
        }

        const { currentLead, enrichmentSeed } = enrichmentResult;
        const normalizedEnrichedLead = await this.createScoredLead(enrichmentSeed, {
          leadId: currentLead.id,
          searchRunId: searchRun.id,
          status: 'enriched',
          createdAt: currentLead.createdAt,
        }, query, location, taxonomyCache);

        const mergedEnrichedLead = this.scorer.score(
          this.merger.merge(currentLead, normalizedEnrichedLead),
          { query, location }
        );

        const persistedLead = await this.resolveLeadMatchCached(
          mergedEnrichedLead,
          this.buildProcessingKey(mergedEnrichedLead),
          resolvedLeadCache
        )
          || await this.repository.findLeadById(mergedEnrichedLead.id);
        const finalLead = this.scorer.score(
          this.merger.merge(persistedLead, {
            ...mergedEnrichedLead,
            status: 'enriched',
          }),
          { query, location }
        );

        if (!this.hasMeaningfulLeadDelta(currentLead, finalLead) && currentLead.id === finalLead.id) {
          continue;
        }

        leadsToPersist.push(finalLead);
        snapshotsToPersist.push({ lead: finalLead, snapshotType: 'enriched' });
        searchResultsToPersist.push({
          lead: finalLead,
          rankPosition: companyRanks.get(finalLead.id) ?? batchStart + indexInBatch + 1,
        });

        if (currentLead.id !== finalLead.id) {
          rawLeadMap.delete(currentLead.id);
        }

        const mergedBatchLead = this.scorer.score(
          this.merger.merge(rawLeadMap.get(finalLead.id) ?? null, finalLead),
          { query, location }
        );

        rawLeadMap.set(mergedBatchLead.id, mergedBatchLead);
        resolvedLeadCache.set(this.buildProcessingKey(mergedBatchLead), mergedBatchLead);
        onLeadExtracted?.(mergedBatchLead);
        updatedCount += 1;
      }

      await this.repository.saveLeadsBatch(leadsToPersist);
      await this.repository.saveSnapshotsBatch(snapshotsToPersist);
      await this.repository.recordSearchResultsBatch(searchRun.id, searchResultsToPersist);
    }

    return updatedCount;
  }
}
