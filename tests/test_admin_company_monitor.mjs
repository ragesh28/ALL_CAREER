import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the shipped dashboard, including rendering and successive fetches.
const elements=new Map();
const element=id=>{
  if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:'',value:id==='cm-filter'?'all':'',addEventListener(){}});
  return elements.get(id);
};
const failure={company:'Accenture',category:'source_error',explanation:'HTTP request failed',http_status:403};
let report={generatedAt:'2026-12-04T10:00:00Z',counts:{companies:1,source_issues:1},
  companies:[{company:'Accenture',category:'source_error',checks:[]}],source_failures:[failure]};
const window={addEventListener(){}};
const context={window,document:{readyState:'complete',visibilityState:'visible',
  getElementById:element,querySelectorAll:()=>[],addEventListener(){}},
  location:{hostname:'localhost'},fetch:async()=>({ok:true,json:async()=>structuredClone(report)}),
  setInterval(){},AbortSignal,URL,Date,Intl};
vm.runInNewContext(readFileSync(new URL('../assets/admin-company-monitor.js',import.meta.url),'utf8'),context);
await window.CompanyMonitor.refresh(true);
assert.match(element('cm-source-issues').innerHTML,/Accenture/);
report={...report,generatedAt:'2026-12-04T11:00:00Z',companies:[{company:'Accenture',category:'working',
  india_jobs:3,returned_records:3,recovered_at:'2026-12-04T11:00:00Z',checks:[]}]};
await window.CompanyMonitor.refresh(true);
assert.doesNotMatch(element('cm-source-issues').innerHTML,/Accenture/);
assert.match(element('cm-alternate-issues').innerHTML,/Accenture/);
assert.match(element('cm-companies').innerHTML,/Recovered/);
assert.equal(window.CompanyMonitor.snapshot().counts.source_issues,0);

// A lagging Pages copy must not revive an error already cleared by a newer report.
report={...report,generatedAt:'2026-12-04T10:30:00Z',companies:[{company:'Accenture',category:'source_error'}]};
await window.CompanyMonitor.refresh(true);
assert.equal(window.CompanyMonitor.snapshot().generatedAt,'2026-12-04T11:00:00Z');
assert.doesNotMatch(element('cm-source-issues').innerHTML,/Accenture/);

// A genuinely newer failed check remains visible; recovery is never permanent hiding.
report={...report,generatedAt:'2026-12-04T12:00:00Z'};
await window.CompanyMonitor.refresh(true);
assert.match(element('cm-source-issues').innerHTML,/Accenture/);
assert.equal(window.CompanyMonitor.snapshot().counts.source_issues,1);
console.log('Admin monitor: recovery, preserved history, stale snapshots and renewed failures passed.');
