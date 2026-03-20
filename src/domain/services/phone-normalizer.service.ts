import {
  getCountryCallingCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/max';
import type { CountryCode } from 'libphonenumber-js/max';
import type { LeadAddress, LeadPhone } from '../entities/lead';

export interface PhoneNormalizationContext {
  country?: string;
  state?: string;
  zipCode?: string;
  addresses?: Array<Partial<LeadAddress>>;
}

interface PhoneParseCandidate {
  input: string;
  defaultCountry?: CountryCode;
}

export class PhoneNormalizationService {
  private static readonly brazilianStates = new Set([
    'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
    'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC',
    'SP', 'SE', 'TO',
  ]);

  private static readonly countryAliases: Record<string, CountryCode> = {
    argentina: 'AR',
    brasil: 'BR',
    brazil: 'BR',
    canada: 'CA',
    chile: 'CL',
    colombia: 'CO',
    deutschland: 'DE',
    espana: 'ES',
    spain: 'ES',
    france: 'FR',
    germany: 'DE',
    italia: 'IT',
    italy: 'IT',
    mexico: 'MX',
    peru: 'PE',
    portugal: 'PT',
    'reino unido': 'GB',
    uk: 'GB',
    'united kingdom': 'GB',
    'estados unidos': 'US',
    eua: 'US',
    usa: 'US',
    'united states': 'US',
    uruguay: 'UY',
  };
  private static readonly nonWhatsAppPhoneTypes = new Set([
    'PAGER',
    'PERSONAL_NUMBER',
    'PREMIUM_RATE',
    'SHARED_COST',
    'TOLL_FREE',
    'UAN',
    'VOICEMAIL',
    'VOIP',
  ]);

  normalize(value: string, context: PhoneNormalizationContext = {}): LeadPhone | null {
    const phoneOriginal = this.compactWhitespace(value);
    const digits = phoneOriginal.replace(/\D/g, '');
    if (!phoneOriginal && !digits) {
      return null;
    }

    const defaultCountry = this.resolveDefaultCountry(context);
    const parsed = this.parseBestCandidate(phoneOriginal, digits, defaultCountry);

    if (!parsed) {
      return this.buildFallbackPhone(phoneOriginal, digits, defaultCountry);
    }

    const phoneE164 = parsed.number || undefined;
    const phoneType = parsed.getType?.() || undefined;
    const countryCode = parsed.countryCallingCode || this.resolveCountryCallingCode(defaultCountry);
    const regionCode = parsed.country || defaultCountry;
    const nationalNumber = parsed.nationalNumber || undefined;
    const isPossible = parsed.isPossible();
    const isValid = parsed.isValid();
    const isSendable = Boolean(phoneE164 && isValid && this.isWhatsAppCapableType(phoneType));
    const ddd = regionCode === 'BR' && nationalNumber && nationalNumber.length >= 10
      ? nationalNumber.slice(0, 2)
      : undefined;

    return {
      phoneOriginal,
      phoneNormalized: phoneE164 || digits,
      phoneE164,
      ddi: countryCode || '55',
      ddd,
      countryCode,
      regionCode,
      nationalNumber,
      isPossible,
      isValid,
      phoneType,
      hasWhatsApp: isSendable,
      whatsappJid: isSendable ? this.buildWhatsAppJid(phoneE164) : undefined,
      isSendable,
      isPrimary: false,
    };
  }

  private parseBestCandidate(
    phoneOriginal: string,
    digits: string,
    defaultCountry?: CountryCode
  ) {
    const candidates = this.buildCandidates(phoneOriginal, digits, defaultCountry);
    let bestPossible: ReturnType<typeof parsePhoneNumberFromString> | undefined;

    for (const candidate of candidates) {
      const parsed = parsePhoneNumberFromString(candidate.input, candidate.defaultCountry);
      if (!parsed) {
        continue;
      }

      if (parsed.isValid()) {
        return parsed;
      }

      if (!bestPossible && parsed.isPossible()) {
        bestPossible = parsed;
      }
    }

    return bestPossible;
  }

  private buildCandidates(
    phoneOriginal: string,
    digits: string,
    defaultCountry?: CountryCode
  ): PhoneParseCandidate[] {
    const candidates: PhoneParseCandidate[] = [];
    const seen = new Set<string>();

    const pushCandidate = (input: string, fallbackCountry?: CountryCode) => {
      const key = `${fallbackCountry || ''}|${input}`;
      if (!input || seen.has(key)) {
        return;
      }

      seen.add(key);
      candidates.push({ input, defaultCountry: fallbackCountry });
    };

    const allowDefaultCountryInference = defaultCountry !== 'BR'
      || phoneOriginal.startsWith('+')
      || digits.startsWith('00')
      || digits.startsWith('55')
      || digits.length >= 10;

    pushCandidate(phoneOriginal, allowDefaultCountryInference ? defaultCountry : undefined);

    if (digits) {
      const allowNationalInference = allowDefaultCountryInference;

      if (allowNationalInference) {
        pushCandidate(digits, defaultCountry);
      }

      if (digits.startsWith('00') && digits.length > 4) {
        pushCandidate(`+${digits.slice(2)}`);
      }

      if (digits.startsWith('55') && digits.length >= 12) {
        pushCandidate(`+${digits}`);
      }
    }

    if (defaultCountry === 'BR') {
      const repaired = this.repairBrazilianMobileNumber(digits);
      if (repaired) {
        pushCandidate(repaired, 'BR');
      }
    }

    return candidates;
  }

  private buildFallbackPhone(
    phoneOriginal: string,
    digits: string,
    defaultCountry?: CountryCode
  ): LeadPhone | null {
    if (!phoneOriginal && !digits) {
      return null;
    }

    return {
      phoneOriginal,
      phoneNormalized: digits,
      phoneE164: undefined,
      ddi: this.resolveCountryCallingCode(defaultCountry) || '55',
      ddd: defaultCountry === 'BR' && digits.length >= 10 ? digits.slice(-10, -8) || undefined : undefined,
      countryCode: this.resolveCountryCallingCode(defaultCountry),
      regionCode: defaultCountry,
      nationalNumber: digits || undefined,
      isPossible: false,
      isValid: false,
      phoneType: undefined,
      hasWhatsApp: false,
      whatsappJid: undefined,
      isSendable: false,
      isPrimary: false,
    };
  }

  private repairBrazilianMobileNumber(digits: string): string | null {
    const nationalDigits = digits.startsWith('55') && digits.length >= 12
      ? digits.slice(2)
      : digits;

    if (nationalDigits.length !== 10) {
      return null;
    }

    const ddd = nationalDigits.slice(0, 2);
    const localNumber = nationalDigits.slice(2);

    if (!/^[1-9]\d$/.test(ddd)) {
      return null;
    }

    if (!/^[6-9]\d{7}$/.test(localNumber)) {
      return null;
    }

    return `+55${ddd}9${localNumber}`;
  }

  private resolveDefaultCountry(context: PhoneNormalizationContext): CountryCode | undefined {
    const directCountry = this.toCountryCode(context.country);
    if (directCountry) {
      return directCountry;
    }

    const addressCountry = context.addresses
      ?.map((address) => this.toCountryCode(address.country))
      .find(Boolean);
    if (addressCountry) {
      return addressCountry;
    }

    const state = this.compactWhitespace(context.state || context.addresses?.[0]?.state || '').toUpperCase();
    const zipCode = (context.zipCode || context.addresses?.[0]?.zipCode || '').replace(/\D/g, '');

    if (PhoneNormalizationService.brazilianStates.has(state) || zipCode.length === 8) {
      return 'BR';
    }

    return undefined;
  }

  private toCountryCode(value?: string): CountryCode | undefined {
    const normalized = this.normalizeComparableText(value);
    if (!normalized) {
      return undefined;
    }

    const uppercaseValue = normalized.toUpperCase();
    if (uppercaseValue.length === 2 && isSupportedCountry(uppercaseValue as CountryCode)) {
      return uppercaseValue as CountryCode;
    }

    return PhoneNormalizationService.countryAliases[normalized];
  }

  private resolveCountryCallingCode(country?: CountryCode): string | undefined {
    if (!country) {
      return undefined;
    }

    try {
      return getCountryCallingCode(country);
    } catch {
      return undefined;
    }
  }

  private buildWhatsAppJid(phoneE164?: string): string | undefined {
    if (!phoneE164) {
      return undefined;
    }

    const digits = phoneE164.replace(/\D/g, '');
    return digits ? `${digits}@s.whatsapp.net` : undefined;
  }

  private isWhatsAppCapableType(phoneType?: string): boolean {
    if (!phoneType) {
      return true;
    }

    return !PhoneNormalizationService.nonWhatsAppPhoneTypes.has(phoneType);
  }

  private normalizeComparableText(value?: string): string | undefined {
    if (!value) {
      return undefined;
    }

    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || undefined;
  }

  private compactWhitespace(value: string): string {
    return String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
