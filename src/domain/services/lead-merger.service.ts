import type { Lead, LeadAddress, LeadEmail, LeadPhone, LeadSocialProfile, LeadSource, LeadWebsite } from '../entities/lead';

export class LeadMergerService {
  merge(base: Lead | null, incoming: Lead): Lead {
    if (!base) return incoming;

    return {
      ...base,
      ...incoming,
      id: base.id,
      searchRunId: incoming.searchRunId ?? base.searchRunId,
      externalId: incoming.externalId || base.externalId,
      displayName: this.preferLonger(base.displayName, incoming.displayName) || incoming.displayName,
      normalizedName: this.preferLonger(base.normalizedName, incoming.normalizedName) || incoming.normalizedName,
      legalName: this.preferLonger(base.legalName, incoming.legalName),
      tradeName: this.preferLonger(base.tradeName, incoming.tradeName),
      description: this.preferLonger(base.description, incoming.description) || '',
      status: this.pickStatus(base.status, incoming.status),
      segmentOriginal: this.preferLonger(base.segmentOriginal, incoming.segmentOriginal),
      segmentCanonical: this.preferLonger(base.segmentCanonical, incoming.segmentCanonical),
      subsegmentCanonical: this.preferLonger(base.subsegmentCanonical, incoming.subsegmentCanonical),
      segmentTaxonomyId: incoming.segmentTaxonomyId || base.segmentTaxonomyId,
      segment: this.preferLonger(base.segment, incoming.segment),
      subsegment: this.preferLonger(base.subsegment, incoming.subsegment),
      keywords: this.mergeList(base.keywords, incoming.keywords),
      locationLabel: this.preferLonger(base.locationLabel, incoming.locationLabel),
      phones: this.mergeByKey(base.phones, incoming.phones, (item) => item.phoneNormalized || item.phoneOriginal),
      emails: this.mergeByKey(base.emails, incoming.emails, (item) => item.email),
      websites: this.mergeByKey(base.websites, incoming.websites, (item) => item.domain || item.websiteUrl),
      addresses: this.mergeByKey(
        base.addresses,
        incoming.addresses,
        (item) => [
          item.formattedAddress || '',
          item.country || '',
          item.state || '',
          item.city || '',
          item.neighborhood || '',
          item.street || '',
          item.number || '',
          item.zipCode || '',
        ].join('|')
      ),
      socialProfiles: this.mergeByKey(base.socialProfiles, incoming.socialProfiles, (item) => `${item.platform}:${item.url}`),
      services: this.mergeList(base.services, incoming.services),
      serviceArea: this.preferLonger(base.serviceArea, incoming.serviceArea),
      openingHours: this.mergeList(base.openingHours, incoming.openingHours),
      cnpj: incoming.cnpj || base.cnpj,
      rating: incoming.rating ?? base.rating,
      reviewCount: incoming.reviewCount ?? base.reviewCount,
      sourceUrl: incoming.sourceUrl || base.sourceUrl,
      confidence: Math.max(base.confidence ?? 0, incoming.confidence ?? 0),
      sources: this.mergeByKey(base.sources, incoming.sources, (item) => `${item.sourceName}:${item.sourceType}:${item.sourceUrl || item.evidence || ''}`),
      lastSeenAt: incoming.lastSeenAt,
      rawPayload: incoming.rawPayload ?? base.rawPayload,
      createdAt: base.createdAt,
      updatedAt: incoming.updatedAt,
      collectedAt: incoming.collectedAt,
    };
  }

  private mergeList(base: string[], incoming: string[]): string[] {
    return Array.from(new Set([...base, ...incoming].filter(Boolean)));
  }

  private mergeByKey<T>(base: T[], incoming: T[], getKey: (item: T) => string): T[] {
    const merged = new Map<string, T>();

    base.forEach((item) => merged.set(getKey(item), item));
    incoming.forEach((item) => merged.set(getKey(item), item));

    return Array.from(merged.values()).map((item, index) => this.markPrimary(item, index === 0));
  }

  private markPrimary<T>(item: T, isPrimary: boolean): T {
    if (typeof item !== 'object' || item === null || !('isPrimary' in item)) {
      return item;
    }

    return {
      ...(item as Record<string, unknown>),
      isPrimary,
    } as T;
  }

  private preferLonger(base?: string, incoming?: string): string | undefined {
    if (!base) return incoming;
    if (!incoming) return base;
    return incoming.length >= base.length ? incoming : base;
  }

  private pickStatus(base: Lead['status'], incoming: Lead['status']): Lead['status'] {
    const rank: Record<Lead['status'], number> = {
      raw: 1,
      enriched: 2,
      validated: 3,
      rejected: 0,
    };

    return rank[incoming] >= rank[base] ? incoming : base;
  }
}
