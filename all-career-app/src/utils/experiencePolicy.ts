export const MAX_EXPERIENCE_YEARS = 35;

/** Validate every endpoint; never drop a bad number or clamp OCR into eligibility. */
export function validExperience(value: unknown): boolean {
  if (value == null || typeof value === 'boolean') return false;
  const text = String(value).trim();
  if (!text || /(?:^|[^\d\s])\s*[-−]\s*\d/.test(text)) return false;
  const divisor = /month/i.test(text) && !/year|yr/i.test(text) ? 12 : 1;
  return (text.match(/\d+(?:\.\d+)?/g) || []).every(n => Number(n) / divisor <= MAX_EXPERIENCE_YEARS);
}

export function safeExperience(value: unknown): string {
  return validExperience(value) ? String(value).trim() : '';
}
