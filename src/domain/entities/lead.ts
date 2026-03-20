import { z } from 'zod';

export const LeadStatusSchema = z.enum(['raw', 'enriched', 'validated', 'rejected']);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

export const ScoreGradeSchema = z.enum(['A', 'B', 'C', 'D']);
export type ScoreGrade = z.infer<typeof ScoreGradeSchema>;

export const LeadPhoneSchema = z.object({
  phoneOriginal: z.string().min(1),
  phoneNormalized: z.string().default(''),
  phoneE164: z.string().optional(),
  ddi: z.string().default('55'),
  ddd: z.string().optional(),
  countryCode: z.string().optional(),
  regionCode: z.string().optional(),
  nationalNumber: z.string().optional(),
  isPossible: z.boolean().default(false),
  isValid: z.boolean().default(false),
  phoneType: z.string().optional(),
  hasWhatsApp: z.boolean().default(false),
  whatsappJid: z.string().optional(),
  isSendable: z.boolean().default(false),
  isPrimary: z.boolean().default(false),
});
export type LeadPhone = z.infer<typeof LeadPhoneSchema>;

export const LeadEmailSchema = z.object({
  email: z.string().min(1),
  emailDomain: z.string().optional(),
  isValid: z.boolean().default(false),
  isPrimary: z.boolean().default(false),
});
export type LeadEmail = z.infer<typeof LeadEmailSchema>;

export const LeadWebsiteSchema = z.object({
  websiteUrl: z.string().min(1),
  domain: z.string().optional(),
  isPrimary: z.boolean().default(false),
});
export type LeadWebsite = z.infer<typeof LeadWebsiteSchema>;

export const LeadAddressSchema = z.object({
  formattedAddress: z.string().optional(),
  country: z.string().optional(),
  street: z.string().optional(),
  number: z.string().optional(),
  neighborhood: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  zipCode: z.string().optional(),
  isPrimary: z.boolean().default(false),
});
export type LeadAddress = z.infer<typeof LeadAddressSchema>;

export const LeadSocialProfileSchema = z.object({
  platform: z.string().min(1),
  url: z.string().min(1),
  handle: z.string().optional(),
  isPrimary: z.boolean().default(false),
});
export type LeadSocialProfile = z.infer<typeof LeadSocialProfileSchema>;

export const LeadSourceSchema = z.object({
  sourceType: z.string().default('search'),
  sourceName: z.string().default('gemini_search'),
  sourceUrl: z.string().optional(),
  evidence: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  observedAt: z.date().default(() => new Date()),
});
export type LeadSource = z.infer<typeof LeadSourceSchema>;

export const LeadSeedSchema = z.object({
  externalId: z.string().optional(),
  displayName: z.string().min(1),
  legalName: z.string().optional(),
  tradeName: z.string().optional(),
  description: z.string().optional(),
  segment: z.string().optional(),
  subsegment: z.string().optional(),
  keywords: z.array(z.string()).default([]),
  locationLabel: z.string().optional(),
  phones: z.array(z.string()).default([]),
  emails: z.array(z.string()).default([]),
  websites: z.array(z.string()).default([]),
  addresses: z.array(LeadAddressSchema.partial()).default([]),
  socialProfiles: z.array(LeadSocialProfileSchema.partial()).default([]),
  services: z.array(z.string()).default([]),
  serviceArea: z.string().optional(),
  openingHours: z.array(z.string()).default([]),
  rating: z.number().optional(),
  reviewCount: z.number().optional(),
  cnpj: z.string().optional(),
  source: z.string().default('gemini_search'),
  sourceType: z.string().default('search'),
  sourceUrl: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  sources: z.array(LeadSourceSchema.partial()).default([]),
  rawPayload: z.unknown().optional(),
});
export type LeadSeed = z.infer<typeof LeadSeedSchema>;

