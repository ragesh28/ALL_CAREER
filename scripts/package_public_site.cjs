'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

// Source shards and older immutable catalogs stay in Git. The website exports
// only the current catalog; existing clients can use their raw-GitHub fallback.
const PUBLIC_PATHS = [
  'index.html', 'walkin-search.html', 'about.html', 'string_theory.html', 'all_jobs.html',
  'big_company_jobs.html', 'career_explorer.html', 'practice.html',
  'all_questions.html', 'granular_jobs.html', 'top_companys.html',
  'top_companys.js', 'String_Theory.png', 'assets', 'logos',
  'data/big_company_jobs.json', 'data/leetcode_companies.json',
  'data/company_scraper2/latest.json', 'data/company_scraper2/ai_status.json',
  'data/company_scraper2/monitor.json', 'data/admin_metrics.json',
  'data/string_theory_metrics.json', 'workday_scraper/big_company_jobs.json',
  'workday_scraper/companies_links.json', 'data/index',
  'all_career_auto_apply.js', 'all_career_auto_apply.css', 'companies.js',
  'logos.js', 'logo3d.js', 'logo3d.css', 'top150.js', 'skills_map.json',
];

function packageSite(root, output, { maxBytes = 950 * 1024 * 1024 } = {}) {
  root = fs.realpathSync(root);
  output = path.resolve(output);
  if (!output.startsWith(root + path.sep)) throw new Error('Export must be inside the workspace');
  if (fs.existsSync(output)) throw new Error('Export destination must be new');
  fs.mkdirSync(output, { recursive: true });
  const copied = new Set();
  let bytes = 0;

  function copy(relative) {
    if (copied.has(relative)) return;
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).some(p => p === '..' || p === '.')) {
      throw new Error('Invalid public asset path: ' + relative);
    }
    const source = path.join(root, relative);
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error('Symbolic links are not public assets');
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(source)) copy(relative + '/' + name);
      return;
    }
    if (!stat.isFile() || /(?:\.(?:py|sql|sqlite|db)|\/whoami\.txt)$/i.test(relative)) {
      throw new Error('Unexpected private file in export: ' + relative);
    }
    bytes += stat.size;
    if (bytes > maxBytes) throw new Error('Pages export exceeds the 950 MiB budget');
    const target = path.join(output, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    copied.add(relative);
  }

  for (const relative of PUBLIC_PATHS) {
    if (fs.existsSync(path.join(root, relative))) copy(relative);
  }

  const visited = new Set();
  function catalog(relative) {
    if (visited.has(relative)) return;
    if (!/^data\/web\/[a-zA-Z0-9_./-]+\.json(?:\.gz)?$/.test(relative)) {
      throw new Error('Invalid catalog reference: ' + relative);
    }
    visited.add(relative);
    copy(relative); // Missing referenced files must fail publication.
    if (relative.startsWith('data/web/pages/')) return;
    let raw = fs.readFileSync(path.join(root, relative));
    if (relative.endsWith('.gz')) raw = gunzipSync(raw);
    const data = JSON.parse(raw.toString('utf8'));
    function visit(value) {
      if (typeof value === 'string' && value.startsWith('data/web/')) catalog(value);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') Object.values(value).forEach(visit);
    }
    visit(data);
  }

  for (const name of ['summary.json', 'latest.json', 'retention_report.json', 'collection_history.json']) {
    const relative = 'data/web/' + name;
    if (fs.existsSync(path.join(root, relative))) catalog(relative);
  }
  for (const required of ['index.html', 'walkin-search.html', 'about.html', 'data/web/summary.json', 'data/web/latest.json']) {
    if (!copied.has(required)) throw new Error('Missing required public asset: ' + required);
  }
  return { files: copied.size, catalogFiles: visited.size, bytes, mib: Math.round(bytes / 1048576) };
}

if (require.main === module) {
  console.log(JSON.stringify(packageSite(process.cwd(), process.argv[2] || 'site')));
}
module.exports = { packageSite };
