import { groupPracticeCompanies, practiceCompanyKey } from '../../all-career-app/src/utils/practiceCompanies.ts';

export interface Env { DB: D1Database }
const headers = { 'Content-Type':'application/json', 'Access-Control-Allow-Origin':'*' };
const json = (value: unknown, status=200) => new Response(JSON.stringify(value), { status, headers });

function cacheKey(url: URL): Request {
  const key = new URL(url.origin+url.pathname);
  key.searchParams.set('schema','practice-companies-2');
  if (url.pathname === '/api/company') key.searchParams.set('name',practiceCompanyKey(url.searchParams.get('name')||''));
  if (url.pathname === '/api/topics') key.searchParams.set('topic',url.searchParams.get('topic')||'');
  return new Request(key.toString());
}
function catalogCompanyName(name: string): string {
  let value=name.trim();
  // Strip only whole, trailing legal suffixes, retaining the original label
  // in aliases so every database mapping remains reachable.
  const suffix=/[\s,_-]+(?:pvt\.?|private|inc\.?|incorporated|llc|llp|ltd\.?|limited|corp\.?|corporation|plc|pte\.?)\s*$/i;
  while (suffix.test(value)) value=value.replace(suffix,'').trim();
  if (value.replace(/[-_]+/g,' ').toLowerCase()==='aqr capital management') return 'AQR Capital Management';
  return value;
}
const CACHE_SECONDS = 1800;
async function remember(cache: Cache | undefined, request: Request, response: Response, ctx: ExecutionContext) {
  if (!cache || response.status !== 200) return;
  const saved = new Response(response.clone().body, response);
  saved.headers.set('Cache-Control',`public, max-age=${CACHE_SECONDS}`);
  ctx.waitUntil(cache.put(request,saved));
}
async function companies(env: Env, url: URL, cache: Cache | undefined, ctx: ExecutionContext) {
  const request = cacheKey(new URL('/api/companies',url.origin));
  const saved = cache ? await cache.match(request) : undefined;
  if (saved) return saved.json() as Promise<any[]>;
  // Return unique problem counts after combining punctuation/case aliases.
  // Joining problems excludes orphan mappings that cannot be opened.
  const {results} = await env.DB.prepare(`SELECT cp.company_name AS name,
    GROUP_CONCAT(DISTINCT cp.problem_id) AS problem_ids
    FROM company_problems cp JOIN problems p ON p.id=cp.problem_id
    GROUP BY cp.company_name ORDER BY cp.company_name`).all();
  const grouped = groupPracticeCompanies(results.map((row: any) => typeof row.name==='string'
    ? {...row,name:catalogCompanyName(row.name),aliases:[row.name]} : row)).map(company => ({...company,canonical:true}));
  await remember(cache,request,json(grouped),ctx);
  return grouped;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null,{headers:{...headers,
      'Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
    if (request.method !== 'GET') return json({error:'Method not allowed'},405);
    const publicPractice = ['/api/problems','/api/all_problems','/api/companies','/api/company','/api/topics'].includes(url.pathname);
    const cache = typeof caches === 'undefined' ? undefined : (caches as CacheStorage & { default: Cache }).default;
    const key = cacheKey(url);
    if (publicPractice && cache) {
      const saved = await cache.match(key);
      if (saved) return saved;
    }
    try {
      let response: Response;
      if (url.pathname === '/api/companies') return json(await companies(env,url,cache,ctx));
      if (url.pathname === '/api/all_problems') {
        const {results} = await env.DB.prepare(`SELECT p.id,p.title,p.url,p.difficulty,p.acceptance,
          MAX(cp.frequency) AS frequency, GROUP_CONCAT(DISTINCT pt.topic) AS topics_str
          FROM problems p LEFT JOIN company_problems cp ON p.id=cp.problem_id
          LEFT JOIN problem_topics pt ON p.id=pt.problem_id GROUP BY p.id ORDER BY p.id LIMIT 5000`).all();
        response=json(results);
      } else if (url.pathname === '/api/company') {
        const name = url.searchParams.get('name');
        if (!name?.trim()) return json({error:'Missing company name parameter'},400);
        const group = (await companies(env,url,cache,ctx)).find(company => practiceCompanyKey(company.name)===practiceCompanyKey(name)
          || company.aliases.some((alias: string) => practiceCompanyKey(alias)===practiceCompanyKey(name)));
        if (!group) return json([]);
        const aliases: string[] = group.aliases;
        if (!aliases.length || aliases.length>80) return json({error:'Company aliases could not be resolved safely'},400);
        const {results} = await env.DB.prepare(`SELECT p.*, MAX(cp.frequency) AS frequency,
          GROUP_CONCAT(DISTINCT pt.topic) AS topics_str
          FROM problems p JOIN company_problems cp ON p.id=cp.problem_id
          LEFT JOIN problem_topics pt ON p.id=pt.problem_id
          WHERE cp.company_name IN (${aliases.map(()=>'?').join(',')})
          GROUP BY p.id ORDER BY frequency DESC,p.id LIMIT 5000`).bind(...aliases).all();
        response=json(results);
      } else if (url.pathname === '/api/problems') {
        response=json((await env.DB.prepare('SELECT p.* FROM problems p ORDER BY p.id LIMIT 5000').all()).results);
      } else if (url.pathname === '/api/topics') {
        const topic=url.searchParams.get('topic');
        if (!topic) return json({error:'Missing topic parameter'},400);
        response=json((await env.DB.prepare(`SELECT DISTINCT p.* FROM problems p JOIN problem_topics pt ON p.id=pt.problem_id
          WHERE pt.topic=? ORDER BY p.id LIMIT 5000`).bind(topic).all()).results);
      } else return json({error:'Not found'},404);
      if (publicPractice) await remember(cache,key,response,ctx);
      return response;
    } catch {
      return json({error:'Practice data is temporarily unavailable. Please retry.'},503);
    }
  },
};
