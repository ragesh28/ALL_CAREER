(() => {
  'use strict';
  const labels={working:'Returned jobs',no_openings:'No current openings',no_india_listings:'No India listings',source_error:'Source error',needs_review:'Needs review',provider_issue:'Provider dependency',not_checked:'Not checked',verified:'Credential verified',rejected:'Credential access rejected',model_failed:'Model / endpoint unavailable',quota_exhausted:'Quota exhausted',daily_quota_exhausted:'Daily quota exhausted',rate_limited:'Rate limited',authentication_failed:'Authentication rejected',provider_access_denied:'Provider access denied',network_error:'Connection error',invalid_response:'Invalid model response'};
  const paths={building:'M3 21h18M5 21V5l7-3 7 3v16M9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01',refresh:'M20 7v5h-5M4 17v-5h5M6.1 7A7 7 0 0 1 18 5l2 2M4 17l2 2a7 7 0 0 0 11.9-2',alert:'m12 3 10 18H2L12 3Zm0 6v5m0 3h.01',key:'M15 7a4 4 0 1 1-2 7l-7 7H3v-3l7-7a4 4 0 0 1 5-4Zm2 3h.01',search:'m21 21-4.4-4.4M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',shield:'m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Zm-4 9 3 3 5-6'};
  const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="cm-icon"><path d="${paths[name]||paths.building}"/></svg>`;
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const number=value=>Number.isFinite(value)?value.toLocaleString():'—';
  const time=value=>{const date=new Date(value);return value&&!Number.isNaN(date.getTime())?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(date)+' IST':'Not recorded';};
  const link=value=>{try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?escape(url.href):'';}catch{return '';}};
  const badge=(state,text)=>`<span class="cm-status cm-status--${/^[a-z_]+$/.test(state||'')?state:'not_checked'}">${escape(text||labels[state]||String(state||'not checked').replaceAll('_',' '))}</span>`;
  let data=null,lastLoad=0,pending=null;
  const root=()=>document.getElementById('company-monitor');
  async function read(path){
    const local=location.hostname==='127.0.0.1'||location.hostname==='localhost';
    const raw='https://raw.githubusercontent.com/ragesh28/ALL_CAREER/main/'+path;
    for(const url of local?[path,raw]:[raw,path]){
      try{const response=await fetch(url+'?v='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(12000)});if(response.ok)return await response.json();}catch{}
    }
    throw new Error('The recorded report could not be loaded.');
  }
  function reconcile(report){
    if(!Array.isArray(report.companies)||!Number.isFinite(Date.parse(report.generatedAt)))throw new Error('Invalid report');
    const healthy=new Set(report.companies.filter(row=>!row.stale&&['working','no_openings','no_india_listings'].includes(row.category)).map(row=>row.company));
    const recorded=report.source_failures||[];
    const source=recorded.filter(row=>!healthy.has(row.company));
    const alternate=[...(report.alternate_route_failures||[]),...recorded.filter(row=>healthy.has(row.company))];
    return {...report,source_failures:source,alternate_route_failures:alternate,counts:{...report.counts,source_issues:new Set(source.map(row=>row.company)).size}};
  }
  function issueLists(){
    const source=data.source_failures||[];
    const grouped=new Map();
    source.forEach(row=>grouped.set(row.company,[...(grouped.get(row.company)||[]),row]));
    const route=row=>`<li>${badge(row.category)}<small>${escape(row.explanation)}${row.http_status?' · HTTP '+number(row.http_status):''}</small><small>${escape(row.workflow||row.source||'Collection route')} · ${time(row.checked_at)}${link(row.run_url)?' · <a class="cm-link" href="'+link(row.run_url)+'" target="_blank" rel="noopener noreferrer">Run evidence</a>':''}</small></li>`;
    const opened=new Map([...document.querySelectorAll('#cm-source-issues details[data-issue-day]')].map(node=>[node.dataset.issueDay,node.open]));
    const dayOf=row=>{
      if (/^\d{4}-\d{2}-\d{2}$/.test(row.issue_day||'')) return row.issue_day;
      const date=new Date(row.first_failed_at||row.checked_at);
      return Number.isFinite(date.getTime())?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date):'unknown';
    };
    const days=new Map();
    [...grouped].forEach(([company,checks])=>{
      const first=checks.find(row=>row.first_failed_at)||checks[0], day=dayOf(first);
      if(!days.has(day))days.set(day,[]);
      days.get(day).push({company,checks,first});
    });
    let position=0;
    document.getElementById('cm-source-issue-count').textContent=number(grouped.size);
    document.getElementById('cm-attention-total').textContent=number(grouped.size)+' needing attention';
    document.getElementById('cm-source-issues').innerHTML=days.size?[...days].sort(([a],[b])=>a==='unknown'?1:b==='unknown'?-1:b.localeCompare(a)).map(([day,items])=>{
      const title=day==='unknown'?'Date not recorded':day.split('-').reverse().join('/');
      return `<li class="cm-issue-date-group"><details data-issue-day="${escape(day)}" ${opened.get(day)!==false?'open':''}><summary class="cm-panel-summary"><span>${escape(title)} <span class="cm-count-badge">${number(items.length)} ${items.length===1?'company':'companies'}</span></span><span aria-hidden="true">⌄</span></summary><ol class="cm-dated-companies">${items.sort((a,b)=>(Date.parse(b.first.first_failed_at||b.first.checked_at)||0)-(Date.parse(a.first.first_failed_at||a.first.checked_at)||0)||a.company.localeCompare(b.company)).map(({company,checks,first})=>`<li class="cm-source-company"><div class="cm-issue-company-heading"><span class="cm-issue-number">${++position}</span><strong>${escape(company)}</strong></div><small>${first.tracking_baseline?'Tracking started':'Issue first recorded'} ${escape(title)} · India time</small>${checks.length===1?route(checks[0]).replace(/^<li>|<\/li>$/g,''):`<details class="cm-checks"><summary>${checks.length} collection routes need review</summary><ul>${checks.map(route).join('')}</ul></details>`}</li>`).join('')}</ol></details></li>`;
    }).join(''):'<li>No unresolved company source issues. Daily checks continue.</li>';
    const alternate=document.getElementById('cm-alternate-issues');
    const warnings=data.alternate_route_failures||[];
    if(alternate) alternate.innerHTML=warnings.length?`<details class="cm-alternate"><summary>${new Set(warnings.map(row=>row.company)).size} companies have another verified route · view alternate-route warnings</summary><p class="cm-note">These failures remain recorded. Another recent route returned jobs or verified a complete feed for each company.</p><ul class="cm-issue-list">${warnings.map(row=>`<li><strong>${escape(row.company)}</strong>${route(row).replace(/^<li>|<\/li>$/g,'')}</li>`).join('')}</ul></details>`:'';
    const providers=data.provider_issues||[];
    document.getElementById('cm-provider-issues').innerHTML=providers.length?providers.map(row=>`<li><strong>${escape(row.label)}</strong> ${badge(row.status)}<small>${escape(row.secret_name||'')} · ${row.http_status?'HTTP '+number(row.http_status):escape(row.reason||'Connection could not be verified')}</small><small>${row.quota_measured?number(row.remaining)+' provider credits reported remaining':'Credit balance not reported'} · ${time(data.proxy_checked_at)}</small></li>`).join(''):'<li>No provider errors recorded'+(data.proxy_checked_at?' at '+time(data.proxy_checked_at):'; run a proxy health check to measure them')+'.</li>';
  }
  function rows(){
    if(!data||!root())return;
    const query=document.getElementById('cm-search').value.trim().toLowerCase();
    const filter=document.getElementById('cm-filter').value;
    const companies=data.companies||[];
    const matches=companies.filter(row=>(!query||[row.company,...(row.workflows||[]),...(row.sources||[]).map(source=>source.method)].join(' ').toLowerCase().includes(query))&&
      (filter==='all'||filter==='issues'&&['source_error','needs_review'].includes(row.category)||row.category===filter));
    document.getElementById('cm-count').textContent=`Showing ${matches.length.toLocaleString()} of ${companies.length.toLocaleString()} companies`;
    document.getElementById('cm-companies').innerHTML=matches.map(row=>{
      const checks=row.checks||[];
      const career=link(row.career_url);
      const details=checks.length?`<details class="cm-checks"><summary>${checks.length} recorded collection ${checks.length===1?'route':'routes'}</summary><ul>${checks.map(check=>`<li>${escape(check.workflow||check.source||'Collection route')} · ${escape(labels[check.category]||check.category)}${check.stale?' · older result':''}<br>${time(check.checked_at)}${link(check.run_url)?' · <a class="cm-link" href="'+link(check.run_url)+'" target="_blank" rel="noopener noreferrer">Open run</a>':''}</li>`).join('')}</ul></details>`:'';
      return `<tr><td><span class="cm-company-name">${escape(row.company)}</span>${career?`<a class="cm-link" href="${career}" target="_blank" rel="noopener noreferrer">Career / API source ↗</a>`:''}<span class="cm-secondary">${escape([...new Set((row.sources||[]).map(source=>source.method))].join(' · '))}</span>${details}</td><td>${badge(row.category)}<span class="cm-secondary">${escape(row.explanation)}</span>${row.collection_paused?'<span class="cm-paused">Collection paused · daily recovery check continues</span>':''}${row.recovered_at?`<span class="cm-recovered">Recovered ${time(row.recovered_at)}</span>`:''}</td><td class="cm-numeric">${number(row.returned_records??row.india_jobs)}${Number.isFinite(row.india_jobs)?`<span class="cm-secondary">${number(row.india_jobs)} India records</span>`:''}</td><td class="cm-numeric">${number(row.saved_jobs)}</td><td class="cm-numeric">${number(row.new_jobs)}</td><td><span class="cm-numeric">${number(row.descriptions_read)} read</span><span class="cm-secondary">${number(row.ai_enriched)} AI enriched</span></td><td>${time(row.checked_at)}</td></tr>`;
    }).join('')||'<tr><td colspan="7" class="cm-empty">No companies match these filters.</td></tr>';
  }
  function ai(){
    const report=data.ai||{},profiles=report.profiles||[],providers=report.providers||[];
    document.getElementById('cm-ai-note').textContent=`Counters for ${report.date||'an unrecorded date'} (UTC day). Job inference and health inference are counted separately. Credit balances are measured only when the provider reports them.${report.configuration_errors?.length?' '+report.configuration_errors.length+' configuration entries need correction.':''}`;
    document.getElementById('cm-ai-providers').innerHTML=providers.map(provider=>{
      const rows=profiles.filter(row=>row.provider===provider.provider);
      const pause=provider.retry_at&&Date.parse(provider.retry_at)>Date.now()?`<p class="cm-note">Inference paused until ${time(provider.retry_at)}. Jobs continue saving with available source metadata.</p>`:'';
      return `<details class="cm-provider" ><summary><span class="cm-provider-title"><strong>${escape(provider.provider.toUpperCase())}</strong><span>${number(provider.configured)} configured · ${number(provider.working)} model-working</span></span><span class="cm-secondary">${number(provider.used_for_jobs)} profiles used for jobs · ${number(provider.job_calls)} job calls · ${number(provider.health_calls)} health calls</span></summary>${pause}${rows.map(row=>`<div class="cm-profile"><div class="cm-profile-header"><strong>Profile ${number(row.slot)}</strong>${badge(row.status,row.status==='working'?'Model working':undefined)}</div><p>${badge(row.credential_status||'not_checked',row.credential_status==='verified'?'Credential verified':row.credential_status==='rejected'?'Credential access rejected':'Credential not verified')} · Checked ${time(row.credential_checked_at||row.checked_at)}</p><p>${number(row.extraction_calls??Math.max(0,(row.calls||0)-(row.probe_calls||0)))} job inference calls · ${number(row.probe_calls||0)} health inference calls</p><div class="cm-models">${Object.entries(row.models||{}).map(([model,state])=>escape(model)+' · '+escape(state.replaceAll('_',' '))).join('<br>')||'No inference model checked yet.'}</div>${row.available_models?.length?`<details class="cm-checks"><summary>${number(row.available_models.length)} models listed by provider</summary><p class="cm-models">${row.available_models.map(escape).join('<br>')}</p></details>`:''}${Object.keys(row.contract_checks||{}).length?`<details class="cm-checks"><summary>Fresher / not-mentioned tests</summary><p class="cm-models">${Object.entries(row.contract_checks).map(([model,checks])=>escape(model)+'<br>'+Object.entries(checks).map(([name,result])=>escape(name.replaceAll('_',' '))+': '+escape(result)).join(' · ')).join('<br><br>')}</p></details>`:''}${row.retry_at?'<p>Earliest inference retry: '+time(row.retry_at)+'</p>':''}${row.token_usage_measured?'<p>'+number(row.input_tokens)+' input tokens · '+number(row.output_tokens)+' output tokens reported</p>':''}</div>`).join('')||'<div class="cm-profile cm-note">No configured profiles were reported.</div>'}</details>`;
    }).join('')||'<p class="cm-note">No AI health report has been published.</p>';
  }
  function retention(){
    const company=data.retention||{},all=data.retention_all_jobs||{};
    document.getElementById('cm-retention').innerHTML=`<div class="cm-panel"><h3>${icon('shield')}Big Company Jobs · ${number(company.days)} days</h3><p class="cm-note"><strong>${number(company.catalog_total)}</strong> active catalog records · <strong>${number(company.overdue_listings)}</strong> overdue records found</p><p class="cm-note">${number(company.retained_id_count)} retained identity records, including ${number(company.expired_ids_retained)} expired identities. ${number(company.description_rows)} public records contain a full-description field.</p><p class="cm-note">${escape(company.policy||'')}</p></div><div class="cm-panel"><h3>${icon('shield')}All Jobs · 30 days</h3><p class="cm-note">${all.generated_at?'Last verified '+time(all.generated_at):'No retention publication report recorded yet.'}</p><p class="cm-note">${number(all.jobs_deleted)} jobs expired from the previous public search snapshot. ${number(all.active_jobs)} active search records.</p><p class="cm-note"><strong>${number(all.deleted_today)}</strong> recorded deletions today (IST) across ${number(all.measured_runs_today)} measured runs.</p><p class="cm-note">Historical records preserve duplicate detection and save recovery. Expired listings are excluded from active search indexes.</p></div>`;
  }
  function recovery(){
    const report=data.experience_recovery||{},counts=report.counts||{};
    const summary=document.getElementById('cm-recovery-summary');
    if(!summary)return;
    summary.innerHTML=[['Experience recovered',counts.mentioned||0,'success'],['Not mentioned',counts.not_mentioned||0,'complete'],['Description failed',counts.description_error||0,'error'],['AI unresolved',counts.ai_error||0,'error'],['Waiting for API / budget',counts.deferred||0,'pending']].map(([label,count,state])=>`<div class="cm-recovery-metric cm-recovery-metric--${state}"><strong>${number(count)}</strong><span>${escape(label)}</span></div>`).join('');
    document.getElementById('cm-recovery-issues').innerHTML=(report.issues||[]).map(row=>{
      const state=row.status==='description_error'?'Description unavailable':row.status==='ai_error'?'Experience unknown after 3 AI attempts':'Waiting for API / workflow budget';
      const href=link(row.url);
      return `<li><div class="cm-recovery-row"><div><strong>${escape(row.company)} · ${escape(row.title)}</strong><small>${escape(state)} · ${time(row.updated_at)}</small></div>${href?`<a class="cm-button" href="${href}" target="_blank" rel="noopener noreferrer">Original job ↗</a>`:''}</div><small>${number(row.description_attempts||0)} description reads · ${number(row.description_failures||0)}/3 failed reads · ${number(row.ai_attempts||0)}/3 AI attempts</small>${row.attempt_log?.length?`<details class="cm-checks"><summary>View extraction attempts</summary><ul>${row.attempt_log.map(item=>`<li>Attempt ${number(item.attempt)} · ${escape(item.tier)} · ${escape(item.provider)}<br>${escape(item.model)} · ${escape(String(item.outcome||'').replaceAll('_',' '))}</li>`).join('')}</ul></details>`:''}</li>`;
    }).join('')||'<li>No active jobs have a recorded recovery error. Jobs with no stated requirement are counted separately above.</li>';
  }
  function render(){
    const counts=data.counts||{},sourceFailures=data.source_failures||[];
    document.getElementById('cm-stats').innerHTML=[['Tracked employers',counts.companies],['Returning jobs',counts.working||0],['Companies needing attention',counts.source_issues??new Set(sourceFailures.map(row=>row.company)).size],['Provider issues',counts.provider_issues||0]].map(([title,count])=>`<div class="cm-stat"><strong>${number(count)}</strong><span>${escape(title)}</span></div>`).join('');
    document.getElementById('cm-updated').textContent='Report updated '+time(data.generatedAt)+' · Automatically checked every minute. Recovered companies leave the attention list.';
    issueLists();rows();ai();recovery();retention();
  }
  async function refresh(force=false){
    if(!root())return;
    if(pending)return pending;
    if(!force&&Date.now()-lastLoad<30000)return;
    pending=(async()=>{try{const next=reconcile(await read('data/company_scraper2/monitor.json'));if(!data||Date.parse(next.generatedAt)>=Date.parse(data.generatedAt))data=next;lastLoad=Date.now();render();}catch{document.getElementById('cm-updated').textContent='The company report is not available yet. Open Workflow Health & Telemetry Monitor to publish it.';}finally{pending=null;}})();
    return pending;
  }
  function init(){
    if(!root())return;
    document.querySelectorAll('[data-cm-icon]').forEach(node=>{node.innerHTML=icon(node.dataset.cmIcon);});
    document.getElementById('cm-search').addEventListener('input',rows);
    document.getElementById('cm-filter').addEventListener('change',rows);
    document.getElementById('cm-refresh').addEventListener('click',()=>void refresh(true));
    window.CompanyMonitor={refresh,snapshot:()=>data};
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void refresh();});
    window.addEventListener('focus',()=>void refresh());
    void refresh();
    setInterval(()=>{if(document.visibilityState==='visible')void refresh();},60000);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
