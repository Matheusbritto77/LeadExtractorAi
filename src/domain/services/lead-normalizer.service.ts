import { createHash } from 'node:crypto';
import type {
  Lead,
  LeadAddress,
  LeadEmail,
  LeadPhone,
  LeadSeed,
  LeadSocialProfile,
  LeadSource,
  LeadStatus,
  LeadWebsite,
} from '../entities/lead';
import { PhoneNormalizationService } from './phone-normalizer.service';

export interface LeadNormalizationContext {
  leadId?: string;
  searchRunId?: string;
  status?: LeadStatus;
  createdAt?: Date;
  collectedAt?: Date;
  now?: Date;
}

export class LeadNormalizerService {
  private static readonly brazilianStates = new Set([
    'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
    'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC',
    'SP', 'SE', 'TO',
  ]);
  private readonly phoneNormalizer = new PhoneNormalizationService();

  normalize(seed: LeadSeed, context: LeadNormalizationContext = {}): Lead {
    const now = context.now ?? new Date();
    const collectedAt = context.collectedAt ?? now;
    const phonesInput = seed.phones ?? [];
    const emailsInput = seed.emails ?? [];
    const websitesInput = seed.websites ?? [];
    const addressesInput = seed.addresses ?? [];
    const socialProfilesInput = seed.socialProfiles ?? [];
    const keywordsInput = seed.keywords ?? [];
    const servicesInput = seed.services ?? [];
    const openingHoursInput = seed.openingHours ?? [];
    const sourcesInput = seed.sources ?? [];

    const addresses = this.normalizeAddresses(addressesInput, seed.locationLabel);
    const phones = this.normalizePhones(phonesInput, addresses);
    const emails = this.normalizeEmails(emailsInput);
    const websites = this.normalizeWebsites(websitesInput);
    const socialProfiles = this.normalizeSocialProfiles(socialProfilesInput);
    const keywords = this.normalizeKeywords(keywordsInput);
    const services = this.normalizeKeywords(servicesInput);
    const openingHours = this.normalizeList(openingHoursInput);
    const displayName = this.compactWhitespace(seed.displayName);
    const normalizedName = this.normalizeText(displayName);
    const dedupeKey = this.buildDedupeKey(normalizedName, addresses, seed.locationLabel);
    const leadId = context.leadId || this.createStableId(dedupeKey || displayName);
    const primaryAddress = addresses[0];
    const locationLabel = seed.locationLabel
      || primaryAddress?.formattedAddress
      || this.compactWhitespace([primaryAddress?.city, primaryAddress?.state, primaryAddress?.country].filter(Boolean).join(', '));

    const sources = this.normalizeSources(sourcesInput, seed.source, seed.sourceType, seed.sourceUrl, seed.confidence, now);

    return {
      id: leadId,
      searchRunId: context.searchRunId,
      externalId: seed.externalId,
      displayName,
      normalizedName,
      legalName: this.optionalText(seed.legalName),
      tradeName: this.optionalText(seed.tradeName),
      description: this.compactWhitespace(seed.description || ''),
      status: context.status ?? 'raw',
      segmentOriginal: this.optionalText(seed.segment),
      segmentCanonical: this.optionalText(seed.segment),
      subsegmentCanonical: this.optionalText(seed.subsegment),
      segmentTaxonomyId: undefined,
      segment: this.optionalText(seed.segment),
      subsegment: this.optionalText(seed.subsegment),
      keywords,
      dedupeKey,
      locationLabel: this.optionalText(locationLabel),
      phones,
      emails,
      websites,
      addresses,
      socialProfiles,
      services,
      serviceArea: this.optionalText(seed.serviceArea),
      openingHours,
      cnpj: this.normalizeCnpj(seed.cnpj),
      rating: typeof seed.rating === 'number' ? seed.rating : undefined,
      reviewCount: typeof seed.reviewCount === 'number' ? seed.reviewCount : undefined,
      source: seed.source,
      sourceType: seed.sourceType,
      sourceUrl: this.optionalText(seed.sourceUrl),
      confidence: seed.confidence,
      sources,
      lastSeenAt: now,
      rawPayload: seed.rawPayload,
      qualityScore: 0,
      completenessScore: 0,
      confidenceScore: 0,
      relevanceScore: 0,
      priorityScore: 0,
      scoreGrade: 'D',
      scoreBreakdown: {},
      createdAt: context.createdAt ?? now,
      updatedAt: now,
      collectedAt,
    };
  }

