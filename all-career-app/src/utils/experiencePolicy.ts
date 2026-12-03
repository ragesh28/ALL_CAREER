export const MAX_EXPERIENCE_YEARS = 35;

/** Validate every endpoint; never drop a bad number or clamp OCR into eligibility. */
export function validExperience(value: unknown): boolean {
  if (value == null || typeof value === 'boolean') return false;
  const text = String(value).trim();
  if (!text || /(?:^|[^\d\s])\s*[-−]\s*\d/.test(text)) return false;
  const divisor = /month/i.test(text) && !/year|yr/i.test(text) ? 12 : 1;
  return (text.match(/\d+(?:\.\d+)?/g) || []).every(n => Number(n) / divisor <= MAX_EXPERIENCE_YEARS);
}

export function seniorRole(title = ''): boolean {
  if (/\b(?:intern(?:ship)?|trainee|assistant\s+to)\b/i.test(title)) return false;
  const role = title.split(/\b(?:supporting|reporting\s+to|working\s+with)\b/i)[0];
  return /\b(?:senior|sr\.?|principal|staff|manager|director|head|chief|vice\s+president)\b|\b(?:team|technical|tech|engineering|project)\s+lead\b|^lead\b(?!\s+generation)/i.test(role);
}

export function requiresPriorExperience(description = ''): boolean {
  const text = description.replace(/\b(?:no|without)\s+(?:prior\s+|previous\s+|work\s+|professional\s+|industry\s+)*experience\s*(?:is\s+)?(?:required|needed|necessary)?/gi, '');
  return /\b(?:experienced\s+(?:candidates|professionals)\s+(?:only|required)|prior\s+(?:industry\s+|work\s+|professional\s+)?experience\s+(?:is\s+)?(?:required|mandatory)|demonstrated\s+(?:industry|professional|work)\s+experience)\b/i.test(text);
}

export function safeExperience(value: unknown, title = '', description = ''): string {
  if (!validExperience(value)) return '';
  const text = String(value).trim();
  if (/^freshers?\s*[/|&]\s*experienced$/i.test(text)) return '';
  const numbers = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const zero = numbers.length ? Math.max(...numbers) === 0 : /\bfreshers?|entry.level|no\s+(?:prior\s+|work\s+)*experience\b/i.test(text);
  if (zero && (seniorRole(title) || requiresPriorExperience(description))) return '';
  return text;
}
