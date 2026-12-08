'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { packageSite } = require('../scripts/package_public_site.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'career-public-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(relative, data) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.isBuffer(data) ? data : typeof data === 'string' ? data : JSON.stringify(data));
  }
  put('index.html', 'app'); put('about.html', 'about'); put('walkin-search.html', 'finder');
  put('data/web/summary.json', { manifest: 'data/web/manifest-current.json.gz', filtered_catalog: 'data/web/filtered-current.json.gz' });
  put('data/web/latest.json', []);
  put('data/web/manifest-current.json.gz', gzipSync(JSON.stringify({ pages: [{ path: 'data/web/pages/current.json.gz' }] })));
  put('data/web/filtered-current.json.gz', gzipSync(JSON.stringify({ queries: { freshers: { pages: ['data/web/pages/prepared.json.gz'] } } })));
  put('data/web/pages/current.json.gz', gzipSync('[]'));
  put('data/web/pages/prepared.json.gz', gzipSync('[]'));
  return { root, put, out: path.join(root, 'site') };
}

test('exports all reachable catalog pages and static assets without raw shards or obsolete catalogs', t => {
  const f = fixture(t);
  f.put('data/web/pages/obsolete.json.gz', 'old');
  f.put('data/jobs/engineer/naukri_chennai.json', 'source receipt');
  f.put('data/job_archives/source.jsonl', 'archive receipt');
  f.put('data/web/retention.json', { private: 'bookkeeping' });
  f.put('assets/app.js', 'bundle');
  f.put('walkin-search.html', '<script src="./assets/walkin-search.js"></script>');
  f.put('assets/walkin-search.js', 'walk-in finder');
  const report = packageSite(f.root, f.out);
  assert.equal(report.catalogFiles, 6);
  for (const p of ['pages/current.json.gz', 'pages/prepared.json.gz', 'filtered-current.json.gz']) assert.ok(fs.existsSync(path.join(f.out, 'data/web', p)));
  for (const p of ['data/jobs', 'data/job_archives', 'data/web/retention.json', 'data/web/pages/obsolete.json.gz']) assert.ok(!fs.existsSync(path.join(f.out, p)));
  assert.equal(fs.readFileSync(path.join(f.root, 'data/jobs/engineer/naukri_chennai.json'), 'utf8'), 'source receipt');
  assert.ok(fs.existsSync(path.join(f.out, 'assets/app.js')));
  assert.ok(fs.existsSync(path.join(f.out, 'walkin-search.html')));
  assert.ok(fs.existsSync(path.join(f.out, 'assets/walkin-search.js')));
});

test('fails before deploying an incomplete prepared filter', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.root, 'data/web/pages/prepared.json.gz'));
  assert.throws(() => packageSite(f.root, f.out), /ENOENT/);
});

test('rejects references outside the public catalog', t => {
  const f = fixture(t);
  f.put('data/web/summary.json', { manifest: 'data/web/../../private.json' });
  assert.throws(() => packageSite(f.root, f.out), /Invalid public asset path/);
});

test('fails a size overflow before copying the oversized file', t => {
  const f = fixture(t);
  f.put('assets/oversized.js', Buffer.alloc(100));
  assert.throws(() => packageSite(f.root, f.out, { maxBytes: 50 }), /budget/);
  assert.ok(!fs.existsSync(path.join(f.out, 'assets/oversized.js')));
});

test('refuses an existing export and prevents self-copying', t => {
  const f = fixture(t);
  assert.throws(() => packageSite(f.root, f.root), /inside the workspace/);
  fs.mkdirSync(f.out);
  assert.throws(() => packageSite(f.root, f.out), /must be new/);
});


test('fails before publication if the Walk-in Finder entry page is missing', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.root, 'walkin-search.html'));
  assert.throws(() => packageSite(f.root, f.out), /Missing required public asset: walkin-search.html/);
});
