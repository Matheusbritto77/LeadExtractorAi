export interface SegmentTaxonomyAliasRecord {
  taxonomyId: string;
  canonicalSegment: string;
  canonicalSubsegment?: string;
  normalizedAlias: string;
  aliasKind: string;
}

export interface SegmentNormalizationInput {
  segment?: string;
  subsegment?: string;
  keywords?: string[];
  description?: string;
}

export interface SegmentNormalizationResult {
  segmentOriginal?: string;
  segmentCanonical?: string;
  subsegmentCanonical?: string;
  taxonomyId?: string;
  aliasesToPersist: string[];
}

type SegmentFamily = {
  canonicalSegment: string;
  aliases: string[];
  subsegmentHints?: Record<string, string>;
};

export class SegmentNormalizationService {
  private readonly builtinFamilies: SegmentFamily[] = [
    {
      canonicalSegment: 'Celulares e Eletronicos',
      aliases: [
        'celular',
        'celulares',
        'smartphone',
        'smartphones',
        'iphone',
        'android',
        'loja de celular',
        'loja de celulares',
        'manutencao de celular',
        'assistencia tecnica celular',
        'conserto de celular',
        'acessorios para celular',
        'eletronicos',
        'eletronico',
        'tablet',
      ],
      subsegmentHints: {
        venda: 'Venda',
        loja: 'Venda',
        manutencao: 'Conserto',
        assistencia: 'Conserto',
        conserto: 'Conserto',
        acessorio: 'Acessorios',
      },
    },
    {
      canonicalSegment: 'Restaurantes e Alimentacao',
      aliases: ['restaurante', 'restaurantes', 'pizzaria', 'hamburgueria', 'lanchonete', 'delivery', 'comida', 'alimentacao'],
    },
    {
      canonicalSegment: 'Saude e Clinicas',
      aliases: ['clinica', 'clinicas', 'odontologia', 'dentista', 'medico', 'fisioterapia', 'psicologia'],
    },
    {
      canonicalSegment: 'Moda e Acessorios',
      aliases: ['roupas', 'moda', 'vestuario', 'calcados', 'boutique', 'acessorios'],
    },
    {
      canonicalSegment: 'Automotivo',
      aliases: ['oficina', 'auto eletrica', 'mecanica', 'carros', 'automotivo', 'autopecas'],
    },
  ];

  normalize(
    input: SegmentNormalizationInput,
    aliases: SegmentTaxonomyAliasRecord[]
  ): SegmentNormalizationResult {
    const segmentOriginal = this.cleanLabel(input.segment);
    const normalizedPrimary = this.normalizeComparableText(segmentOriginal || input.subsegment || '');
    const candidateAliases = this.collectAliases(input);

    const existingMatch = this.findExistingMatch(candidateAliases, aliases);
    if (existingMatch) {
      return {
        segmentOriginal,
        segmentCanonical: existingMatch.canonicalSegment,
        subsegmentCanonical: this.toTitleCase(this.cleanLabel(input.subsegment) || existingMatch.canonicalSubsegment || ''),
        taxonomyId: existingMatch.taxonomyId,
        aliasesToPersist: candidateAliases,
      };
    }

    const familyMatch = this.findBuiltinFamily(candidateAliases);
    if (familyMatch) {
      return {
        segmentOriginal,
        segmentCanonical: familyMatch.canonicalSegment,
        subsegmentCanonical: this.deriveSubsegment(input.subsegment, normalizedPrimary, familyMatch),
        aliasesToPersist: candidateAliases,
      };
    }

    const fallbackCanonical = this.toTitleCase(segmentOriginal || input.subsegment || 'Sem categoria');
    return {
      segmentOriginal,
      segmentCanonical: fallbackCanonical,
      subsegmentCanonical: this.toTitleCase(this.cleanLabel(input.subsegment) || ''),
      aliasesToPersist: candidateAliases,
    };
  }

  normalizeComparableText(value: string): string {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private collectAliases(input: SegmentNormalizationInput): string[] {
    return Array.from(
      new Set(
        [
          input.segment,
          input.subsegment,
          ...(input.keywords || []),
        ]
          .map((value) => this.cleanLabel(value))
          .filter((value): value is string => Boolean(value))
      )
    );
  }

  private findExistingMatch(
    candidateAliases: string[],
    aliases: SegmentTaxonomyAliasRecord[]
  ): SegmentTaxonomyAliasRecord | null {
    const normalizedCandidates = candidateAliases.map((alias) => this.normalizeComparableText(alias));
    if (!normalizedCandidates.length) return null;

    for (const candidate of normalizedCandidates) {
      const exact = aliases.find((alias) => alias.normalizedAlias === candidate);
      if (exact) return exact;
    }

    let bestMatch: { score: number; alias: SegmentTaxonomyAliasRecord } | null = null;
    for (const alias of aliases) {
      for (const candidate of normalizedCandidates) {
        const score = this.computeSimilarity(candidate, alias.normalizedAlias);
        if (score >= 0.82 && (!bestMatch || score > bestMatch.score)) {
          bestMatch = { score, alias };
        }
      }
    }

    return bestMatch?.alias || null;
  }

  private findBuiltinFamily(candidateAliases: string[]): SegmentFamily | null {
    const normalizedCandidates = candidateAliases.map((alias) => this.normalizeComparableText(alias));
    let bestMatch: { score: number; family: SegmentFamily } | null = null;

    for (const family of this.builtinFamilies) {
      for (const candidate of normalizedCandidates) {
        for (const alias of family.aliases) {
          const normalizedAlias = this.normalizeComparableText(alias);
          const score = this.computeSimilarity(candidate, normalizedAlias);
          if (score >= 0.78 && (!bestMatch || score > bestMatch.score)) {
            bestMatch = { score, family };
          }
        }
      }
    }

    return bestMatch?.family || null;
  }

  private deriveSubsegment(
    subsegment: string | undefined,
    normalizedPrimary: string,
    family: SegmentFamily
  ): string | undefined {
    const provided = this.cleanLabel(subsegment);
    if (provided) return this.toTitleCase(provided);
    if (!family.subsegmentHints) return undefined;

    const hint = Object.entries(family.subsegmentHints).find(([key]) => normalizedPrimary.includes(key));
    return hint?.[1];
  }

  private cleanLabel(value: string | undefined): string | undefined {
    const normalized = String(value || '').trim().replace(/\s+/g, ' ');
    return normalized || undefined;
  }

  private toTitleCase(value: string): string {
    return value
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0]?.toUpperCase() + part.slice(1).toLowerCase())
      .join(' ');
  }

  private computeSimilarity(left: string, right: string): number {
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (left.includes(right) || right.includes(left)) return 0.9;

    const leftTokens = new Set(left.split(' ').filter(Boolean));
    const rightTokens = new Set(right.split(' ').filter(Boolean));
    const intersection = Array.from(leftTokens).filter((token) => rightTokens.has(token)).length;
    const union = new Set([...leftTokens, ...rightTokens]).size;
    return union > 0 ? intersection / union : 0;
  }
}