export const LeadSchema = z.object({
  id: z.string().min(1),
  searchRunId: z.string().optional(),
  externalId: z.string().optional(),
  displayName: z.string().min(1),
  normalizedName: z.string().min(1),
  legalName: z.string().optional(),
  tradeName: z.string().optional(),
  description: z.string().default(''),
  status: LeadStatusSchema.default('raw'),
  segmentOriginal: z.string().optional(),
  segmentCanonical: z.string().optional(),
  subsegmentCanonical: z.string().optional(),
  segmentTaxonomyId: z.string().optional(),
  segment: z.string().optional(),
  subsegment: z.string().optional(),
  keywords: z.array(z.string()).default([]),
  dedupeKey: z.string().min(1),
  locationLabel: z.string().optional(),
  phones: z.array(LeadPhoneSchema).default([]),
  emails: z.array(LeadEmailSchema).default([]),
  websites: z.array(LeadWebsiteSchema).default([]),
  addresses: z.array(LeadAddressSchema).default([]),
  socialProfiles: z.array(LeadSocialProfileSchema).default([]),
  services: z.array(z.string()).default([]),
  serviceArea: z.string().optional(),
  openingHours: z.array(z.string()).default([]),
  cnpj: z.string().optional(),
  rating: z.number().optional(),
  reviewCount: z.number().optional(),
  source: z.string().default('gemini_search'),
  sourceType: z.string().default('search'),
  sourceUrl: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  sources: z.array(LeadSourceSchema).default([]),
  lastSeenAt: z.date().default(() => new Date()),
  rawPayload: z.unknown().optional(),
  qualityScore: z.number().min(0).max(100).default(0),
  completenessScore: z.number().min(0).max(100).default(0),
  confidenceScore: z.number().min(0).max(100).default(0),
  relevanceScore: z.number().min(0).max(100).default(0),
  priorityScore: z.number().min(0).max(100).default(0),
  scoreGrade: ScoreGradeSchema.default('D'),
  scoreBreakdown: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.date().default(() => new Date()),
  updatedAt: z.date().default(() => new Date()),
  collectedAt: z.date().default(() => new Date()),
});
export type Lead = z.infer<typeof LeadSchema>;

export const SearchRunStatusSchema = z.enum(['running', 'completed', 'failed']);
export type SearchRunStatus = z.infer<typeof SearchRunStatusSchema>;

export const SearchRunSchema = z.object({
  id: z.string().min(1),
  query: z.string().min(1),
  location: z.string().optional(),
  status: SearchRunStatusSchema.default('running'),
  startedAt: z.date().default(() => new Date()),
  finishedAt: z.date().optional(),
  totalFound: z.number().int().nonnegative().default(0),
  totalEnriched: z.number().int().nonnegative().default(0),
});
export type SearchRun = z.infer<typeof SearchRunSchema>;

export const LeadExportRowSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  status: LeadStatusSchema,
  country: z.string().optional(),
  segment: z.string().optional(),
  neighborhood: z.string().optional(),
  street: z.string().optional(),
  number: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  zipCode: z.string().optional(),
  primaryPhone: z.string().optional(),
  primaryEmail: z.string().optional(),
  primaryWebsite: z.string().optional(),
  priorityScore: z.number(),
  scoreGrade: ScoreGradeSchema,
  createdAt: z.string(),
});
export type LeadExportRow = z.infer<typeof LeadExportRowSchema>;

export interface DashboardBucket {
  label: string;
  value: number;
}

export interface LeadsDashboard {
  summary: {
    totalCompanies: number;
    enrichedCompanies: number;
    rawCompanies: number;
    validatedCompanies: number;
    rejectedCompanies: number;
    companiesWithPhone: number;
    companiesWithEmail: number;
    companiesWithWebsite: number;
    uniqueCities: number;
    uniqueStates: number;
    averagePriorityScore: number;
    averageConfidenceScore: number;
  };
  statusBuckets: DashboardBucket[];
  scoreGradeBuckets: DashboardBucket[];
  topSegments: DashboardBucket[];
  topStates: DashboardBucket[];
  topCities: DashboardBucket[];
  recentSearchRuns: SearchRun[];
}
