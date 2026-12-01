(() => {
  'use strict';
  const number = value => Number.isFinite(value) ? value.toLocaleString('en-IN') : '—';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function chart(collection, title, id) {
    const days = collection.days || [];
    const maximum = Math.max(1, ...days.map(day => Number.isFinite(day.count) ? day.count : 0));
    const bars = days.map((day, index) => {
      const x = 38 + index * 78, height = Number.isFinite(day.count) ? 118 * day.count / maximum : 0;
      const text = Number.isFinite(day.count) ? number(day.count) : '—';
      const hint = `${day.day}: ${Number.isFinite(day.count) ? text + ' new jobs recorded' : 'Not recorded'}${day.partial ? ' · partial day' : ''}`;
      return `<g tabindex="0" role="img" aria-label="${escape(hint)}"><title>${escape(hint)}</title><rect class="jv-bar-track" x="${x}" y="35" width="42" height="126" rx="5"/>${Number.isFinite(day.count) ? `<rect class="jv-bar" x="${x}" y="${161-Math.max(2,height)}" width="42" height="${Math.max(2,height)}" rx="5"/>` : `<path class="jv-unknown" d="M${x+12} 148h18"/>`}<text x="${x+21}" y="${Number.isFinite(day.count) ? 152-Math.max(2,height) : 135}" class="jv-value">${escape(text)}</text><text x="${x+21}" y="184" class="jv-day">${escape(day.dayShort || '')}</text><text x="${x+21}" y="202" class="jv-date">${escape(day.day?.slice(5) || '')}</text></g>`;
    }).join('');
    return `<article class="jv-panel jv-panel--${id}" aria-labelledby="jv-${id}-heading"><div class="jv-panel-heading"><div><span class="jv-eyebrow">New jobs published</span><h3 id="jv-${id}-heading">${title}</h3></div><a class="jv-open" href="./#${id==='all'?'all_jobs':'big_company_jobs'}" aria-label="Open ${title}">View jobs <span aria-hidden="true">↗</span></a></div><dl class="jv-totals"><div><dt>Today</dt><dd>${number(collection.today)}</dd></div><div><dt>Last 7 days${collection.partial?' · recorded':''}</dt><dd>${number(collection.last7Days)}</dd></div><div><dt>Active listings</dt><dd>${number(collection.totalJobs)}</dd></div></dl><svg viewBox="0 0 590 218" role="img" aria-label="${title}: new jobs by day"><title>${title}: seven-day collection history</title>${bars || '<text x="295" y="110" class="jv-day">No daily publication history recorded yet.</text>'}</svg><p class="jv-coverage"><span class="jv-dot" aria-hidden="true"></span>${collection.recordedDays || 0} of 7 days recorded · IST <span>— means not recorded${days.some(day=>day.partial)?' · first observed day is partial':''}</span></p><p class="jv-scope">${escape(collection.scope || 'Daily publication tracking will appear after the next catalog build.')}</p></article>`;
  }
  window.JobVolume = {render(collections = {}) {
    const root = document.getElementById('job-volume-dashboard');
    if (root) root.innerHTML = `<div class="jv-heading"><div><span class="jv-eyebrow">Collection activity</span><h2>Two catalogs. Separate counts.</h2></div><span class="jv-window">Last 7 calendar days · India time</span></div><div class="jv-charts">${chart(collections.all_jobs || {},'All Jobs','all')}${chart(collections.big_company_jobs || {},'Big Company Jobs','company')}</div>`;
  }};
})();