  normalizeText(input: string): string {
    return input
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  buildCompanyReferenceKey(input: {
    normalizedName: string;
    addresses: Array<Partial<LeadAddress>>;
    locationLabel?: string;
  }): string {
    const normalizedName = this.normalizeText(input.normalizedName || '');
    const locationKey = this.buildLocationReferenceKey(input.addresses[0], input.locationLabel);

    return [
      normalizedName || 'sem-nome',
      locationKey || 'sem-localizacao',
    ].join('|');
  }

  private normalizePhones(values: string[], addresses: LeadAddress[]): LeadPhone[] {
    const seen = new Set<string>();
    const phones: LeadPhone[] = [];

    values.forEach((value, index) => {
      const parsed = this.normalizePhone(value, addresses);
      if (!parsed) return;

      const key = parsed.phoneE164 || parsed.phoneNormalized || parsed.phoneOriginal;
      if (seen.has(key)) return;
      seen.add(key);
      phones.push({ ...parsed, isPrimary: index === 0 });
    });

    return phones;
  }

  private normalizePhone(value: string, addresses: LeadAddress[]): LeadPhone | null {
    const primaryAddress = addresses[0];

    return this.phoneNormalizer.normalize(value, {
      country: primaryAddress?.country,
      state: primaryAddress?.state,
      zipCode: primaryAddress?.zipCode,
      addresses,
    });
  }

  private normalizeEmails(values: string[]): LeadEmail[] {
    const seen = new Set<string>();
    const emails: LeadEmail[] = [];
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    values.forEach((value, index) => {
      const email = this.compactWhitespace(value).toLowerCase();
      if (!email || seen.has(email)) return;
      seen.add(email);
      emails.push({
        email,
        emailDomain: email.includes('@') ? email.split('@')[1] : undefined,
        isValid: emailRegex.test(email),
        isPrimary: index === 0,
      });
    });

    return emails;
  }

  private normalizeWebsites(values: string[]): LeadWebsite[] {
    const seen = new Set<string>();
    const websites: LeadWebsite[] = [];

    values.forEach((value, index) => {
      const parsed = this.normalizeWebsite(value);
      if (!parsed) return;

      const key = parsed.domain || parsed.websiteUrl;
      if (seen.has(key)) return;
      seen.add(key);
      websites.push({ ...parsed, isPrimary: index === 0 });
    });

    return websites;
  }

  private normalizeWebsite(value: string): LeadWebsite | null {
    const raw = String(value ?? '');
    const rawForParsing = this.compactWhitespace(raw);
    if (!rawForParsing) return null;

    const withProtocol = /^https?:\/\//i.test(rawForParsing) ? rawForParsing : `https://${rawForParsing}`;

    try {
      const url = new URL(withProtocol);
      const domain = url.hostname.replace(/^www\./i, '').toLowerCase();

      return {
        websiteUrl: raw,
        domain,
        isPrimary: false,
      };
    } catch {
      return null;
    }
  }

  private normalizeAddresses(values: Array<Partial<LeadAddress>>, locationLabel?: string): LeadAddress[] {
    const addresses = values
      .map((value, index) => this.normalizeAddress(value, locationLabel, index === 0))
      .filter((value): value is LeadAddress => Boolean(value));

    if (addresses.length > 0) {
      return addresses;
    }

    const fallback = this.buildFallbackAddress(locationLabel);
    return fallback ? [{ ...fallback, isPrimary: true }] : [];
  }

  private normalizeAddress(
    value: Partial<LeadAddress>,
    locationLabel?: string,
    isPrimary = false
  ): LeadAddress | null {
    const formattedAddress = this.optionalText(value.formattedAddress);
    const zipCode = this.optionalText(value.zipCode)?.replace(/\D/g, '') || undefined;
    const state = this.optionalText(value.state);
    const inferredCountry = this.inferCountryFromAddress(value.country, state, zipCode);
    const country = this.normalizeCountry(value.country) || inferredCountry;
    const city = this.optionalText(value.city);
    const fallback = (!city && !state && !country && locationLabel) ? this.buildFallbackAddress(locationLabel) : null;

    const address: LeadAddress = {
      formattedAddress: formattedAddress || fallback?.formattedAddress,
      country: country || fallback?.country,
      street: this.optionalText(value.street),
      number: this.optionalText(value.number),
      neighborhood: this.optionalText(value.neighborhood),
      city: city || fallback?.city,
      state: state || fallback?.state,
      zipCode,
      isPrimary,
    };

    const hasContent = Object.entries(address).some(([key, fieldValue]) => key !== 'isPrimary' && Boolean(fieldValue));
    return hasContent ? address : null;
  }

  private buildFallbackAddress(locationLabel?: string): LeadAddress | null {
    const location = this.optionalText(locationLabel);
    if (!location) return null;

    const parts = location.split(',').map((part) => part.trim()).filter(Boolean);
    const inferredCountry = this.inferCountryFromLocation(parts, location);
    const lastPart = parts[parts.length - 1];
    const penultimatePart = parts.length >= 2 ? parts[parts.length - 2] : undefined;
    const lastPartIsCountry = this.normalizeText(lastPart || '') === 'brasil' || this.normalizeText(lastPart || '') === 'brazil';
    const state = lastPartIsCountry ? penultimatePart : (parts.length >= 2 ? lastPart : undefined);
    const city = parts.length >= 1 ? parts[0] : undefined;

    return {
      formattedAddress: location,
      country: inferredCountry,
      city,
      state,
      isPrimary: true,
    };
  }

  private inferCountryFromLocation(parts: string[], location: string): string | undefined {
    const normalizedLocation = this.normalizeText(location);
    const lastPart = parts[parts.length - 1];
    const normalizedLastPart = this.normalizeText(lastPart || '');

    if (normalizedLastPart === 'brasil' || normalizedLastPart === 'brazil') {
      return 'Brasil';
    }

    if (LeadNormalizerService.brazilianStates.has(String(lastPart || '').toUpperCase())) {
      return 'Brasil';
    }

    return undefined;
  }

  private normalizeSocialProfiles(values: Array<Partial<LeadSocialProfile>>): LeadSocialProfile[] {
    const seen = new Set<string>();
    const profiles: LeadSocialProfile[] = [];

    values.forEach((value, index) => {
      const url = this.optionalText(value.url);
      const platform = this.optionalText(value.platform);
      if (!url || !platform) return;

      const key = `${platform}:${url}`;
      if (seen.has(key)) return;
      seen.add(key);

      profiles.push({
        platform: platform.toLowerCase(),
        url,
        handle: this.optionalText(value.handle),
        isPrimary: index === 0,
      });
    });

    return profiles;
  }

  private normalizeSources(
    values: Array<Partial<LeadSource>>,
    source: string,
    sourceType: string,
    sourceUrl: string | undefined,
    confidence: number | undefined,
    observedAt: Date
  ): LeadSource[] {
    const mergedValues = [...values];
    mergedValues.unshift({
      sourceName: source,
      sourceType,
      sourceUrl,
      confidence,
      observedAt,
    });

    const seen = new Set<string>();
    const sources: LeadSource[] = [];

    mergedValues.forEach((value) => {
      const sourceName = this.optionalText(value.sourceName) || source;
      const normalizedSourceType = this.optionalText(value.sourceType) || sourceType;
      const normalizedSourceUrl = this.optionalText(value.sourceUrl);
      const evidence = this.optionalText(value.evidence);
      const key = `${sourceName}:${normalizedSourceType}:${normalizedSourceUrl || evidence || 'inline'}`;
      if (seen.has(key)) return;
      seen.add(key);

      sources.push({
        sourceName,
        sourceType: normalizedSourceType,
        sourceUrl: normalizedSourceUrl,
        evidence,
        confidence: typeof value.confidence === 'number' ? value.confidence : confidence,
        observedAt: value.observedAt instanceof Date ? value.observedAt : observedAt,
      });
    });

    return sources;
  }

  private normalizeKeywords(values: string[]): string[] {
    return Array.from(new Set(values.map((value) => this.normalizeText(value)).filter(Boolean)));
  }

  private normalizeList(values: string[]): string[] {
    return Array.from(new Set(values.map((value) => this.compactWhitespace(value)).filter(Boolean)));
  }

  private normalizeCnpj(value?: string): string | undefined {
    const digits = this.optionalText(value)?.replace(/\D/g, '');
    return digits && digits.length === 14 ? digits : undefined;
  }

  private normalizeCountry(value?: string): string | undefined {
    const country = this.optionalText(value);
    if (!country) return undefined;

    const normalized = this.normalizeText(country);
    if (normalized === 'brasil' || normalized === 'brazil') {
      return 'Brasil';
    }

    return country;
  }

  private inferCountryFromAddress(country: string | undefined, state: string | undefined, zipCode: string | undefined): string | undefined {
    if (this.normalizeCountry(country)) {
      return this.normalizeCountry(country);
    }

    if (state && LeadNormalizerService.brazilianStates.has(state.toUpperCase())) {
      return 'Brasil';
    }

    if (zipCode && zipCode.length === 8) {
      return 'Brasil';
    }

    return undefined;
  }

  private buildDedupeKey(
    normalizedName: string,
    addresses: LeadAddress[],
    locationLabel?: string
  ): string {
    return this.buildCompanyReferenceKey({
      normalizedName,
      addresses,
      locationLabel,
    });
  }

  private buildLocationReferenceKey(address?: Partial<LeadAddress>, locationLabel?: string): string {
    const exactLocationParts = [
      this.normalizeText(address?.country || ''),
      this.normalizeText(address?.state || ''),
      this.normalizeText(address?.city || ''),
      this.normalizeText(address?.neighborhood || ''),
      this.normalizeText(address?.street || ''),
      this.normalizeText(address?.number || ''),
      (address?.zipCode || '').replace(/\D/g, ''),
    ];

    if (exactLocationParts.some(Boolean)) {
      return exactLocationParts.join('|');
    }

    return this.normalizeText(locationLabel || address?.formattedAddress || '');
  }

  private createStableId(value: string): string {
    return createHash('sha256').update(value).digest('hex').slice(0, 24);
  }

  private optionalText(value?: string): string | undefined {
    const normalized = this.compactWhitespace(value || '');
    return normalized || undefined;
  }

  private compactWhitespace(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
  }
}
