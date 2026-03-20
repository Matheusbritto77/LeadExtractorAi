import type { Lead, ScoreGrade } from '../entities/lead';
import { LeadNormalizerService } from './lead-normalizer.service';

export interface LeadScoringContext {
  query?: string;
  location?: string;
}

export class LeadScoringService {
  constructor(private readonly normalizer = new LeadNormalizerService()) {}

  score(lead: Lead, context: LeadScoringContext = {}): Lead {
    const quality = this.calculateQuality(lead);
    const completeness = this.calculateCompleteness(lead);
    const confidence = this.calculateConfidence(lead);
    const relevance = this.calculateRelevance(lead, context);
    const priority = this.clamp(
      (quality.score * 0.3) +
      (completeness.score * 0.2) +
      (confidence.score * 0.2) +
      (relevance.score * 0.3)
    );
    const scoreGrade = this.grade(priority);

    return {
      ...lead,
      qualityScore: quality.score,
      completenessScore: completeness.score,
      confidenceScore: confidence.score,
      relevanceScore: relevance.score,
      priorityScore: priority,
      scoreGrade,
      scoreBreakdown: {
        quality: quality.factors,
        completeness: completeness.factors,
        confidence: confidence.factors,
        relevance: relevance.factors,
        priority: {
          weightedFormula: '0.30 quality + 0.20 completeness + 0.20 confidence + 0.30 relevance',
          value: priority,
          grade: scoreGrade,
        },
      },
    };
  }

  private calculateQuality(lead: Lead) {
    const factors = {
      validPhone: lead.phones.some((phone) => phone.phoneNormalized.startsWith('+55')) ? 25 : 0,
      validEmail: lead.emails.some((email) => email.isValid) ? 20 : 0,
      websiteDomain: lead.websites.some((website) => Boolean(website.domain)) ? 20 : 0,
      addressCoverage: lead.addresses.some((address) => Boolean(address.country && address.state && address.city && (address.street || address.neighborhood || address.zipCode))) ? 15 : 0,
      cnpjCoverage: lead.cnpj ? 10 : 0,
      socialPresence: Math.min(10, lead.socialProfiles.length * 5),
    };

    return {
      score: this.sum(factors),
      factors,
    };
  }

  private calculateCompleteness(lead: Lead) {
    const factors = {
      name: lead.displayName ? 10 : 0,
      description: lead.description ? 10 : 0,
      phones: lead.phones.length > 0 ? 10 : 0,
      emails: lead.emails.length > 0 ? 10 : 0,
      websites: lead.websites.length > 0 ? 10 : 0,
      address: lead.addresses.length > 0 ? 10 : 0,
      segment: lead.segment ? 10 : 0,
      services: lead.services.length > 0 ? 10 : 0,
      socialProfiles: lead.socialProfiles.length > 0 ? 10 : 0,
      sources: lead.sources.length > 0 ? 10 : 0,
    };

    return {
      score: this.sum(factors),
      factors,
    };
  }

  private calculateConfidence(lead: Lead) {
    const averageSourceConfidence = lead.sources.length > 0
      ? lead.sources.reduce((sum, source) => sum + (source.confidence ?? 0.5), 0) / lead.sources.length
      : (lead.confidence ?? 0.4);

    const factors = {
      sourceConfidence: Math.round(averageSourceConfidence * 40),
      evidenceCoverage: Math.min(20, lead.sources.filter((source) => source.evidence || source.sourceUrl).length * 5),
      contactConsistency: lead.phones.length > 0 && lead.websites.length > 0 ? 15 : 0,
      multiChannel: Math.min(15, (lead.phones.length + lead.emails.length + lead.socialProfiles.length) * 3),
      freshness: this.daysSince(lead.lastSeenAt) <= 7 ? 10 : 5,
    };

    return {
      score: this.clamp(this.sum(factors)),
      factors,
    };
  }

  private calculateRelevance(lead: Lead, context: LeadScoringContext) {
    const queryTokens = this.tokenize(context.query || '');
    const locationTokens = this.tokenize(context.location || '');
    const leadTokens = this.tokenize([
      lead.displayName,
      lead.description,
      lead.segment,
      lead.subsegment,
      lead.keywords.join(' '),
      lead.services.join(' '),
    ].filter(Boolean).join(' '));
    const leadLocationTokens = this.tokenize([
      lead.locationLabel,
      lead.addresses[0]?.city,
      lead.addresses[0]?.state,
    ].filter(Boolean).join(' '));

    const queryMatch = queryTokens.length === 0 ? 30 : Math.round(this.overlap(queryTokens, leadTokens) * 50);
    const segmentBoost = lead.segment && queryTokens.some((token) => this.normalizer.normalizeText(lead.segment || '').includes(token)) ? 20 : 0;
    const locationMatch = locationTokens.length === 0 ? 20 : Math.round(this.overlap(locationTokens, leadLocationTokens) * 30);

    const factors = {
      queryMatch,
      segmentBoost,
      locationMatch,
    };

    return {
      score: this.clamp(this.sum(factors)),
      factors,
    };
  }

  private grade(priorityScore: number): ScoreGrade {
    if (priorityScore >= 85) return 'A';
    if (priorityScore >= 70) return 'B';
    if (priorityScore >= 55) return 'C';
    return 'D';
  }

  private tokenize(value: string): string[] {
    const normalized = this.normalizer.normalizeText(value);
    if (!normalized) return [];
    return normalized.split(' ').filter((token) => token.length > 1);
  }

  private overlap(left: string[], right: string[]): number {
    if (left.length === 0 || right.length === 0) return 0;
    const rightSet = new Set(right);
    const matches = left.filter((token) => rightSet.has(token)).length;
    return matches / left.length;
  }

  private daysSince(value: Date): number {
    const diff = Date.now() - value.getTime();
    return Math.floor(diff / (1000 * 60 * 60 * 24));
  }

  private sum(values: Record<string, number>): number {
    return Object.values(values).reduce((total, value) => total + value, 0);
  }

  private clamp(value: number): number {
    return Math.max(0, Math.min(100, Math.round(value)));
  }
}
