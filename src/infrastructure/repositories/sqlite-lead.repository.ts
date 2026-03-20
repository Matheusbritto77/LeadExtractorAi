import { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import type {
  CampaignAudienceSnapshot,
  CampaignAudienceFilters,
  CampaignAudienceOptions,
  CampaignDispatchDetails,
  CampaignDispatchLogItemInput,
  CampaignDispatchSummary,
  CampaignDraft,
  CampaignDispatchStatus,
  PendingCampaignDispatch,
  CampaignPreviewMessage,
  CampaignPreview,
  CampaignRecipient,
  CreateCampaignDispatchLogInput,
  CampaignTemplateVariable,
  CreateCampaignDraftInput,
} from '../../domain/entities/campaign';
import type { DashboardBucket, Lead, LeadAddress, LeadExportRow, LeadsDashboard, SearchRun } from '../../domain/entities/lead';
import type { ICampaignRepository } from '../../domain/interfaces/campaign-repository.interface';
import type {
  CreateSearchRunInput,
  FinishSearchRunInput,
  ILeadRepository,
  LeadListFilters,
  LeadListResult,
  PaginationOptions,
} from '../../domain/interfaces/lead-repository.interface';
import { PhoneNormalizationService } from '../../domain/services/phone-normalizer.service';
import {
  SegmentNormalizationService,
  type SegmentTaxonomyAliasRecord,
} from '../../domain/services/segment-normalization.service';
import { sqliteMigrations } from '../database/sqlite.migrations';

type CompanyRow = {
  id: string;
  external_id: string | null;
  display_name: string;
  normalized_name: string;
  legal_name: string | null;
  trade_name: string | null;
  description: string | null;
  status: Lead['status'];
  segment_original: string | null;
  segment_canonical: string | null;
  subsegment_canonical: string | null;
  segment_taxonomy_id: string | null;
  cnpj: string | null;
  segment: string | null;
  subsegment: string | null;
  keywords_json: string;
  location_label: string | null;
  service_area: string | null;
  opening_hours_json: string;
  rating: number | null;
  review_count: number | null;
  source: string;
  source_type: string;
  source_url: string | null;
  confidence: number | null;
  raw_payload_json: string | null;
  quality_score: number;
  completeness_score: number;
  confidence_score: number;
  relevance_score: number;
  priority_score: number;
  score_grade: Lead['scoreGrade'];
  score_breakdown_json: string;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
};

type LegacyLeadRow = {
  id: string;
  search_run_id: string | null;
  external_id: string | null;
  display_name: string;
  normalized_name: string;
  legal_name: string | null;
  trade_name: string | null;
  description: string | null;
  status: Lead['status'];
  segment_original: string | null;
  segment_canonical: string | null;
  subsegment_canonical: string | null;
  segment_taxonomy_id: string | null;
  segment: string | null;
  subsegment: string | null;
  keywords_json: string;
  location_label: string | null;
  service_area: string | null;
  opening_hours_json: string;
  cnpj: string | null;
  rating: number | null;
  review_count: number | null;
  source: string;
  source_type: string;
  source_url: string | null;
  confidence: number | null;
  raw_payload_json: string | null;
  quality_score: number;
  completeness_score: number;
  confidence_score: number;
  relevance_score: number;
  priority_score: number;
  score_grade: Lead['scoreGrade'];
  score_breakdown_json: string;
  created_at: string;
  updated_at: string;
  collected_at: string;
};

type CampaignDraftRow = {
  id: string;
  name: string;
  channel: 'whatsapp';
  status: 'draft';
  filters_json: string;
  template_json: string;
  dispatch_settings_json: string | null;
  audience_count: number;
  created_at: string;
  updated_at: string;
};

type CampaignDispatchRow = {
  id: string;
  name: string | null;
  channel: 'whatsapp';
  campaign_key: string;
  status: CampaignDispatchStatus;
  filters_json: string;
  template_json: string;
  delay_ms: number;
  send_limit: number;
  matched_count: number;
  sendable_count: number;
  duplicate_suppressed_count: number;
  target_count: number;
  processed_count: number;
  sent_count: number;
  failed_count: number;
  last_error: string | null;
  created_at: string;
  started_at: string;
  finished_at: string | null;
};

type CampaignDispatchItemRow = {
  dispatch_id: string;
  company_id: string;
  destination: string;
  whatsapp_jid: string;
  rendered_body: string;
  image_url: string | null;
  status: 'sent' | 'failed';
  message_id: string | null;
  error_message: string | null;
  sent_at: string | null;
};

export class SQLiteLeadRepository implements ILeadRepository, ICampaignRepository {
  private readonly db: Database;
  private readonly phoneNormalizer = new PhoneNormalizationService();
  private readonly segmentNormalizer = new SegmentNormalizationService();

  constructor(databasePath = 'leads.sqlite') {
    this.db = new Database(databasePath, { create: true });
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.runMigrations();
    this.cleanupDanglingSearchRuns();
    this.cleanupDanglingCampaignDispatches();
    this.backfillLegacyLeadRecordsIfNeeded();
    this.backfillCompanyPhoneDeliveryFields();
    this.backfillSegmentTaxonomy();
  }

  async findLeadById(leadId: string): Promise<Lead | null> {
    return this.findLeadByIdSync(leadId);
  }

  async resolveLeadMatch(candidate: Lead): Promise<Lead | null> {
    return this.resolveLeadMatchSync(candidate);
  }

  async applySegmentTaxonomy(lead: Lead): Promise<Lead> {
    const aliases = this.listSegmentTaxonomyAliases();
    const normalization = this.segmentNormalizer.normalize({
      segment: lead.segmentOriginal || lead.segment,
      subsegment: lead.subsegment,
      keywords: lead.keywords,
      description: lead.description,
    }, aliases);

    const taxonomyId = this.upsertSegmentTaxonomy(normalization);
    this.upsertSegmentAliases(taxonomyId, normalization);

    return {
      ...lead,
      segmentOriginal: normalization.segmentOriginal,
      segmentCanonical: normalization.segmentCanonical,
      subsegmentCanonical: normalization.subsegmentCanonical,
      segmentTaxonomyId: taxonomyId,
      segment: normalization.segmentCanonical || lead.segment,
      subsegment: normalization.subsegmentCanonical || lead.subsegment,
    };
  }

  async saveLead(lead: Lead): Promise<void> {
    const normalizedLead = await this.applySegmentTaxonomy(lead);
    this.persistCanonicalLead(normalizedLead);
  }

  async saveLeadsBatch(leads: Lead[]): Promise<void> {
    if (leads.length === 0) return;

    this.db.run('BEGIN');
    try {
      for (const lead of leads) {
        const normalizedLead = await this.applySegmentTaxonomy(lead);
        this.persistCanonicalLead(normalizedLead, true, false);
      }
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
  }

  async saveSnapshot(lead: Lead, snapshotType: 'raw' | 'enriched'): Promise<void> {
    this.db.run(
      `
        INSERT INTO company_snapshots (id, company_id, snapshot_type, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `,
      [randomUUID(), lead.id, snapshotType, JSON.stringify(lead), new Date().toISOString()]
    );
  }

  async saveSnapshotsBatch(items: Array<{ lead: Lead; snapshotType: 'raw' | 'enriched' }>): Promise<void> {
    if (items.length === 0) return;

    const statement = this.db.query(
      `
        INSERT INTO company_snapshots (id, company_id, snapshot_type, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `
    );
    const now = new Date().toISOString();

    this.db.run('BEGIN');
    try {
      for (const item of items) {
        statement.run(randomUUID(), item.lead.id, item.snapshotType, JSON.stringify(item.lead), now);
      }
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
  }

  async recordSearchResult(searchRunId: string, lead: Lead, rankPosition: number): Promise<void> {
    const now = new Date().toISOString();
    this.db.run(
      `
        INSERT INTO search_run_results (
          search_run_id, company_id, rank_position, quality_score, completeness_score,
          confidence_score, relevance_score, priority_score, score_grade, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(search_run_id, company_id) DO UPDATE SET
          rank_position = CASE
            WHEN excluded.rank_position < search_run_results.rank_position THEN excluded.rank_position
            ELSE search_run_results.rank_position
          END,
          quality_score = excluded.quality_score,
          completeness_score = excluded.completeness_score,
          confidence_score = excluded.confidence_score,
          relevance_score = excluded.relevance_score,
          priority_score = excluded.priority_score,
          score_grade = excluded.score_grade,
          updated_at = excluded.updated_at
      `,
      [
        searchRunId,
        lead.id,
        rankPosition,
        lead.qualityScore,
        lead.completenessScore,
        lead.confidenceScore,
        lead.relevanceScore,
        lead.priorityScore,
        lead.scoreGrade,
        now,
        now,
      ]
    );
  }

  async recordSearchResultsBatch(searchRunId: string, items: Array<{ lead: Lead; rankPosition: number }>): Promise<void> {
    if (items.length === 0) return;

    const now = new Date().toISOString();
    const statement = this.db.query(
      `
        INSERT INTO search_run_results (
          search_run_id, company_id, rank_position, quality_score, completeness_score,
          confidence_score, relevance_score, priority_score, score_grade, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(search_run_id, company_id) DO UPDATE SET
          rank_position = CASE
            WHEN excluded.rank_position < search_run_results.rank_position THEN excluded.rank_position
            ELSE search_run_results.rank_position
          END,
          quality_score = excluded.quality_score,
          completeness_score = excluded.completeness_score,
          confidence_score = excluded.confidence_score,
          relevance_score = excluded.relevance_score,
          priority_score = excluded.priority_score,
          score_grade = excluded.score_grade,
          updated_at = excluded.updated_at
      `
    );

    this.db.run('BEGIN');
    try {
      for (const item of items) {
        statement.run(
          searchRunId,
          item.lead.id,
          item.rankPosition,
          item.lead.qualityScore,
          item.lead.completenessScore,
          item.lead.confidenceScore,
          item.lead.relevanceScore,
          item.lead.priorityScore,
          item.lead.scoreGrade,
          now,
          now
        );
      }
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
  }

  async listLeads(filters: LeadListFilters = {}, pagination: PaginationOptions = {}): Promise<LeadListResult> {
    const page = Math.max(1, pagination.page || 1);
    const pageSize = Math.max(1, Math.min(100, pagination.pageSize || 20));
    const sortBy = this.resolveSortColumn(pagination.sortBy);
    const sortOrder = (pagination.sortOrder || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const { whereSql, params } = this.buildFilterClause(filters);

    const totalRow = this.db.query(
      `SELECT COUNT(DISTINCT c.id) AS total FROM company_profiles cp JOIN companies c ON c.id = cp.company_id ${whereSql}`
    ).get(...params) as { total: number };

    const profileRows = this.db.query(
      `
        SELECT DISTINCT c.id, ${sortBy} AS sort_value
        FROM company_profiles cp
        JOIN companies c ON c.id = cp.company_id
        ${whereSql}
        ORDER BY sort_value ${sortOrder}
        LIMIT ? OFFSET ?
      `
    ).all(...params, pageSize, (page - 1) * pageSize) as Array<{ id: string }>;

    const data = profileRows
      .map((row) => this.findLeadByIdSync(row.id))
      .filter((lead): lead is Lead => Boolean(lead));

    return {
      data,
      total: totalRow.total,
      page,
      pageSize,
    };
  }

  async exportLeads(filters: LeadListFilters = {}): Promise<LeadExportRow[]> {
    const { whereSql, params } = this.buildFilterClause(filters);
    const profileRows = this.db.query(
      `
        SELECT DISTINCT c.id, cp.priority_score AS sort_value
        FROM company_profiles cp
        JOIN companies c ON c.id = cp.company_id
        ${whereSql}
        ORDER BY sort_value DESC
      `
    ).all(...params) as Array<{ id: string }>;

    const leads = profileRows
      .map((row) => this.findLeadByIdSync(row.id))
      .filter((lead): lead is Lead => Boolean(lead));

    return leads.map((lead) => ({
      id: lead.id,
      displayName: lead.displayName,
      status: lead.status,
      country: lead.addresses[0]?.country,
      segment: lead.segment,
      neighborhood: lead.addresses[0]?.neighborhood,
      street: lead.addresses[0]?.street,
      number: lead.addresses[0]?.number,
      city: lead.addresses[0]?.city,
      state: lead.addresses[0]?.state,
      zipCode: lead.addresses[0]?.zipCode,
      primaryPhone: lead.phones[0]?.phoneOriginal,
      primaryEmail: lead.emails[0]?.email,
      primaryWebsite: lead.websites[0]?.websiteUrl,
      priorityScore: lead.priorityScore,
      scoreGrade: lead.scoreGrade,
      createdAt: lead.createdAt.toISOString(),
    }));
  }

  async getDashboard(filters: LeadListFilters = {}): Promise<LeadsDashboard> {
    const { whereSql, params } = this.buildFilterClause(filters);

    const summary = this.db.query(
      `
        SELECT
          COUNT(DISTINCT c.id) AS total_companies,
          COUNT(DISTINCT CASE WHEN c.status = 'enriched' THEN c.id END) AS enriched_companies,
          COUNT(DISTINCT CASE WHEN c.status = 'raw' THEN c.id END) AS raw_companies,
          COUNT(DISTINCT CASE WHEN c.status = 'validated' THEN c.id END) AS validated_companies,
          COUNT(DISTINCT CASE WHEN c.status = 'rejected' THEN c.id END) AS rejected_companies,
          COUNT(DISTINCT CASE WHEN cp.primary_phone IS NOT NULL AND cp.primary_phone != '' THEN c.id END) AS companies_with_phone,
          COUNT(DISTINCT CASE WHEN cp.primary_email IS NOT NULL AND cp.primary_email != '' THEN c.id END) AS companies_with_email,
          COUNT(DISTINCT CASE WHEN cp.primary_website IS NOT NULL AND cp.primary_website != '' THEN c.id END) AS companies_with_website,
          COUNT(DISTINCT CASE WHEN cp.city IS NOT NULL AND cp.city != '' THEN LOWER(cp.city) END) AS unique_cities,
          COUNT(DISTINCT CASE WHEN cp.state IS NOT NULL AND cp.state != '' THEN LOWER(cp.state) END) AS unique_states,
          ROUND(COALESCE(AVG(c.priority_score), 0), 1) AS average_priority_score,
          ROUND(COALESCE(AVG(c.confidence_score), 0), 1) AS average_confidence_score
        FROM company_profiles cp
        JOIN companies c ON c.id = cp.company_id
        ${whereSql}
      `
    ).get(...params) as {
      total_companies: number;
      enriched_companies: number;
      raw_companies: number;
      validated_companies: number;
      rejected_companies: number;
      companies_with_phone: number;
      companies_with_email: number;
      companies_with_website: number;
      unique_cities: number;
      unique_states: number;
      average_priority_score: number;
      average_confidence_score: number;
    };

    return {
      summary: {
        totalCompanies: summary.total_companies || 0,
        enrichedCompanies: summary.enriched_companies || 0,
        rawCompanies: summary.raw_companies || 0,
        validatedCompanies: summary.validated_companies || 0,
        rejectedCompanies: summary.rejected_companies || 0,
        companiesWithPhone: summary.companies_with_phone || 0,
        companiesWithEmail: summary.companies_with_email || 0,
        companiesWithWebsite: summary.companies_with_website || 0,
        uniqueCities: summary.unique_cities || 0,
        uniqueStates: summary.unique_states || 0,
        averagePriorityScore: summary.average_priority_score || 0,
        averageConfidenceScore: summary.average_confidence_score || 0,
      },
      statusBuckets: this.queryBuckets(
        `SELECT c.status AS label, COUNT(DISTINCT c.id) AS value FROM company_profiles cp JOIN companies c ON c.id = cp.company_id ${whereSql} GROUP BY c.status ORDER BY value DESC`,
        params
      ),
      scoreGradeBuckets: this.queryBuckets(
        `SELECT cp.score_grade AS label, COUNT(DISTINCT c.id) AS value FROM company_profiles cp JOIN companies c ON c.id = cp.company_id ${whereSql} GROUP BY cp.score_grade ORDER BY cp.score_grade ASC`,
        params
      ),
      topSegments: this.queryBuckets(
        `SELECT COALESCE(c.segment, 'Sem segmento') AS label, COUNT(DISTINCT c.id) AS value FROM company_profiles cp JOIN companies c ON c.id = cp.company_id ${whereSql} GROUP BY COALESCE(c.segment, 'Sem segmento') ORDER BY value DESC LIMIT 8`,
        params
      ),
      topStates: this.queryBuckets(
        `SELECT COALESCE(cp.state, 'Sem estado') AS label, COUNT(DISTINCT c.id) AS value FROM company_profiles cp JOIN companies c ON c.id = cp.company_id ${whereSql} GROUP BY COALESCE(cp.state, 'Sem estado') ORDER BY value DESC LIMIT 8`,
        params
      ),
      topCities: this.queryBuckets(
        `SELECT COALESCE(cp.city, 'Sem cidade') AS label, COUNT(DISTINCT c.id) AS value FROM company_profiles cp JOIN companies c ON c.id = cp.company_id ${whereSql} GROUP BY COALESCE(cp.city, 'Sem cidade') ORDER BY value DESC LIMIT 8`,
        params
      ),
      recentSearchRuns: await this.listSearchRuns(8),
    };
  }

  async getCampaignAudienceOptions(
    filters: Pick<CampaignAudienceFilters, 'segment' | 'segments' | 'country' | 'state' | 'city'> = {}
  ): Promise<CampaignAudienceOptions> {
    const segmentFilter = this.normalizeCampaignSegments(filters);
    const segmentClause = this.buildCaseInsensitiveInClause('c.segment', segmentFilter);

    return {
      segments: this.queryDistinctValues(
        `
          SELECT DISTINCT c.segment AS value
          FROM companies c
          WHERE c.segment IS NOT NULL AND c.segment != ''
          ORDER BY c.segment ASC
        `
      ),
      countries: this.queryDistinctValues(
        `
          SELECT DISTINCT cp.country AS value
          FROM company_profiles cp
          JOIN companies c ON c.id = cp.company_id
          WHERE cp.country IS NOT NULL AND cp.country != ''
            ${segmentClause.sql ? `AND ${segmentClause.sql}` : ''}
          ORDER BY cp.country ASC
        `,
        [...segmentClause.params]
      ),
      states: this.queryDistinctValues(
        `
          SELECT DISTINCT cp.state AS value
          FROM company_profiles cp
          JOIN companies c ON c.id = cp.company_id
          WHERE cp.state IS NOT NULL AND cp.state != ''
            ${filters.country ? 'AND LOWER(cp.country) = LOWER(?)' : ''}
            ${segmentClause.sql ? `AND ${segmentClause.sql}` : ''}
          ORDER BY cp.state ASC
        `,
        [
          ...(filters.country ? [filters.country] : []),
          ...segmentClause.params,
        ]
      ),
      cities: this.queryDistinctValues(
        `
          SELECT DISTINCT cp.city AS value
          FROM company_profiles cp
          JOIN companies c ON c.id = cp.company_id
          WHERE cp.city IS NOT NULL AND cp.city != ''
            ${filters.country ? 'AND LOWER(cp.country) = LOWER(?)' : ''}
            ${filters.state ? 'AND LOWER(cp.state) = LOWER(?)' : ''}
            ${segmentClause.sql ? `AND ${segmentClause.sql}` : ''}
          ORDER BY cp.city ASC
        `,
        [
          ...(filters.country ? [filters.country] : []),
          ...(filters.state ? [filters.state] : []),
          ...segmentClause.params,
        ]
      ),
      neighborhoods: this.queryDistinctValues(
        `
          SELECT DISTINCT cp.neighborhood AS value
          FROM company_profiles cp
          JOIN companies c ON c.id = cp.company_id
          WHERE cp.neighborhood IS NOT NULL AND cp.neighborhood != ''
            ${filters.country ? 'AND LOWER(cp.country) = LOWER(?)' : ''}
            ${filters.state ? 'AND LOWER(cp.state) = LOWER(?)' : ''}
            ${filters.city ? 'AND LOWER(cp.city) = LOWER(?)' : ''}
            ${segmentClause.sql ? `AND ${segmentClause.sql}` : ''}
          ORDER BY cp.neighborhood ASC
        `,
        [
          ...(filters.country ? [filters.country] : []),
          ...(filters.state ? [filters.state] : []),
          ...(filters.city ? [filters.city] : []),
          ...segmentClause.params,
        ]
      ),
      channels: ['whatsapp'],
      templateVariables: this.campaignTemplateVariables(),
      filterCatalog: [
        { key: 'segment', label: 'Categoria', description: 'Segmento salvo da empresa.' },
        { key: 'country', label: 'País', description: 'País principal consolidado da empresa.' },
        { key: 'state', label: 'Estado', description: 'UF da empresa consolidada.' },
        { key: 'city', label: 'Cidade', description: 'Cidade principal do lead.' },
        { key: 'neighborhood', label: 'Bairro', description: 'Bairro principal do endereço salvo.' },
        { key: 'hasWebsite', label: 'Com website', description: 'Mantém somente empresas com website salvo.' },
        { key: 'hasEmail', label: 'Com email', description: 'Mantém somente empresas com email salvo.' },
        { key: 'hasWhatsApp', label: 'Com WhatsApp', description: 'Mantém somente números válidos e prontos para envio no WhatsApp.' },
      ],
    };
  }

  async previewCampaign(filters: CampaignAudienceFilters, templateBody: string): Promise<CampaignPreview> {
    const audience = await this.resolveCampaignAudience(filters, templateBody, { limit: 5 });

    return {
      matchedLeadsCount: audience.matchedLeadsCount,
      audienceCount: audience.sendableAudienceCount,
      blockedAudienceCount: audience.blockedAudienceCount,
      sampleLeads: audience.recipients
        .map((recipient) => this.findLeadByIdSync(recipient.leadId))
        .filter((lead): lead is Lead => Boolean(lead)),
      sampleMessages: audience.recipients.map((recipient) => this.toCampaignPreviewMessage(recipient)),
      availableVariables: this.campaignTemplateVariables(),
    };
  }

  async resolveCampaignAudience(
    filters: CampaignAudienceFilters,
    templateBody: string,
    options: { limit?: number } = {}
  ): Promise<CampaignAudienceSnapshot> {
    const leadFilters = this.mapCampaignFiltersToLeadFilters(filters);
    const matchedResult = await this.listLeads(leadFilters, {
      page: 1,
      pageSize: 1,
      sortBy: 'priorityScore',
      sortOrder: 'desc',
    });
    const sendableResult = await this.listLeads(
      {
        ...leadFilters,
        hasPhone: true,
        hasWhatsApp: true,
      },
      {
        page: 1,
        pageSize: Math.max(1, Math.min(100, options.limit || 5)),
        sortBy: 'priorityScore',
        sortOrder: 'desc',
      }
    );

    const recipients = sendableResult.data
      .map((lead) => this.toCampaignRecipient(lead, templateBody))
      .filter((recipient): recipient is CampaignRecipient => Boolean(recipient));

    return {
      matchedLeadsCount: matchedResult.total,
      sendableAudienceCount: sendableResult.total,
      blockedAudienceCount: Math.max(matchedResult.total - sendableResult.total, 0),
      recipients,
    };
  }

  async createCampaignDispatchLog(input: CreateCampaignDispatchLogInput): Promise<{ id: string; createdAt: Date }> {
    const now = new Date();
    const dispatchId = randomUUID();

    this.db.run(
      `
        INSERT INTO campaign_dispatches (
          id, name, channel, campaign_key, status, filters_json, template_json, delay_ms, send_limit,
          matched_count, sendable_count, duplicate_suppressed_count, target_count,
          processed_count, sent_count, failed_count, last_error,
          created_at, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        dispatchId,
        input.name || null,
        input.channel,
        input.campaignKey,
        'queued',
        JSON.stringify(input.filters),
        JSON.stringify(input.template),
        input.delayMs,
        input.sendLimit,
        input.matchedLeadsCount,
        input.sendableAudienceCount,
        input.duplicateSuppressedCount,
        input.targetCount,
        0,
        0,
        0,
        null,
        now.toISOString(),
        now.toISOString(),
      ]
    );

    return {
      id: dispatchId,
      createdAt: now,
    };
  }

  async recordCampaignDispatchItem(input: CampaignDispatchLogItemInput): Promise<void> {
    this.db.run(
      `
        INSERT INTO campaign_dispatch_items (
          id, dispatch_id, company_id, destination, whatsapp_jid, rendered_body,
          image_url, status, message_id, error_message, created_at, sent_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        randomUUID(),
        input.dispatchId,
        input.leadId,
        input.destination,
        input.whatsappJid,
        input.renderedBody,
        input.imageUrl || null,
        input.status,
        input.messageId || null,
        input.error || null,
        new Date().toISOString(),
        input.sentAt?.toISOString() || null,
      ]
    );
  }

  async updateCampaignDispatchLog(input: {
    dispatchId: string;
    status: CampaignDispatchStatus;
    processedCount: number;
    sentCount: number;
    failedCount: number;
    lastError?: string;
    startedAt?: Date;
    finishedAt?: Date;
  }): Promise<void> {
    this.db.run(
      `
        UPDATE campaign_dispatches
        SET
          status = ?,
          processed_count = ?,
          sent_count = ?,
          failed_count = ?,
          last_error = ?,
          started_at = COALESCE(?, started_at),
          finished_at = ?
        WHERE id = ?
      `,
      [
        input.status,
        input.processedCount,
        input.sentCount,
        input.failedCount,
        input.lastError || null,
        input.startedAt?.toISOString() || null,
        input.finishedAt?.toISOString() || null,
        input.dispatchId,
      ]
    );
  }

  async findCampaignDispatchById(dispatchId: string): Promise<CampaignDispatchDetails | null> {
    const row = this.db.query('SELECT * FROM campaign_dispatches WHERE id = ? LIMIT 1').get(dispatchId) as CampaignDispatchRow | null;
    if (!row) {
      return null;
    }

    const items = this.db.query(
      `
        SELECT
          cdi.dispatch_id,
          cdi.company_id,
          cdi.destination,
          cdi.whatsapp_jid,
          cdi.rendered_body,
          cdi.image_url,
          cdi.status,
          cdi.message_id,
          cdi.error_message,
          cdi.sent_at
        FROM campaign_dispatch_items cdi
        WHERE cdi.dispatch_id = ?
        ORDER BY cdi.created_at DESC
      `
    ).all(dispatchId) as CampaignDispatchItemRow[];

    return this.hydrateCampaignDispatch(row, items);
  }

  async listCampaignDispatches(limit = 10): Promise<CampaignDispatchSummary[]> {
    const rows = this.db.query(
      'SELECT * FROM campaign_dispatches ORDER BY created_at DESC LIMIT ?'
    ).all(limit) as CampaignDispatchRow[];

    return rows.map((row) => this.hydrateCampaignDispatchSummary(row));
  }

  async listPendingCampaignDispatches(): Promise<PendingCampaignDispatch[]> {
    const rows = this.db.query(
      `SELECT * FROM campaign_dispatches WHERE status IN ('queued', 'running') ORDER BY created_at ASC`
    ).all() as CampaignDispatchRow[];

    return rows.map((row) => ({
      dispatchId: row.id,
      name: row.name || undefined,
      channel: row.channel,
      campaignKey: row.campaign_key,
      filters: this.parseJson<CampaignAudienceFilters>(row.filters_json, {}),
      template: (() => {
        const template = this.parseJson<{ body: string; imageUrl?: string | null }>(row.template_json, { body: '' });
        return {
          body: template.body,
          imageUrl: template.imageUrl || undefined,
        };
      })(),
      delayMs: row.delay_ms,
      sendLimit: row.send_limit,
      createdAt: new Date(row.created_at),
    }));
  }

  async deleteCampaignDispatch(dispatchId: string): Promise<void> {
    this.db.run('DELETE FROM campaign_dispatches WHERE id = ?', [dispatchId]);
  }

  async findDuplicateCampaignRecipients(campaignKey: string, leadIds: string[]): Promise<Set<string>> {
    if (!campaignKey || leadIds.length === 0) {
      return new Set<string>();
    }

    const rows = this.db.query(
      `
        SELECT DISTINCT cdi.company_id
        FROM campaign_dispatch_items cdi
        JOIN campaign_dispatches cd ON cd.id = cdi.dispatch_id
        WHERE cd.campaign_key = ?
          AND cdi.status = 'sent'
          AND cdi.company_id IN (${leadIds.map(() => '?').join(', ')})
      `
    ).all(campaignKey, ...leadIds) as Array<{ company_id: string }>;

    return new Set(rows.map((row) => row.company_id));
  }

  async saveCampaignDraft(input: CreateCampaignDraftInput): Promise<CampaignDraft> {
    const preview = await this.previewCampaign(input.filters, input.template.body);
    const now = new Date().toISOString();
    const draft: CampaignDraft = {
      id: randomUUID(),
      name: input.name,
      channel: input.channel,
      status: 'draft',
      filters: input.filters,
      template: {
        body: input.template.body,
        imageUrl: input.template.imageUrl,
        variables: this.campaignTemplateVariables(),
      },
      dispatchSettings: {
        delayMs: this.normalizeCampaignDelayMs(input.dispatchSettings?.delayMs),
      },
      audienceCount: preview.audienceCount,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    };

    this.db.run(
      `
        INSERT INTO campaign_drafts (
          id, name, channel, status, filters_json, template_json, dispatch_settings_json, audience_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        draft.id,
        draft.name,
        draft.channel,
        draft.status,
        JSON.stringify(draft.filters),
        JSON.stringify({
          body: draft.template.body,
          imageUrl: draft.template.imageUrl || null,
          variables: draft.template.variables,
        }),
        JSON.stringify(draft.dispatchSettings || {}),
        draft.audienceCount,
        now,
        now,
      ]
    );

    return draft;
  }

  async listCampaignDrafts(limit = 20): Promise<CampaignDraft[]> {
    const rows = this.db.query(
      'SELECT * FROM campaign_drafts ORDER BY created_at DESC LIMIT ?'
    ).all(limit) as CampaignDraftRow[];

    return rows.map((row) => this.hydrateCampaignDraft(row));
  }

  async findCampaignDraftById(campaignId: string): Promise<CampaignDraft | null> {
    const row = this.db.query('SELECT * FROM campaign_drafts WHERE id = ? LIMIT 1').get(campaignId) as CampaignDraftRow | null;
    return row ? this.hydrateCampaignDraft(row) : null;
  }

  async createSearchRun(input: CreateSearchRunInput): Promise<SearchRun> {
    const searchRun: SearchRun = {
      id: randomUUID(),
      query: input.query,
      location: input.location,
      status: 'running',
      startedAt: new Date(),
      totalFound: 0,
      totalEnriched: 0,
    };

    this.db.run(
      `
        INSERT INTO search_runs (id, query, location, status, started_at, total_found, total_enriched)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      [
        searchRun.id,
        searchRun.query,
        searchRun.location || null,
        searchRun.status,
        searchRun.startedAt.toISOString(),
        0,
        0,
      ]
    );

    return searchRun;
  }

  async finishSearchRun(searchRunId: string, input: FinishSearchRunInput): Promise<void> {
    this.db.run(
      `
        UPDATE search_runs
        SET status = ?, finished_at = ?, total_found = ?, total_enriched = ?
        WHERE id = ?
      `,
      [input.status, new Date().toISOString(), input.totalFound, input.totalEnriched, searchRunId]
    );
  }

  async findSearchRunById(searchRunId: string): Promise<SearchRun | null> {
    const row = this.db.query(
      'SELECT * FROM search_runs WHERE id = ? LIMIT 1'
    ).get(searchRunId) as {
      id: string;
      query: string;
      location: string | null;
      status: SearchRun['status'];
      started_at: string;
      finished_at: string | null;
      total_found: number;
      total_enriched: number;
    } | null;

    if (!row) return null;

    return {
      id: row.id,
      query: row.query,
      location: row.location || undefined,
      status: row.status,
      startedAt: new Date(row.started_at),
      finishedAt: row.finished_at ? new Date(row.finished_at) : undefined,
      totalFound: row.total_found,
      totalEnriched: row.total_enriched,
    };
  }

  async listSearchRuns(limit = 20): Promise<SearchRun[]> {
    const rows = this.db.query(
      `SELECT * FROM search_runs ORDER BY started_at DESC LIMIT ?`
    ).all(limit) as Array<{
      id: string;
      query: string;
      location: string | null;
      status: SearchRun['status'];
      started_at: string;
      finished_at: string | null;
      total_found: number;
      total_enriched: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      query: row.query,
      location: row.location || undefined,
      status: row.status,
      startedAt: new Date(row.started_at),
      finishedAt: row.finished_at ? new Date(row.finished_at) : undefined,
      totalFound: row.total_found,
      totalEnriched: row.total_enriched,
    }));
  }

  private runMigrations(): void {
    this.db.run(
      `
        CREATE TABLE IF NOT EXISTS schema_migrations (
          id TEXT PRIMARY KEY,
          applied_at TEXT NOT NULL
        )
      `
    );

    const appliedRows = this.db.query('SELECT id FROM schema_migrations').all() as Array<{ id: string }>;
    const applied = new Set(appliedRows.map((row) => row.id));

    sqliteMigrations.forEach((migration) => {
      if (applied.has(migration.id)) return;

      this.db.run('BEGIN');
      try {
        migration.statements.forEach((statement) => this.db.run(statement));
        this.db.run(
          'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)',
          [migration.id, new Date().toISOString()]
        );
        this.db.run('COMMIT');
      } catch (error) {
        this.db.run('ROLLBACK');
        throw error;
      }
    });
  }

  private cleanupDanglingSearchRuns(): void {
    this.db.run(
      `
        UPDATE search_runs
        SET status = 'failed',
            finished_at = COALESCE(finished_at, ?)
        WHERE status = 'running'
      `,
      [new Date().toISOString()]
    );
  }

  private cleanupDanglingCampaignDispatches(): void {
    this.db.run(
      `
        UPDATE campaign_dispatches
        SET
          status = 'failed',
          last_error = COALESCE(last_error, 'Dispatch interrompido pelo restart do servidor.'),
          finished_at = COALESCE(finished_at, ?)
        WHERE status IN ('queued', 'running')
      `,
      [new Date().toISOString()]
    );
  }

  private backfillLegacyLeadRecordsIfNeeded(): void {
    const companiesCount = this.db.query('SELECT COUNT(*) AS total FROM companies').get() as { total: number };
    if (companiesCount.total > 0) return;

    const legacyTable = this.db.query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lead_records'"
    ).get() as { name?: string } | null;

    if (!legacyTable?.name) return;

    const legacyCount = this.db.query('SELECT COUNT(*) AS total FROM lead_records').get() as { total: number };
    if (legacyCount.total === 0) return;

    const legacyRows = this.db.query('SELECT * FROM lead_records').all() as LegacyLeadRow[];
    const legacyLeads = this.hydrateLegacyLeads(legacyRows);
    legacyLeads.forEach((lead) => this.persistCanonicalLead(lead, false));
  }

  private backfillSegmentTaxonomy(): void {
    const rows = this.db.query(
      `
        SELECT id, segment, subsegment, keywords_json, description
        FROM companies
        WHERE (segment_taxonomy_id IS NULL OR segment_taxonomy_id = '')
          AND (segment IS NOT NULL OR subsegment IS NOT NULL)
      `
    ).all() as Array<{
      id: string;
      segment: string | null;
      subsegment: string | null;
      keywords_json: string | null;
      description: string | null;
    }>;

    rows.forEach((row) => {
      const normalization = this.segmentNormalizer.normalize({
        segment: row.segment || undefined,
        subsegment: row.subsegment || undefined,
        keywords: this.parseJson<string[]>(row.keywords_json, []),
        description: row.description || undefined,
      }, this.listSegmentTaxonomyAliases());
      const taxonomyId = this.upsertSegmentTaxonomy(normalization);
      this.upsertSegmentAliases(taxonomyId, normalization);

      this.db.run(
        `
          UPDATE companies
          SET segment_original = COALESCE(segment_original, ?),
              segment_canonical = ?,
              subsegment_canonical = ?,
              segment_taxonomy_id = ?,
              segment = ?,
              subsegment = COALESCE(?, subsegment)
          WHERE id = ?
        `,
        [
          normalization.segmentOriginal || row.segment,
          normalization.segmentCanonical || row.segment,
          normalization.subsegmentCanonical || row.subsegment,
          taxonomyId,
          normalization.segmentCanonical || row.segment,
          normalization.subsegmentCanonical || row.subsegment,
          row.id,
        ]
      );

      this.db.run(
        `
          UPDATE company_profiles
          SET segment_original = COALESCE(segment_original, ?),
              segment_canonical = ?,
              subsegment_canonical = ?,
              segment_taxonomy_id = ?,
              segment = ?,
              subsegment = COALESCE(?, subsegment)
          WHERE company_id = ?
        `,
        [
          normalization.segmentOriginal || row.segment,
          normalization.segmentCanonical || row.segment,
          normalization.subsegmentCanonical || row.subsegment,
          taxonomyId,
          normalization.segmentCanonical || row.segment,
          normalization.subsegmentCanonical || row.subsegment,
          row.id,
        ]
      );
    });
  }

  private backfillCompanyPhoneDeliveryFields(): void {
    const rows = this.db.query(
      `
        SELECT
          cp.id,
          cp.company_id,
          cp.phone_raw,
          cp.phone_normalized,
          cp.first_seen_at,
          cp.last_seen_at,
          cp.times_seen,
          cp.is_primary,
          ca.country,
          ca.state,
          ca.zip_code
        FROM company_phones cp
        LEFT JOIN company_addresses ca
          ON ca.company_id = cp.company_id AND ca.is_primary = 1
        ORDER BY cp.company_id ASC, cp.id ASC
      `
    ).all() as Array<{
      id: number;
      company_id: string;
      phone_raw: string;
      phone_normalized: string | null;
      first_seen_at: string;
      last_seen_at: string;
      times_seen: number;
      is_primary: number;
      country: string | null;
      state: string | null;
      zip_code: string | null;
    }>;

    rows.forEach((row) => {
      const normalized = this.phoneNormalizer.normalize(row.phone_raw, {
        country: row.country || undefined,
        state: row.state || undefined,
        zipCode: row.zip_code || undefined,
      });

      if (!normalized) {
        return;
      }

      try {
        this.updateCompanyPhoneRow(row.id, normalized);
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) {
          throw error;
        }

        const duplicateRow = this.db.query(
          `
            SELECT id
            FROM company_phones
            WHERE company_id = ? AND phone_normalized = ? AND id != ?
            LIMIT 1
          `
        ).get(row.company_id, normalized.phoneNormalized || null, row.id) as { id: number } | null;

        if (!duplicateRow) {
          throw error;
        }

        this.mergeBackfilledPhoneRow(duplicateRow.id, row, normalized);
      }
    });
  }

  private resolveLeadMatchSync(candidate: Lead): Lead | null {
    if (candidate.cnpj) {
      const row = this.db.query('SELECT id FROM companies WHERE cnpj = ? LIMIT 1').get(candidate.cnpj) as { id: string } | null;
      if (row) return this.findLeadByIdSync(row.id);
    }

    const domains = candidate.websites.map((website) => website.domain).filter((value): value is string => Boolean(value));
    if (domains.length > 0) {
      const row = this.querySingleCompanyId(
        `SELECT company_id AS id FROM company_websites WHERE domain IN (${domains.map(() => '?').join(', ')}) ORDER BY times_seen DESC LIMIT 1`,
        domains
      );
      if (row) return this.findLeadByIdSync(row.id);
    }

    const phones = candidate.phones.map((phone) => phone.phoneNormalized).filter(Boolean);
    if (phones.length > 0) {
      const row = this.querySingleCompanyId(
        `SELECT company_id AS id FROM company_phones WHERE phone_normalized IN (${phones.map(() => '?').join(', ')}) ORDER BY times_seen DESC LIMIT 1`,
        phones
      );
      if (row) return this.findLeadByIdSync(row.id);
    }

    const exactNameAndLocationMatch = this.findCompanyByExactNameAndLocation(candidate);
    if (exactNameAndLocationMatch) return exactNameAndLocationMatch;

    const primaryAddress = candidate.addresses[0];
    if (candidate.normalizedName && primaryAddress?.city && primaryAddress?.state) {
      const row = this.db.query(
        `
          SELECT company_id AS id
          FROM company_profiles
          WHERE normalized_name = ? AND LOWER(city) = LOWER(?) AND LOWER(state) = LOWER(?)
          LIMIT 1
        `
      ).get(candidate.normalizedName, primaryAddress.city, primaryAddress.state) as { id: string } | null;

      if (row) return this.findLeadByIdSync(row.id);
    }

    const nameMatch = this.findBestCompanyMatchByName(candidate);
    if (nameMatch) return nameMatch;

    return null;
  }

  private findCompanyByExactNameAndLocation(candidate: Lead): Lead | null {
    const primaryAddress = candidate.addresses[0];
    if (!candidate.normalizedName || !primaryAddress) return null;

    const fingerprint = this.addressFingerprint(primaryAddress);
    if (!fingerprint.replace(/\|/g, '')) return null;

    const row = this.db.query(
      `
        SELECT ca.company_id AS id
        FROM company_addresses ca
        INNER JOIN companies c ON c.id = ca.company_id
        WHERE c.normalized_name = ? AND ca.address_fingerprint = ?
        LIMIT 1
      `
    ).get(candidate.normalizedName, fingerprint) as { id: string } | null;

    return row ? this.findLeadByIdSync(row.id) : null;
  }

  private persistCanonicalLead(lead: Lead, recordEvidences = true, manageTransaction = true): void {
    const now = lead.updatedAt.toISOString();
    const firstSeenAt = lead.createdAt.toISOString();
    const lastSeenAt = lead.lastSeenAt.toISOString();

    if (manageTransaction) {
      this.db.run('BEGIN');
    }

    try {
      this.db.run(
        `
          INSERT INTO companies (
            id, external_id, display_name, normalized_name, legal_name, trade_name, description, status,
            segment_original, segment_canonical, subsegment_canonical, segment_taxonomy_id,
            cnpj, segment, subsegment, keywords_json, location_label, service_area, opening_hours_json,
            rating, review_count, source, source_type, source_url, confidence, raw_payload_json,
            quality_score, completeness_score, confidence_score, relevance_score, priority_score,
            score_grade, score_breakdown_json, first_seen_at, last_seen_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            external_id = excluded.external_id,
            display_name = excluded.display_name,
            normalized_name = excluded.normalized_name,
            legal_name = excluded.legal_name,
            trade_name = excluded.trade_name,
            description = excluded.description,
            status = excluded.status,
            segment_original = excluded.segment_original,
            segment_canonical = excluded.segment_canonical,
            subsegment_canonical = excluded.subsegment_canonical,
            segment_taxonomy_id = excluded.segment_taxonomy_id,
            cnpj = COALESCE(excluded.cnpj, companies.cnpj),
            segment = excluded.segment,
            subsegment = excluded.subsegment,
            keywords_json = excluded.keywords_json,
            location_label = excluded.location_label,
            service_area = excluded.service_area,
            opening_hours_json = excluded.opening_hours_json,
            rating = COALESCE(excluded.rating, companies.rating),
            review_count = COALESCE(excluded.review_count, companies.review_count),
            source = excluded.source,
            source_type = excluded.source_type,
            source_url = excluded.source_url,
            confidence = excluded.confidence,
            raw_payload_json = excluded.raw_payload_json,
            quality_score = excluded.quality_score,
            completeness_score = excluded.completeness_score,
            confidence_score = excluded.confidence_score,
            relevance_score = excluded.relevance_score,
            priority_score = excluded.priority_score,
            score_grade = excluded.score_grade,
            score_breakdown_json = excluded.score_breakdown_json,
            last_seen_at = excluded.last_seen_at,
            updated_at = excluded.updated_at
        `,
        [
          lead.id,
          lead.externalId || null,
          lead.displayName,
          lead.normalizedName,
          lead.legalName || null,
          lead.tradeName || null,
          lead.description || null,
          lead.status,
          lead.segmentOriginal || null,
          lead.segmentCanonical || null,
          lead.subsegmentCanonical || null,
          lead.segmentTaxonomyId || null,
          lead.cnpj || null,
          lead.segment || null,
          lead.subsegment || null,
          JSON.stringify(lead.keywords),
          lead.locationLabel || null,
          lead.serviceArea || null,
          JSON.stringify(lead.openingHours),
          lead.rating ?? null,
          lead.reviewCount ?? null,
          lead.source,
          lead.sourceType,
          lead.sourceUrl || null,
          lead.confidence ?? null,
          lead.rawPayload ? JSON.stringify(lead.rawPayload) : null,
          lead.qualityScore,
          lead.completenessScore,
          lead.confidenceScore,
          lead.relevanceScore,
          lead.priorityScore,
          lead.scoreGrade,
          JSON.stringify(lead.scoreBreakdown),
          firstSeenAt,
          lastSeenAt,
          firstSeenAt,
          now,
        ]
      );

      this.resetPrimaryFlags(lead.id);
      this.upsertPhones(lead);
      this.upsertEmails(lead);
      this.upsertWebsites(lead);
      this.upsertAddresses(lead);
      this.upsertSocialProfiles(lead);
      this.upsertCategories(lead);
      this.upsertServices(lead);
      this.upsertSources(lead);
      this.upsertProfile(lead);

      if (recordEvidences) {
        this.upsertAttributeEvidences(lead);
      }

      if (manageTransaction) {
        this.db.run('COMMIT');
      }
    } catch (error) {
      if (manageTransaction) {
        this.db.run('ROLLBACK');
      }
      throw error;
    }
  }

  private resetPrimaryFlags(companyId: string): void {
    [
      'company_phones',
      'company_emails',
      'company_websites',
      'company_addresses',
      'company_social_profiles',
    ].forEach((tableName) => {
      this.db.run(`UPDATE ${tableName} SET is_primary = 0 WHERE company_id = ?`, [companyId]);
    });
  }

  private upsertPhones(lead: Lead): void {
    lead.phones.forEach((phone) => {
      this.db.run(
        `
          INSERT INTO company_phones (
            company_id, phone_raw, phone_normalized, phone_e164, ddi, ddd, country_code, region_code,
            national_number, is_possible, is_valid, phone_type, has_whatsapp, whatsapp_jid, is_sendable,
            is_primary, first_seen_at, last_seen_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, phone_normalized) DO UPDATE SET
            phone_raw = excluded.phone_raw,
            phone_e164 = excluded.phone_e164,
            ddi = excluded.ddi,
            ddd = excluded.ddd,
            country_code = excluded.country_code,
            region_code = excluded.region_code,
            national_number = excluded.national_number,
            is_possible = excluded.is_possible,
            is_valid = excluded.is_valid,
            phone_type = excluded.phone_type,
            has_whatsapp = excluded.has_whatsapp,
            whatsapp_jid = excluded.whatsapp_jid,
            is_sendable = excluded.is_sendable,
            is_primary = excluded.is_primary,
            last_seen_at = excluded.last_seen_at,
            times_seen = company_phones.times_seen + 1
        `,
        [
          lead.id,
          phone.phoneOriginal,
          phone.phoneNormalized || null,
          phone.phoneE164 || null,
          phone.ddi || null,
          phone.ddd || null,
          phone.countryCode || null,
          phone.regionCode || null,
          phone.nationalNumber || null,
          phone.isPossible ? 1 : 0,
          phone.isValid ? 1 : 0,
          phone.phoneType || null,
          phone.hasWhatsApp ? 1 : 0,
          phone.whatsappJid || null,
          phone.isSendable ? 1 : 0,
          phone.isPrimary ? 1 : 0,
          lead.createdAt.toISOString(),
          lead.updatedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private updateCompanyPhoneRow(phoneId: number, phone: Lead['phones'][number]): void {
    this.db.run(
      `
        UPDATE company_phones
        SET
          phone_raw = ?,
          phone_normalized = ?,
          phone_e164 = ?,
          ddi = ?,
          ddd = ?,
          country_code = ?,
          region_code = ?,
          national_number = ?,
          is_possible = ?,
          is_valid = ?,
          phone_type = ?,
          has_whatsapp = ?,
          whatsapp_jid = ?,
          is_sendable = ?
        WHERE id = ?
      `,
      [
        phone.phoneOriginal,
        phone.phoneNormalized || null,
        phone.phoneE164 || null,
        phone.ddi || null,
        phone.ddd || null,
        phone.countryCode || null,
        phone.regionCode || null,
        phone.nationalNumber || null,
        phone.isPossible ? 1 : 0,
        phone.isValid ? 1 : 0,
        phone.phoneType || null,
        phone.hasWhatsApp ? 1 : 0,
        phone.whatsappJid || null,
        phone.isSendable ? 1 : 0,
        phoneId,
      ]
    );
  }

  private mergeBackfilledPhoneRow(
    targetPhoneId: number,
    sourceRow: {
      id: number;
      company_id: string;
      phone_raw: string;
      phone_normalized: string | null;
      first_seen_at: string;
      last_seen_at: string;
      times_seen: number;
      is_primary: number;
    },
    normalized: Lead['phones'][number]
  ): void {
    this.db.run(
      `
        UPDATE company_phones
        SET
          phone_raw = ?,
          phone_normalized = ?,
          phone_e164 = ?,
          ddi = ?,
          ddd = ?,
          country_code = ?,
          region_code = ?,
          national_number = ?,
          is_possible = ?,
          is_valid = ?,
          phone_type = ?,
          has_whatsapp = ?,
          whatsapp_jid = ?,
          is_sendable = ?,
          is_primary = CASE WHEN is_primary = 1 OR ? = 1 THEN 1 ELSE 0 END,
          last_seen_at = CASE
            WHEN last_seen_at > ? THEN last_seen_at
            ELSE ?
          END,
          times_seen = times_seen + ?
        WHERE id = ?
      `,
      [
        normalized.phoneOriginal,
        normalized.phoneNormalized || null,
        normalized.phoneE164 || null,
        normalized.ddi || null,
        normalized.ddd || null,
        normalized.countryCode || null,
        normalized.regionCode || null,
        normalized.nationalNumber || null,
        normalized.isPossible ? 1 : 0,
        normalized.isValid ? 1 : 0,
        normalized.phoneType || null,
        normalized.hasWhatsApp ? 1 : 0,
        normalized.whatsappJid || null,
        normalized.isSendable ? 1 : 0,
        sourceRow.is_primary,
        sourceRow.last_seen_at,
        sourceRow.last_seen_at,
        Math.max(sourceRow.times_seen, 1),
        targetPhoneId,
      ]
    );

    this.db.run('DELETE FROM company_phones WHERE id = ?', [sourceRow.id]);
  }

  private upsertEmails(lead: Lead): void {
    lead.emails.forEach((email) => {
      this.db.run(
        `
          INSERT INTO company_emails (
            company_id, email_raw, email_normalized, domain, is_valid, is_primary, first_seen_at, last_seen_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, email_normalized) DO UPDATE SET
            email_raw = excluded.email_raw,
            domain = excluded.domain,
            is_valid = excluded.is_valid,
            is_primary = excluded.is_primary,
            last_seen_at = excluded.last_seen_at,
            times_seen = company_emails.times_seen + 1
        `,
        [
          lead.id,
          email.email,
          email.email,
          email.emailDomain || null,
          email.isValid ? 1 : 0,
          email.isPrimary ? 1 : 0,
          lead.createdAt.toISOString(),
          lead.updatedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private upsertWebsites(lead: Lead): void {
    lead.websites.forEach((website) => {
      const identityKey = this.websiteIdentityKey(website.domain, website.websiteUrl);
      this.db.run(
        `
          INSERT INTO company_websites (
            company_id, website_url_raw, domain, website_identity_key, is_primary, first_seen_at, last_seen_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, website_identity_key) DO UPDATE SET
            website_url_raw = excluded.website_url_raw,
            domain = excluded.domain,
            is_primary = excluded.is_primary,
            last_seen_at = excluded.last_seen_at,
            times_seen = company_websites.times_seen + 1
        `,
        [
          lead.id,
          website.websiteUrl,
          website.domain || null,
          identityKey,
          website.isPrimary ? 1 : 0,
          lead.createdAt.toISOString(),
          lead.updatedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private upsertAddresses(lead: Lead): void {
    lead.addresses.forEach((address) => {
      const fingerprint = this.addressFingerprint(address);
      this.db.run(
        `
          INSERT INTO company_addresses (
            company_id, country, state, city, neighborhood, street, number, zip_code,
            formatted_address, address_fingerprint, is_primary, first_seen_at, last_seen_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, address_fingerprint) DO UPDATE SET
            country = excluded.country,
            state = excluded.state,
            city = excluded.city,
            neighborhood = excluded.neighborhood,
            street = excluded.street,
            number = excluded.number,
            zip_code = excluded.zip_code,
            formatted_address = excluded.formatted_address,
            is_primary = excluded.is_primary,
            last_seen_at = excluded.last_seen_at,
            times_seen = company_addresses.times_seen + 1
        `,
        [
          lead.id,
          address.country || null,
          address.state || null,
          address.city || null,
          address.neighborhood || null,
          address.street || null,
          address.number || null,
          address.zipCode || null,
          address.formattedAddress || null,
          fingerprint,
          address.isPrimary ? 1 : 0,
          lead.createdAt.toISOString(),
          lead.updatedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private upsertSocialProfiles(lead: Lead): void {
    lead.socialProfiles.forEach((profile) => {
      this.db.run(
        `
          INSERT INTO company_social_profiles (
            company_id, platform, url, handle, is_primary, first_seen_at, last_seen_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, platform, url) DO UPDATE SET
            handle = excluded.handle,
            is_primary = excluded.is_primary,
            last_seen_at = excluded.last_seen_at,
            times_seen = company_social_profiles.times_seen + 1
        `,
        [
          lead.id,
          profile.platform,
          profile.url,
          profile.handle || null,
          profile.isPrimary ? 1 : 0,
          lead.createdAt.toISOString(),
          lead.updatedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private upsertCategories(lead: Lead): void {
    if (!lead.segment) return;

    this.db.run(
      `
        INSERT INTO company_categories (
          company_id, segment, subsegment, first_seen_at, last_seen_at, times_seen
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(company_id, segment, subsegment) DO UPDATE SET
          last_seen_at = excluded.last_seen_at,
          times_seen = company_categories.times_seen + 1
      `,
      [
        lead.id,
        lead.segment,
        lead.subsegment || null,
        lead.createdAt.toISOString(),
        lead.updatedAt.toISOString(),
        1,
      ]
    );
  }

  private upsertServices(lead: Lead): void {
    lead.services.forEach((service) => {
      const normalizedService = this.normalizeText(service);
      this.db.run(
        `
          INSERT INTO company_services (
            company_id, service_name, service_normalized, first_seen_at, last_seen_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, service_normalized) DO UPDATE SET
            service_name = excluded.service_name,
            last_seen_at = excluded.last_seen_at,
            times_seen = company_services.times_seen + 1
        `,
        [
          lead.id,
          service,
          normalizedService,
          lead.createdAt.toISOString(),
          lead.updatedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private upsertSources(lead: Lead): void {
    lead.sources.forEach((source) => {
      this.db.run(
        `
          INSERT INTO company_sources (
            company_id, source_type, source_name, source_url, evidence, confidence, observed_at, times_seen
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(company_id, source_type, source_name, source_url, evidence) DO UPDATE SET
            confidence = COALESCE(excluded.confidence, company_sources.confidence),
            observed_at = excluded.observed_at,
            times_seen = company_sources.times_seen + 1
        `,
        [
          lead.id,
          source.sourceType,
          source.sourceName,
          source.sourceUrl || null,
          source.evidence || null,
          source.confidence ?? null,
          source.observedAt.toISOString(),
          1,
        ]
      );
    });
  }

  private upsertProfile(lead: Lead): void {
    const primaryAddress = lead.addresses[0];
    const searchDocument = [
      lead.displayName,
      lead.description,
      lead.segmentOriginal,
      lead.segmentCanonical,
      lead.segment,
      lead.subsegment,
      lead.keywords.join(' '),
      lead.services.join(' '),
      primaryAddress?.formattedAddress,
      primaryAddress?.country,
      primaryAddress?.state,
      primaryAddress?.city,
      primaryAddress?.neighborhood,
      primaryAddress?.street,
      primaryAddress?.number,
      primaryAddress?.zipCode,
    ].filter(Boolean).join(' ');

    this.db.run(
      `
        INSERT INTO company_profiles (
          company_id, display_name, normalized_name, status, segment_original, segment_canonical, subsegment_canonical, segment_taxonomy_id, segment, subsegment, country, state, city,
          neighborhood, street, number, zip_code, primary_phone, primary_email, primary_website,
          phones_count, emails_count, websites_count, addresses_count, priority_score, score_grade,
          search_document, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(company_id) DO UPDATE SET
          display_name = excluded.display_name,
          normalized_name = excluded.normalized_name,
          status = excluded.status,
          segment_original = excluded.segment_original,
          segment_canonical = excluded.segment_canonical,
          subsegment_canonical = excluded.subsegment_canonical,
          segment_taxonomy_id = excluded.segment_taxonomy_id,
          segment = excluded.segment,
          subsegment = excluded.subsegment,
          country = excluded.country,
          state = excluded.state,
          city = excluded.city,
          neighborhood = excluded.neighborhood,
          street = excluded.street,
          number = excluded.number,
          zip_code = excluded.zip_code,
          primary_phone = excluded.primary_phone,
          primary_email = excluded.primary_email,
          primary_website = excluded.primary_website,
          phones_count = excluded.phones_count,
          emails_count = excluded.emails_count,
          websites_count = excluded.websites_count,
          addresses_count = excluded.addresses_count,
          priority_score = excluded.priority_score,
          score_grade = excluded.score_grade,
          search_document = excluded.search_document,
          updated_at = excluded.updated_at
      `,
      [
        lead.id,
        lead.displayName,
        lead.normalizedName,
        lead.status,
        lead.segmentOriginal || null,
        lead.segmentCanonical || null,
        lead.subsegmentCanonical || null,
        lead.segmentTaxonomyId || null,
        lead.segment || null,
        lead.subsegment || null,
        primaryAddress?.country || null,
        primaryAddress?.state || null,
        primaryAddress?.city || null,
        primaryAddress?.neighborhood || null,
        primaryAddress?.street || null,
        primaryAddress?.number || null,
        primaryAddress?.zipCode || null,
        lead.phones[0]?.phoneOriginal || null,
        lead.emails[0]?.email || null,
        lead.websites[0]?.websiteUrl || null,
        lead.phones.length,
        lead.emails.length,
        lead.websites.length,
        lead.addresses.length,
        lead.priorityScore,
        lead.scoreGrade,
        searchDocument,
        lead.updatedAt.toISOString(),
      ]
    );
  }

  private upsertAttributeEvidences(lead: Lead): void {
    if (!lead.searchRunId || lead.sources.length === 0) return;

    const attributeRecords = [
      ...lead.phones.map((phone) => ({ type: 'phone', key: phone.phoneNormalized || phone.phoneOriginal, value: phone.phoneOriginal })),
      ...lead.emails.map((email) => ({ type: 'email', key: email.email, value: email.email })),
      ...lead.websites.map((website) => ({ type: 'website', key: this.websiteIdentityKey(website.domain, website.websiteUrl), value: website.websiteUrl })),
      ...lead.addresses.map((address) => ({ type: 'address', key: this.addressFingerprint(address), value: address.formattedAddress || `${address.street || ''} ${address.number || ''}`.trim() })),
      ...lead.services.map((service) => ({ type: 'service', key: this.normalizeText(service), value: service })),
    ];

    attributeRecords.forEach((attribute) => {
      lead.sources.forEach((source) => {
        this.db.run(
          `
            INSERT OR IGNORE INTO attribute_evidences (
              company_id, search_run_id, attribute_type, attribute_key, attribute_value,
              source_name, source_url, evidence, confidence, observed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            lead.id,
            lead.searchRunId || null,
            attribute.type,
            attribute.key,
            attribute.value || null,
            source.sourceName,
            source.sourceUrl || null,
            source.evidence || null,
            source.confidence ?? null,
            source.observedAt.toISOString(),
          ]
        );
      });
    });
  }

  private findLeadByIdSync(leadId: string): Lead | null {
    const companyRow = this.db.query('SELECT * FROM companies WHERE id = ?').get(leadId) as CompanyRow | null;
    if (!companyRow) return null;
    return this.hydrateCompanies([companyRow])[0] || null;
  }

  private hydrateCompanies(rows: CompanyRow[]): Lead[] {
    if (rows.length === 0) return [];

    const companyIds = rows.map((row) => row.id);
    const phoneMap = this.groupByCompanyId(this.queryRelation('company_phones', companyIds, 'ORDER BY is_primary DESC, id ASC'));
    const emailMap = this.groupByCompanyId(this.queryRelation('company_emails', companyIds, 'ORDER BY is_primary DESC, id ASC'));
    const websiteMap = this.groupByCompanyId(this.queryRelation('company_websites', companyIds, 'ORDER BY is_primary DESC, id ASC'));
    const addressMap = this.groupByCompanyId(this.queryRelation('company_addresses', companyIds, 'ORDER BY is_primary DESC, id ASC'));
    const socialMap = this.groupByCompanyId(this.queryRelation('company_social_profiles', companyIds, 'ORDER BY is_primary DESC, id ASC'));
    const sourceMap = this.groupByCompanyId(this.queryRelation('company_sources', companyIds, 'ORDER BY observed_at DESC, id DESC'));

    return rows.map((row) => ({
      id: row.id,
      externalId: row.external_id || undefined,
      displayName: row.display_name,
      normalizedName: row.normalized_name,
      legalName: row.legal_name || undefined,
      tradeName: row.trade_name || undefined,
      description: row.description || '',
      status: row.status,
      segmentOriginal: row.segment_original || undefined,
      segmentCanonical: row.segment_canonical || undefined,
      subsegmentCanonical: row.subsegment_canonical || undefined,
      segmentTaxonomyId: row.segment_taxonomy_id || undefined,
      segment: row.segment || undefined,
      subsegment: row.subsegment || undefined,
      keywords: this.parseJson<string[]>(row.keywords_json, []),
      dedupeKey: this.buildCanonicalDedupeKey(row.id),
      locationLabel: row.location_label || undefined,
      phones: (phoneMap.get(row.id) || []).map((phone) => ({
        phoneOriginal: phone.phone_raw,
        phoneNormalized: phone.phone_normalized || '',
        phoneE164: phone.phone_e164 || undefined,
        ddi: phone.ddi || '55',
        ddd: phone.ddd || undefined,
        countryCode: phone.country_code || undefined,
        regionCode: phone.region_code || undefined,
        nationalNumber: phone.national_number || undefined,
        isPossible: Boolean(phone.is_possible),
        isValid: Boolean(phone.is_valid),
        phoneType: phone.phone_type || undefined,
        hasWhatsApp: Boolean(phone.has_whatsapp),
        whatsappJid: phone.whatsapp_jid || undefined,
        isSendable: Boolean(phone.is_sendable),
        isPrimary: Boolean(phone.is_primary),
      })),
      emails: (emailMap.get(row.id) || []).map((email) => ({
        email: email.email_raw,
        emailDomain: email.domain || undefined,
        isValid: Boolean(email.is_valid),
        isPrimary: Boolean(email.is_primary),
      })),
      websites: (websiteMap.get(row.id) || []).map((website) => ({
        websiteUrl: website.website_url_raw,
        domain: website.domain || undefined,
        isPrimary: Boolean(website.is_primary),
      })),
      addresses: (addressMap.get(row.id) || []).map((address) => ({
        country: address.country || undefined,
        state: address.state || undefined,
        city: address.city || undefined,
        neighborhood: address.neighborhood || undefined,
        street: address.street || undefined,
        number: address.number || undefined,
        zipCode: address.zip_code || undefined,
        formattedAddress: address.formatted_address || undefined,
        isPrimary: Boolean(address.is_primary),
      })),
      socialProfiles: (socialMap.get(row.id) || []).map((profile) => ({
        platform: profile.platform,
        url: profile.url,
        handle: profile.handle || undefined,
        isPrimary: Boolean(profile.is_primary),
      })),
      services: this.queryServices(row.id),
      serviceArea: row.service_area || undefined,
      openingHours: this.parseJson<string[]>(row.opening_hours_json, []),
      cnpj: row.cnpj || undefined,
      rating: row.rating ?? undefined,
      reviewCount: row.review_count ?? undefined,
      source: row.source,
      sourceType: row.source_type,
      sourceUrl: row.source_url || undefined,
      confidence: row.confidence ?? undefined,
      sources: (sourceMap.get(row.id) || []).map((source) => ({
        sourceType: source.source_type,
        sourceName: source.source_name,
        sourceUrl: source.source_url || undefined,
        evidence: source.evidence || undefined,
        confidence: source.confidence ?? undefined,
        observedAt: new Date(source.observed_at),
      })),
      lastSeenAt: new Date(row.last_seen_at),
      rawPayload: this.parseJson(row.raw_payload_json, undefined),
      qualityScore: row.quality_score,
      completenessScore: row.completeness_score,
      confidenceScore: row.confidence_score,
      relevanceScore: row.relevance_score,
      priorityScore: row.priority_score,
      scoreGrade: row.score_grade,
      scoreBreakdown: this.parseJson(row.score_breakdown_json, {}),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      collectedAt: new Date(row.updated_at),
    }));
  }

  private buildFilterClause(filters: LeadListFilters): { whereSql: string; params: Array<string | number> } {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters.q) {
      const searchTerm = `%${filters.q}%`;
      clauses.push('(cp.display_name LIKE ? OR cp.normalized_name LIKE ? OR cp.search_document LIKE ?)');
      params.push(searchTerm, searchTerm, searchTerm);
    }

    if (filters.country) {
      clauses.push('LOWER(cp.country) = LOWER(?)');
      params.push(filters.country);
    }

    if (filters.neighborhood) {
      clauses.push('LOWER(cp.neighborhood) = LOWER(?)');
      params.push(filters.neighborhood);
    }

    if (filters.city) {
      clauses.push('LOWER(cp.city) = LOWER(?)');
      params.push(filters.city);
    }

    if (filters.state) {
      clauses.push('LOWER(cp.state) = LOWER(?)');
      params.push(filters.state);
    }

    if (filters.zipCode) {
      clauses.push('cp.zip_code = ?');
      params.push(filters.zipCode.replace(/\D/g, ''));
    }

    const segmentClause = this.buildCaseInsensitiveInClause('c.segment', this.normalizeLeadSegments(filters));
    if (segmentClause.sql) {
      clauses.push(segmentClause.sql);
      params.push(...segmentClause.params);
    }

    if (filters.status) {
      clauses.push('c.status = ?');
      params.push(filters.status);
    }

    if (typeof filters.hasPhone === 'boolean') {
      clauses.push(`cp.phones_count ${filters.hasPhone ? '>' : '='} 0`);
    }

    if (typeof filters.hasWhatsApp === 'boolean') {
      clauses.push(
        filters.hasWhatsApp
          ? `EXISTS (
              SELECT 1
              FROM company_phones cpw
              WHERE cpw.company_id = c.id AND cpw.is_sendable = 1
            )`
          : `NOT EXISTS (
              SELECT 1
              FROM company_phones cpw
              WHERE cpw.company_id = c.id AND cpw.is_sendable = 1
            )`
      );
    }

    if (typeof filters.hasEmail === 'boolean') {
      clauses.push(`cp.emails_count ${filters.hasEmail ? '>' : '='} 0`);
    }

    if (typeof filters.hasWebsite === 'boolean') {
      clauses.push(`cp.websites_count ${filters.hasWebsite ? '>' : '='} 0`);
    }

    if (filters.scoreGrade) {
      clauses.push('c.score_grade = ?');
      params.push(filters.scoreGrade);
    }

    if (typeof filters.minPriorityScore === 'number') {
      clauses.push('c.priority_score >= ?');
      params.push(filters.minPriorityScore);
    }

    if (filters.searchRunId) {
      clauses.push('EXISTS (SELECT 1 FROM search_run_results srr WHERE srr.company_id = c.id AND srr.search_run_id = ?)');
      params.push(filters.searchRunId);
    }

    return {
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
      params,
    };
  }

  private resolveSortColumn(sortBy?: PaginationOptions['sortBy']): string {
    switch (sortBy) {
      case 'displayName':
        return 'cp.display_name';
      case 'updatedAt':
        return 'cp.updated_at';
      case 'priorityScore':
        return 'cp.priority_score';
      case 'createdAt':
      default:
        return 'c.created_at';
    }
  }

  private findBestCompanyMatchByName(candidate: Lead): Lead | null {
    const comparableNames = this.buildComparableNames(candidate);
    if (comparableNames.length === 0) return null;

    const candidateCity = this.normalizeComparableText(candidate.addresses[0]?.city);
    const candidateState = this.normalizeComparableText(candidate.addresses[0]?.state);
    const candidateSegment = this.normalizeComparableText(candidate.segment);
    const rows = this.queryPotentialCompanyMatches(comparableNames, candidateCity, candidateState);
    if (rows.length === 0) return null;

    const bestMatch = rows
      .map((row) => {
        const rowCity = this.normalizeComparableText(row.city);
        const rowState = this.normalizeComparableText(row.state);
        const rowSegment = this.normalizeComparableText(row.segment);

        return {
          row,
          nameSimilarity: this.calculateCompanyNameSimilarity(comparableNames, row),
          sameCity: Boolean(candidateCity && rowCity && candidateCity === rowCity),
          sameState: Boolean(candidateState && rowState && candidateState === rowState),
          sameSegment: Boolean(candidateSegment && rowSegment && candidateSegment === rowSegment),
        };
      })
      .sort((left, right) =>
        this.calculateCompanyMatchPriority(right.nameSimilarity, right.sameCity, right.sameState, right.sameSegment)
        - this.calculateCompanyMatchPriority(left.nameSimilarity, left.sameCity, left.sameState, left.sameSegment)
      )[0];

    if (!bestMatch) return null;

    if (bestMatch.nameSimilarity >= 0.99) {
      return this.findLeadByIdSync(bestMatch.row.id);
    }

    if (bestMatch.sameCity && bestMatch.sameState && bestMatch.sameSegment && bestMatch.nameSimilarity >= 0.72) {
      return this.findLeadByIdSync(bestMatch.row.id);
    }

    if (bestMatch.sameCity && bestMatch.sameState && bestMatch.nameSimilarity >= 0.82) {
      return this.findLeadByIdSync(bestMatch.row.id);
    }

    if (bestMatch.sameState && bestMatch.sameSegment && bestMatch.nameSimilarity >= 0.9) {
      return this.findLeadByIdSync(bestMatch.row.id);
    }

    if (rows.length === 1 && bestMatch.nameSimilarity >= 0.94) {
      return this.findLeadByIdSync(bestMatch.row.id);
    }

    return null;
  }

  private buildComparableNames(candidate: Lead): string[] {
    return Array.from(new Set([
      candidate.normalizedName,
      this.normalizeComparableText(candidate.tradeName),
      this.normalizeComparableText(candidate.legalName),
    ].filter(Boolean))) as string[];
  }

  private queryPotentialCompanyMatches(
    comparableNames: string[],
    candidateCity?: string,
    candidateState?: string
  ): Array<{
    id: string;
    normalized_name: string;
    trade_name: string | null;
    legal_name: string | null;
    segment: string | null;
    city: string | null;
    state: string | null;
    updated_at: string | null;
  }> {
    const params: string[] = [];
    const nameClauses: string[] = [];

    if (comparableNames.length > 0) {
      nameClauses.push(`c.normalized_name IN (${comparableNames.map(() => '?').join(', ')})`);
      params.push(...comparableNames);
    }

    const tokenHints = this.extractComparableNameTokens(comparableNames.join(' ')).slice(0, 4);
    if (tokenHints.length > 0) {
      nameClauses.push(tokenHints.map(() => 'c.normalized_name LIKE ?').join(' OR '));
      params.push(...tokenHints.map((token) => `%${token}%`));
    }

    if (nameClauses.length === 0) return [];

    const whereClauses = [`(${nameClauses.map((clause) => `(${clause})`).join(' OR ')})`];

    if (candidateCity && candidateState) {
      whereClauses.push('LOWER(cp.city) = LOWER(?)');
      whereClauses.push('LOWER(cp.state) = LOWER(?)');
      params.push(candidateCity, candidateState);
    } else if (candidateState) {
      whereClauses.push('LOWER(cp.state) = LOWER(?)');
      params.push(candidateState);
    }

    return this.db.query(
      `
        SELECT
          c.id,
          c.normalized_name,
          c.trade_name,
          c.legal_name,
          c.segment,
          cp.city,
          cp.state,
          cp.updated_at
        FROM companies c
        LEFT JOIN company_profiles cp ON cp.company_id = c.id
        WHERE ${whereClauses.join(' AND ')}
        ORDER BY cp.updated_at DESC
        LIMIT 25
      `
    ).all(...params) as Array<{
      id: string;
      normalized_name: string;
      trade_name: string | null;
      legal_name: string | null;
      segment: string | null;
      city: string | null;
      state: string | null;
      updated_at: string | null;
    }>;
  }

  private calculateCompanyNameSimilarity(
    candidateNames: string[],
    row: {
      normalized_name: string;
      trade_name: string | null;
      legal_name: string | null;
    }
  ): number {
    const rowNames = this.buildComparableNamesFromRow(row);
    let bestSimilarity = 0;

    candidateNames.forEach((candidateName) => {
      rowNames.forEach((rowName) => {
        bestSimilarity = Math.max(bestSimilarity, this.calculateNormalizedNameSimilarity(candidateName, rowName));
      });
    });

    return bestSimilarity;
  }

  private calculateCompanyMatchPriority(
    nameSimilarity: number,
    sameCity: boolean,
    sameState: boolean,
    sameSegment: boolean
  ): number {
    return (nameSimilarity * 100)
      + (sameCity ? 12 : 0)
      + (sameState ? 8 : 0)
      + (sameSegment ? 5 : 0);
  }

  private buildComparableNamesFromRow(row: {
    normalized_name: string;
    trade_name: string | null;
    legal_name: string | null;
  }): string[] {
    return Array.from(new Set([
      row.normalized_name,
      this.normalizeComparableText(row.trade_name),
      this.normalizeComparableText(row.legal_name),
    ].filter(Boolean))) as string[];
  }

  private calculateNormalizedNameSimilarity(left: string, right: string): number {
    if (!left || !right) return 0;
    if (left === right) return 1;

    const leftTokens = this.extractComparableNameTokens(left);
    const rightTokens = this.extractComparableNameTokens(right);
    if (leftTokens.length === 0 || rightTokens.length === 0) return 0;

    const leftSet = new Set(leftTokens);
    const rightSet = new Set(rightTokens);
    const sharedCount = Array.from(leftSet).filter((token) => rightSet.has(token)).length;
    if (sharedCount === 0) return 0;

    const shortestTokenCount = Math.min(leftSet.size, rightSet.size);
    const unionCount = new Set([...leftSet, ...rightSet]).size;
    const fullCoverage = sharedCount === shortestTokenCount;
    const oneNameContainsTheOther = left.includes(right) || right.includes(left);

    if (fullCoverage && oneNameContainsTheOther) {
      return 0.96;
    }

    if (fullCoverage) {
      return 0.9;
    }

    return sharedCount / unionCount;
  }

  private extractComparableNameTokens(value: string): string[] {
    const ignoredTokens = new Set([
      'da',
      'de',
      'do',
      'das',
      'dos',
      'e',
      'me',
      'mei',
      'ltda',
      'eireli',
      'sa',
      'empresa',
      'empresas',
      'grupo',
      'servico',
      'servicos',
      'solucao',
      'solucoes',
      'consultoria',
      'consulting',
      'comercio',
      'industria',
      'contabilidade',
      'contabil',
    ]);

    const normalizedValue = this.normalizeComparableText(value);
    if (!normalizedValue) return [];

    const filteredTokens = normalizedValue
      .split(' ')
      .map((token) => token.trim())
      .filter((token) => token.length >= 3 && !ignoredTokens.has(token));

    if (filteredTokens.length > 0) {
      return filteredTokens;
    }

    return normalizedValue.split(' ').filter((token) => token.trim().length >= 3);
  }

  private normalizeComparableText(value?: string | null): string | undefined {
    if (!value) return undefined;

    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || undefined;
  }

  private querySingleCompanyId(query: string, params: Array<string | number>): { id: string } | null {
    return this.db.query(query).get(...params) as { id: string } | null;
  }

  private queryRelation(tableName: string, companyIds: string[], suffix = ''): any[] {
    if (companyIds.length === 0) return [];
    const placeholders = companyIds.map(() => '?').join(', ');
    return this.db.query(`SELECT * FROM ${tableName} WHERE company_id IN (${placeholders}) ${suffix}`).all(...companyIds) as any[];
  }

  private groupByCompanyId(rows: any[]): Map<string, any[]> {
    return rows.reduce((accumulator, row) => {
      const companyId = row.company_id as string;
      if (!accumulator.has(companyId)) {
        accumulator.set(companyId, []);
      }
      accumulator.get(companyId)?.push(row);
      return accumulator;
    }, new Map<string, any[]>());
  }

  private queryServices(companyId: string): string[] {
    const rows = this.db.query(
      'SELECT service_name FROM company_services WHERE company_id = ? ORDER BY service_name IS NULL, service_name'
    ).all(companyId) as Array<{ service_name: string }>;
    return rows.map((row) => row.service_name);
  }

  private queryBuckets(sql: string, params: Array<string | number>): DashboardBucket[] {
    const rows = this.db.query(sql).all(...params) as Array<{ label: string | null; value: number }>;
    return rows.map((row) => ({
      label: row.label || 'Nao informado',
      value: row.value,
    }));
  }

  private queryDistinctValues(sql: string, params: Array<string | number> = []): string[] {
    const rows = this.db.query(sql).all(...params) as Array<{ value: string | null }>;
    const seen = new Set<string>();
    const values: string[] = [];

    rows.forEach((row) => {
      const value = row.value?.trim() || '';
      if (!value) return;
      const key = this.normalizeText(value);
      if (seen.has(key)) return;
      seen.add(key);
      values.push(value);
    });

    return values;
  }

  private hydrateCampaignDraft(row: CampaignDraftRow): CampaignDraft {
    const template = this.parseJson<{
      body: string;
      imageUrl?: string | null;
      variables?: CampaignTemplateVariable[];
    }>(row.template_json, {
      body: '',
      imageUrl: undefined,
      variables: this.campaignTemplateVariables(),
    });
    const dispatchSettings = this.parseJson<{ delayMs?: number }>(row.dispatch_settings_json, {});

    return {
      id: row.id,
      name: row.name,
      channel: row.channel,
      status: row.status,
      filters: this.parseJson<CampaignAudienceFilters>(row.filters_json, {}),
      template: {
        body: template.body,
        imageUrl: template.imageUrl || undefined,
        variables: template.variables || this.campaignTemplateVariables(),
      },
      dispatchSettings: {
        delayMs: this.normalizeCampaignDelayMs(dispatchSettings.delayMs),
      },
      audienceCount: row.audience_count,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private hydrateCampaignDispatchSummary(row: CampaignDispatchRow): CampaignDispatchSummary {
    return {
      dispatchId: row.id,
      name: row.name || undefined,
      channel: row.channel,
      campaignKey: row.campaign_key,
      matchedLeadsCount: row.matched_count,
      sendableAudienceCount: row.sendable_count,
      duplicateSuppressedCount: row.duplicate_suppressed_count,
      audienceCount: row.target_count,
      processedCount: row.processed_count,
      sentCount: row.sent_count,
      failedCount: row.failed_count,
      status: row.status,
      delayMs: row.delay_ms,
      sendLimit: row.send_limit,
      createdAt: new Date(row.created_at),
      startedAt: row.started_at ? new Date(row.started_at) : undefined,
      finishedAt: row.finished_at ? new Date(row.finished_at) : undefined,
      lastError: row.last_error || undefined,
    };
  }

  private hydrateCampaignDispatch(row: CampaignDispatchRow, items: CampaignDispatchItemRow[]): CampaignDispatchDetails {
    const template = this.parseJson<{ body: string; imageUrl?: string | null }>(row.template_json, { body: '' });

    return {
      ...this.hydrateCampaignDispatchSummary(row),
      filters: this.parseJson<CampaignAudienceFilters>(row.filters_json, {}),
      template: {
        body: template.body,
        imageUrl: template.imageUrl || undefined,
      },
      items: items.map((item) => ({
        leadId: item.company_id,
        displayName: this.findLeadByIdSync(item.company_id)?.displayName || 'Lead',
        destination: item.destination,
        phoneE164: item.destination,
        whatsappJid: item.whatsapp_jid,
        renderedBody: item.rendered_body,
        imageUrl: item.image_url || undefined,
        status: item.status,
        messageId: item.message_id || undefined,
        error: item.error_message || undefined,
      })),
    };
  }

  private mapCampaignFiltersToLeadFilters(filters: CampaignAudienceFilters): LeadListFilters {
    const segments = this.normalizeCampaignSegments(filters);

    return {
      segment: segments[0],
      segments: segments.length ? segments : undefined,
      country: filters.country,
      state: filters.state,
      city: filters.city,
      neighborhood: filters.neighborhood,
      hasWebsite: filters.hasWebsite,
      hasEmail: filters.hasEmail,
      hasWhatsApp: filters.hasWhatsApp,
      hasPhone: filters.hasWhatsApp ? true : undefined,
    };
  }

  private listSegmentTaxonomyAliases(): SegmentTaxonomyAliasRecord[] {
    return this.db.query(
      `
        SELECT
          sa.taxonomy_id AS taxonomyId,
          st.canonical_segment AS canonicalSegment,
          st.canonical_subsegment AS canonicalSubsegment,
          sa.normalized_alias AS normalizedAlias,
          sa.alias_kind AS aliasKind
        FROM segment_aliases sa
        INNER JOIN segment_taxonomy st ON st.id = sa.taxonomy_id
      `
    ).all() as SegmentTaxonomyAliasRecord[];
  }

  private upsertSegmentTaxonomy(normalization: {
    segmentCanonical?: string;
    subsegmentCanonical?: string;
  }): string {
    const canonicalSegment = normalization.segmentCanonical || 'Sem categoria';
    const canonicalSubsegment = normalization.subsegmentCanonical || null;
    const normalizedCanonicalSegment = this.segmentNormalizer.normalizeComparableText(canonicalSegment);
    const nicheKey = this.buildSegmentNicheKey(canonicalSegment);
    const now = new Date().toISOString();

    const existing = this.db.query(
      `
        SELECT id
        FROM segment_taxonomy
        WHERE normalized_canonical_segment = ?
        LIMIT 1
      `
    ).get(normalizedCanonicalSegment) as { id: string } | null;

    if (existing) {
      this.db.run(
        `
          UPDATE segment_taxonomy
          SET canonical_segment = ?,
              canonical_subsegment = ?,
              niche_key = ?,
              updated_at = ?
          WHERE id = ?
        `,
        [canonicalSegment, canonicalSubsegment, nicheKey, now, existing.id]
      );
      return existing.id;
    }

    const taxonomyId = randomUUID();
    this.db.run(
      `
        INSERT INTO segment_taxonomy (
          id, canonical_segment, canonical_subsegment, normalized_canonical_segment, niche_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      [taxonomyId, canonicalSegment, canonicalSubsegment, normalizedCanonicalSegment, nicheKey, now, now]
    );
    return taxonomyId;
  }

  private upsertSegmentAliases(
    taxonomyId: string,
    normalization: {
      segmentCanonical?: string;
      aliasesToPersist: string[];
    }
  ): void {
    const now = new Date().toISOString();
    const aliases = Array.from(
      new Set(
        [
          normalization.segmentCanonical,
          ...normalization.aliasesToPersist,
        ]
          .map((value) => String(value || '').trim())
          .filter(Boolean)
      )
    );

    aliases.forEach((aliasText, index) => {
      const normalizedAlias = this.segmentNormalizer.normalizeComparableText(aliasText);
      if (!normalizedAlias) return;

      this.db.run(
        `
          INSERT INTO segment_aliases (
            id, taxonomy_id, alias_text, normalized_alias, alias_kind, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(normalized_alias) DO UPDATE SET
            taxonomy_id = excluded.taxonomy_id,
            alias_text = excluded.alias_text,
            alias_kind = excluded.alias_kind,
            updated_at = excluded.updated_at
        `,
        [
          randomUUID(),
          taxonomyId,
          aliasText,
          normalizedAlias,
          index === 0 ? 'canonical' : 'observed',
          now,
          now,
        ]
      );
    });
  }

  private buildSegmentNicheKey(segment: string): string {
    return this.segmentNormalizer.normalizeComparableText(segment).replace(/\s+/g, '-');
  }

  private campaignTemplateVariables(): CampaignTemplateVariable[] {
    return [
      { key: 'nome_empresa', label: 'Nome da empresa', example: 'Padaria Central' },
      { key: 'nome_fantasia', label: 'Nome fantasia', example: 'Central' },
      { key: 'cidade', label: 'Cidade', example: 'Curitiba' },
      { key: 'estado', label: 'Estado', example: 'PR' },
      { key: 'bairro', label: 'Bairro', example: 'Centro' },
      { key: 'segmento', label: 'Segmento', example: 'Restaurante' },
      { key: 'telefone_principal', label: 'Telefone principal', example: '(41) 99999-0000' },
      { key: 'telefone_e164', label: 'Telefone E.164', example: '+5541999990000' },
      { key: 'website', label: 'Website', example: 'https://empresa.com.br' },
    ];
  }

  private toCampaignRecipient(lead: Lead, templateBody: string): CampaignRecipient | null {
    const sendablePhone = this.selectSendablePhone(lead);
    if (!sendablePhone?.whatsappJid || !sendablePhone.phoneE164) {
      return null;
    }

    return {
      leadId: lead.id,
      displayName: lead.displayName,
      destination: sendablePhone.phoneE164,
      phoneE164: sendablePhone.phoneE164,
      whatsappJid: sendablePhone.whatsappJid,
      renderedBody: this.renderCampaignTemplate(templateBody, lead),
      imageUrl: undefined,
    };
  }

  private toCampaignPreviewMessage(recipient: CampaignRecipient): CampaignPreviewMessage {
    return {
      leadId: recipient.leadId,
      displayName: recipient.displayName,
      destination: recipient.destination,
      phoneE164: recipient.phoneE164,
      whatsappJid: recipient.whatsappJid,
      isSendable: true,
      renderedBody: recipient.renderedBody,
    };
  }

  private renderCampaignTemplate(templateBody: string, lead: Lead): string {
    const primaryAddress = lead.addresses[0];
    const primaryPhone = this.selectSendablePhone(lead) || lead.phones[0];
    const variables: Record<string, string> = {
      nome_empresa: lead.displayName,
      nome_fantasia: lead.tradeName || lead.displayName,
      cidade: primaryAddress?.city || '',
      estado: primaryAddress?.state || '',
      bairro: primaryAddress?.neighborhood || '',
      segmento: lead.segment || '',
      telefone_principal: primaryPhone?.phoneOriginal || '',
      telefone_e164: primaryPhone?.phoneE164 || '',
      website: lead.websites[0]?.websiteUrl || '',
    };

    return templateBody.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => variables[key] || '');
  }

  private selectSendablePhone(lead: Lead): Lead['phones'][number] | undefined {
    return lead.phones.find((phone) => phone.isSendable && phone.whatsappJid)
      || lead.phones.find((phone) => phone.hasWhatsApp && phone.phoneE164)
      || undefined;
  }

  private parseJson<T>(value: string | null, fallback: T): T {
    if (!value) return fallback;

    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }

  private normalizeCampaignDelayMs(value?: number): number | undefined {
    if (!Number.isFinite(value)) {
      return undefined;
    }

    return Math.max(0, Math.min(120_000, Math.trunc(value as number)));
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Error && /unique constraint failed/i.test(error.message);
  }

  private websiteIdentityKey(domain?: string, rawUrl?: string): string {
    return domain || (rawUrl || '').trim().toLowerCase();
  }

  private addressFingerprint(address: LeadAddress): string {
    return [
      this.normalizeText(address.country || ''),
      this.normalizeText(address.state || ''),
      this.normalizeText(address.city || ''),
      this.normalizeText(address.neighborhood || ''),
      this.normalizeText(address.street || ''),
      this.normalizeText(address.number || ''),
      (address.zipCode || '').replace(/\D/g, ''),
    ].join('|');
  }

  private normalizeText(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private buildCanonicalDedupeKey(companyId: string): string {
    return `company:${companyId}`;
  }

  private hydrateLegacyLeads(rows: LegacyLeadRow[]): Lead[] {
    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const phoneMap = this.groupByLeadId(this.queryLegacyRelation('lead_phones', ids));
    const emailMap = this.groupByLeadId(this.queryLegacyRelation('lead_emails', ids));
    const websiteMap = this.groupByLeadId(this.queryLegacyRelation('lead_websites', ids));
    const addressMap = this.groupByLeadId(this.queryLegacyRelation('lead_addresses', ids));
    const socialMap = this.groupByLeadId(this.queryLegacyRelation('lead_social_profiles', ids));
    const sourceMap = this.groupByLeadId(this.queryLegacyRelation('lead_sources', ids));

    return rows.map((row) => ({
      id: row.id,
      searchRunId: row.search_run_id || undefined,
      externalId: row.external_id || undefined,
      displayName: row.display_name,
      normalizedName: row.normalized_name,
      legalName: row.legal_name || undefined,
      tradeName: row.trade_name || undefined,
      description: row.description || '',
      status: row.status,
      segmentOriginal: row.segment_original || undefined,
      segmentCanonical: row.segment_canonical || undefined,
      subsegmentCanonical: row.subsegment_canonical || undefined,
      segmentTaxonomyId: row.segment_taxonomy_id || undefined,
      segment: row.segment || undefined,
      subsegment: row.subsegment || undefined,
      keywords: this.parseJson<string[]>(row.keywords_json, []),
      dedupeKey: `legacy:${row.id}`,
      locationLabel: row.location_label || undefined,
      phones: (phoneMap.get(row.id) || []).map((phone) => ({
        phoneOriginal: phone.phone_original,
        phoneNormalized: phone.phone_normalized || '',
        phoneE164: undefined,
        ddi: phone.ddi || '55',
        ddd: phone.ddd || undefined,
        countryCode: phone.ddi || undefined,
        regionCode: phone.ddi === '55' ? 'BR' : undefined,
        nationalNumber: phone.phone_normalized?.replace(/^\+?\d{2}/, '') || undefined,
        isPossible: Boolean(phone.phone_normalized),
        isValid: false,
        phoneType: undefined,
        hasWhatsApp: Boolean(phone.has_whatsapp),
        whatsappJid: undefined,
        isSendable: false,
        isPrimary: Boolean(phone.is_primary),
      })),
      emails: (emailMap.get(row.id) || []).map((email) => ({
        email: email.email,
        emailDomain: email.email_domain || undefined,
        isValid: Boolean(email.is_valid),
        isPrimary: Boolean(email.is_primary),
      })),
      websites: (websiteMap.get(row.id) || []).map((website) => ({
        websiteUrl: website.website_url,
        domain: website.domain || undefined,
        isPrimary: Boolean(website.is_primary),
      })),
      addresses: (addressMap.get(row.id) || []).map((address) => ({
        country: address.country || undefined,
        state: address.state || undefined,
        city: address.city || undefined,
        neighborhood: address.neighborhood || undefined,
        street: address.street || undefined,
        number: address.number || undefined,
        zipCode: address.zip_code || undefined,
        formattedAddress: address.formatted_address || undefined,
        isPrimary: Boolean(address.is_primary),
      })),
      socialProfiles: (socialMap.get(row.id) || []).map((profile) => ({
        platform: profile.platform,
        url: profile.url,
        handle: profile.handle || undefined,
        isPrimary: Boolean(profile.is_primary),
      })),
      services: [],
      serviceArea: row.service_area || undefined,
      openingHours: this.parseJson<string[]>(row.opening_hours_json, []),
      cnpj: row.cnpj || undefined,
      rating: row.rating ?? undefined,
      reviewCount: row.review_count ?? undefined,
      source: row.source,
      sourceType: row.source_type,
      sourceUrl: row.source_url || undefined,
      confidence: row.confidence ?? undefined,
      sources: (sourceMap.get(row.id) || []).map((source) => ({
        sourceType: source.source_type,
        sourceName: source.source_name,
        sourceUrl: source.source_url || undefined,
        evidence: source.evidence || undefined,
        confidence: source.confidence ?? undefined,
        observedAt: new Date(source.observed_at),
      })),
      lastSeenAt: new Date(row.updated_at),
      rawPayload: this.parseJson(row.raw_payload_json, undefined),
      qualityScore: row.quality_score,
      completenessScore: row.completeness_score,
      confidenceScore: row.confidence_score,
      relevanceScore: row.relevance_score,
      priorityScore: row.priority_score,
      scoreGrade: row.score_grade,
      scoreBreakdown: this.parseJson(row.score_breakdown_json, {}),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      collectedAt: new Date(row.collected_at),
    }));
  }

  private queryLegacyRelation(tableName: string, leadIds: string[]): any[] {
    if (leadIds.length === 0) return [];
    const placeholders = leadIds.map(() => '?').join(', ');
    return this.db.query(`SELECT * FROM ${tableName} WHERE lead_id IN (${placeholders})`).all(...leadIds) as any[];
  }

  private groupByLeadId(rows: any[]): Map<string, any[]> {
    return rows.reduce((accumulator, row) => {
      const leadId = row.lead_id as string;
      if (!accumulator.has(leadId)) {
        accumulator.set(leadId, []);
      }
      accumulator.get(leadId)?.push(row);
      return accumulator;
    }, new Map<string, any[]>());
  }

  private normalizeCampaignSegments(filters: Pick<CampaignAudienceFilters, 'segment' | 'segments'>): string[] {
    return Array.from(
      new Set(
        [
          ...(Array.isArray(filters.segments) ? filters.segments : []),
          ...(filters.segment ? [filters.segment] : []),
        ]
          .map((value) => value.trim())
          .filter(Boolean)
      )
    );
  }

  private normalizeLeadSegments(filters: Pick<LeadListFilters, 'segment' | 'segments'>): string[] {
    return Array.from(
      new Set(
        [
          ...(Array.isArray(filters.segments) ? filters.segments : []),
          ...(filters.segment ? [filters.segment] : []),
        ]
          .map((value) => value.trim())
          .filter(Boolean)
      )
    );
  }

  private buildCaseInsensitiveInClause(column: string, values: string[]): { sql: string; params: string[] } {
    if (!values.length) {
      return { sql: '', params: [] };
    }

    const placeholders = values.map(() => 'LOWER(?)').join(', ');
    return {
      sql: `LOWER(${column}) IN (${placeholders})`,
      params: values,
    };
  }
}
