export interface PracticeCompany {
  name: string;
  count: number | null;
  aliases: string[];
  canonical?: boolean;
}

const reviewedNames: Record<string, string> = {
  arista: 'Arista Networks', aristanetworks: 'Arista Networks', blueorigin: 'Blue Origin',
  linkedin: 'LinkedIn', microsoft: 'Microsoft', google: 'Google', amazon: 'Amazon',
  meta: 'Meta', facebook: 'Meta', ibm: 'IBM', sap: 'SAP', tcs: 'TCS', npci: 'NPCI',
  amd: 'AMD', nvidia: 'NVIDIA', hcl: 'HCL', hcltech: 'HCLTech', atandt: 'AT&T',
  att: 'AT&T', sandpglobal: 'S&P Global', spglobal: 'S&P Global',
  mckinsey: 'McKinsey', doordash: 'DoorDash', bytedance: 'ByteDance',
  servicenow: 'ServiceNow', salesforce: 'Salesforce', paypal: 'PayPal',
  tiktok: 'TikTok', vmware: 'VMware', ebay: 'eBay', cloudflare: 'Cloudflare',
};

export function practiceCompanyKey(value: string): string {
  const key = String(value || '').normalize('NFKC').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '');
  const canonical = reviewedNames[key];
  return canonical ? canonical.normalize('NFKC').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '') : key;
}

export function practiceCompanyName(value: string): string {
  const key = practiceCompanyKey(value);
  return reviewedNames[key] || value.trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')
    .replace(/\b\p{L}/gu, letter => letter.toUpperCase());
}

// Counts can only be combined from distinct problem IDs, never by adding or
// choosing the largest of two alias counts whose overlap is unknown.
export function groupPracticeCompanies(rows: any[]): PracticeCompany[] {
  const groups = new Map<string, { rows: any[]; aliases: Set<string>; ids: Set<number>; complete: boolean }>();
  for (const item of rows) {
    const row = typeof item === 'string' ? { name: item } : item;
    if (!row || typeof row.name !== 'string' || !row.name.trim()) continue;
    const key = practiceCompanyKey(row.name);
    let group = groups.get(key);
    if (!group) groups.set(key, group = { rows: [], aliases: new Set(), ids: new Set(), complete: true });
    group.rows.push(row);
    for (const alias of [row.name, ...(Array.isArray(row.aliases) ? row.aliases : [])]) group.aliases.add(alias);
    const ids = Array.isArray(row.problem_ids) ? row.problem_ids : typeof row.problem_ids === 'string' ? row.problem_ids.split(',') : null;
    if (!ids) group.complete = false;
    else for (const id of ids) if (Number(id) > 0) group.ids.add(Number(id));
  }
  return [...groups.values()].map(group => {
    const preferred = [...group.aliases].sort((a, b) => {
      const quality = (s: string) => Number(!/[-_]/.test(s)) + Number(/[A-Z]/.test(s));
      return quality(b) - quality(a) || a.localeCompare(b);
    })[0];
    const row = group.rows[0];
    return { name: practiceCompanyName(preferred), aliases: [...group.aliases],
      canonical: group.rows.length === 1 && row.canonical === true,
      count: group.complete ? group.ids.size : group.rows.length === 1 && Number.isFinite(row.count) ? row.count : null };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
