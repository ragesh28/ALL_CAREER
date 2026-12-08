import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUpRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Globe2, MapPin, Plus, Search, SlidersHorizontal, X, BriefcaseBusiness } from 'lucide-react';
import { CITIES, DEFAULT_FILTERS, ROLE_GROUPS, SOURCES, buildQuery, cleanRole, dateError, dateLabel, daysInMonth, previousDay, readableDate, savedRoles, timeFilter, todayInIndia, toggleSource } from './search';
import type { SearchFilters, SourceId } from './search';
import './walkin-search.css';

const ROLE_STORAGE = 'all-career.walkin-search.custom-roles.v1';
type Panel = 'sources' | 'role' | 'city' | 'date';

function Filter({ name, title, value, icon: Icon, panel, setPanel, children, expanded = false }: {
  name: Panel; title: string; value: string; icon: typeof Search;
  panel: Panel | null; setPanel: (panel: Panel | null) => void; children: React.ReactNode; expanded?: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const open = panel === name;
  const [placement, setPlacement] = useState<React.CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(name === 'date' ? 354 : name === 'role' ? 352 : 316, innerWidth - 24);
      const below = innerHeight - rect.bottom - 20;
      const above = rect.top - 20;
      const down = below >= 350 || below >= above;
      const calendarHeight = Math.min(580, innerHeight - 32);
      setPlacement({
        width, maxHeight: Math.max(150, Math.min(430, down ? below : above)),
        left: Math.max(12, Math.min(rect.left, innerWidth - width - 12)),
        ...(expanded && Math.max(below, above) < 580
          ? { maxHeight: calendarHeight, top: (innerHeight - calendarHeight) / 2 }
          : down ? { top: rect.bottom + 10 } : { bottom: innerHeight - rect.top + 10 }),
      });
    };
    position();
    window.addEventListener('resize', position);
    // Close when the page moves, so the popup never drifts away from its field.
    const moved = (event: Event) => { if (!popup.current?.contains(event.target as Node)) setPanel(null); };
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) setPanel(null);
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setPanel(null); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', keys);
    window.addEventListener('scroll', moved, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', moved, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', keys);
    };
  }, [open, name, setPanel, expanded]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => popup.current?.querySelector<HTMLElement>('input, button')?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open]);

  return <div className={`wf-filter${open ? ' is-open' : ''}`}>
    <button ref={trigger} type="button" className="wf-filter-trigger" aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => setPanel(open ? null : name)}>
      <span className="wf-filter-icon"><Icon size={19} strokeWidth={1.7} aria-hidden="true" /></span>
      <span className="wf-filter-copy"><span className="wf-filter-label">{title}</span><span className="wf-filter-value">{value}</span></span>
      <ChevronDown size={16} strokeWidth={1.7} className="wf-chevron" aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={popup} id={id} className={`wf-popup wf-popup--${name}`} role="dialog" aria-label={`${title} filter`} style={placement}>
      <div className="wf-popup-heading"><strong>{title}</strong><button type="button" className="wf-icon-button" aria-label={`Close ${title} filter`} onClick={() => { setPanel(null); trigger.current?.focus(); }}><X size={17} /></button></div>
      {children}
    </div>, document.body)}
  </div>;
}

function Option({ selected, children, onClick }: { selected: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button type="button" className={`wf-option${selected ? ' is-selected' : ''}`} aria-pressed={selected} onClick={onClick}>
    <span>{children}</span><span className="wf-option-check" aria-hidden="true">{selected && <Check size={14} strokeWidth={2.2} />}</span>
  </button>;
}

function Calendar({ from, to, onChange }: { from: string; to: string; onChange: (changes: Partial<SearchFilters>) => void }) {
  const [field, setField] = useState<'from' | 'to'>('from');
  const initial = (from || todayInIndia()).split('-').map(Number);
  const [year, setYear] = useState(initial[0]);
  const [month, setMonth] = useState(initial[1] - 1);
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const date = new Date(0); date.setUTCFullYear(year, month, 1);
  const offset = (date.getUTCDay() + 6) % 7;
  const count = daysInMonth(year, month);
  const move = (direction: number) => {
    const next = month + direction;
    if (next < 0 && year > 1) { setYear(year - 1); setMonth(11); }
    else if (next > 11 && year < 9999) { setYear(year + 1); setMonth(0); }
    else if (next >= 0 && next <= 11) setMonth(next);
  };
  return <section className="wf-calendar" aria-label="Custom date range">
    <div className="wf-date-fields">
      <label className={field === 'from' ? 'is-active' : ''}>From<input aria-label="From date" type="date" min="0001-01-01" max="9999-12-31" value={from} onFocus={() => setField('from')} onChange={e => onChange({ from: e.target.value })} /></label>
      <label className={field === 'to' ? 'is-active' : ''}>To <span>(optional)</span><input aria-label="To date" type="date" min="0001-01-01" max="9999-12-31" value={to} onFocus={() => setField('to')} onChange={e => onChange({ to: e.target.value })} /></label>
    </div>
    <p className="wf-calendar-hint">Choose a {field === 'from' ? 'start' : 'finish'} date below.</p>
    <div className="wf-month-controls">
      <button type="button" className="wf-icon-button" aria-label="Previous month" disabled={year === 1 && month === 0} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
      <select aria-label="Calendar month" value={month} onChange={e => setMonth(Number(e.target.value))}>{monthNames.map((name, i) => <option key={name} value={i}>{name}</option>)}</select>
      <input aria-label="Calendar year" type="number" min="1" max="9999" value={year} onChange={e => { const value = Number(e.target.value); if (Number.isInteger(value) && value >= 1 && value <= 9999) setYear(value); }} />
      <button type="button" className="wf-icon-button" aria-label="Next month" disabled={year === 9999 && month === 11} onClick={() => move(1)}><ChevronRight size={17} /></button>
    </div>
    <div className="wf-calendar-grid">
      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((name, i) => <span key={`week-${i}`} className="wf-weekday" aria-hidden="true">{name}</span>)}
      {Array.from({ length: offset }, (_, i) => <span key={`empty-${i}`} />)}
      {Array.from({ length: count }, (_, i) => {
        const iso = `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
        const selected = iso === from || iso === to;
        return <button key={iso} type="button" aria-label={readableDate(iso)} aria-pressed={selected}
          className={`wf-day${selected ? ' is-selected' : ''}${from && to && iso > from && iso < to ? ' is-between' : ''}`}
          onClick={() => onChange({ [field]: iso })}>{i + 1}</button>;
      })}
    </div>
    {to && <button type="button" className="wf-text-button" onClick={() => onChange({ to: '' })}>Remove end date</button>}
    <p className="wf-calendar-hint">Leave the end date empty to search after your start date.</p>
  </section>;
}

export function WalkinSearch() {
  const [filters, setFilters] = useState<SearchFilters>({ ...DEFAULT_FILTERS, sources: ['others'] });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [manualQuery, setManualQuery] = useState<string | null>(null);
  const [roleSearch, setRoleSearch] = useState('');
  const [citySearch, setCitySearch] = useState('');
  const [custom, setCustom] = useState<string[]>(() => {
    try { return savedRoles(JSON.parse(localStorage.getItem(ROLE_STORAGE) || '[]')); } catch { return []; }
  });
  const [notice, setNotice] = useState('');
  const queryInput = useRef<HTMLInputElement>(null);
  const generated = useMemo(() => buildQuery(filters), [filters]);
  const query = manualQuery ?? generated;
  const error = dateError(filters);
  const selectedSources = SOURCES.filter(source => filters.sources.includes(source.id));
  const sourceLabel = filters.sources.includes('others') ? 'Others · all sources' : selectedSources.map(source => source.label).join(' + ');
  const cityOptions = CITIES.filter(city => [city.name, ...(city.aliases || [])].some(name => name.toLowerCase().includes(citySearch.toLowerCase())));

  useEffect(() => {
    if (queryInput.current) queryInput.current.scrollLeft = 0;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = queryInput.current?.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
    return () => animation?.cancel();
  }, [generated, filters.date, filters.from, filters.to]);

  const update = (changes: Partial<SearchFilters>) => {
    setFilters(previous => ({ ...previous, ...changes })); setManualQuery(null); setNotice('');
  };
  const storeRoles = (next: string[]) => {
    setCustom(next);
    try { localStorage.setItem(ROLE_STORAGE, JSON.stringify(next)); return true; } catch { return false; }
  };
  const addRole = () => {
    const role = cleanRole(roleSearch);
    if (!role) return;
    const next = savedRoles([role, ...custom]);
    const saved = storeRoles(next);
    update({ role }); setRoleSearch(''); setPanel(null);
    setNotice(saved ? `“${role}” saved on this device.` : 'Role selected. This browser could not save it for next time.');
  };
  const selectRole = (role: string) => { update({ role }); setRoleSearch(''); setPanel(null); };
  const changed = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS) || manualQuery !== null;
  const reset = () => { setFilters({ ...DEFAULT_FILTERS, sources: ['others'] }); setManualQuery(null); setRoleSearch(''); setCitySearch(''); setPanel(null); setNotice('Filters reset. Your saved custom roles are kept.'); };

  return <div className="wf-page">
    <a href="#walkin-query" className="wf-skip">Skip to search</a>
    <header className="wf-header">
      <a href="./" className="wf-brand" aria-label="All Career home"><img src="./String_Theory.png" width="34" height="34" alt="" /><span>ALL<span className="wf-brand-separator">_</span>CAREER</span></a>
      <a href="./#all_jobs" className="wf-back"><ArrowLeft size={15} aria-hidden="true" />Back to All Jobs</a>
    </header>

    <main className="wf-main">
      <section className="wf-intro" aria-labelledby="wf-title">
        <span className="wf-kicker"><span className="wf-kicker-line" />WALK-IN FINDER</span>
        <h1 id="wf-title">A new way to find your <span>next walk-in.</span></h1>
        <p>Fresh hiring posters. Your city. The work you want.</p>
      </section>

      <form className="wf-search-form" role="search" aria-label="Search walk-in job images" action="https://www.google.com/search" method="get" target="_blank" rel="noopener noreferrer"
        onSubmit={event => { if (error || !query.trim()) { event.preventDefault(); return; } setPanel(null); }}>
        <div className="wf-query-label"><label htmlFor="walkin-query">Your search query</label><span>GOOGLE IMAGES · {dateLabel(filters)}</span></div>
        <div className="wf-query-shell">
          <Search className="wf-query-icon" size={24} strokeWidth={1.7} aria-hidden="true" />
          <input id="walkin-query" name="q" ref={queryInput} type="search" aria-label="Search query" spellCheck={false} autoComplete="off" maxLength={1000} value={query} onChange={e => setManualQuery(e.target.value)} required />
        </div>
        <input type="hidden" name="udm" value="2" /><input type="hidden" name="tbs" value={timeFilter(filters)} />

        <div className="wf-toolbar-heading"><span><SlidersHorizontal size={13} aria-hidden="true" />Make it your search</span><button className="wf-text-button wf-reset" type="button" disabled={!changed} onClick={reset}>Reset filters</button></div>
        <div className="wf-filters">
          <Filter name="sources" title="Source" value={sourceLabel} icon={Globe2} panel={panel} setPanel={setPanel}>
            <p className="wf-popup-note">Choose one or several platforms.</p>
            <div className="wf-options">
              {SOURCES.map(source => <label key={source.id} className={`wf-option wf-source-option${filters.sources.includes(source.id) ? ' is-selected' : ''}`}>
                <span><strong>{source.label}</strong>{source.id === 'others' && <small>Search across the whole web</small>}</span>
                <input type="checkbox" aria-label={source.label} checked={filters.sources.includes(source.id)} onChange={() => update({ sources: toggleSource(filters.sources, source.id as SourceId) })} />
              </label>)}
            </div>
            <p className="wf-popup-note wf-popup-footnote">Choosing a platform clears Others. Choose Others to search all sources again.</p>
          </Filter>

          <Filter name="role" title="Role" value={filters.role || 'All roles'} icon={BriefcaseBusiness} panel={panel} setPanel={setPanel}>
            <div className="wf-popup-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Find or add a role" placeholder="Find or add a custom role" maxLength={80} value={roleSearch} onChange={e => setRoleSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addRole(); } }} /></div>
            <button type="button" className="wf-add-role" onClick={addRole} disabled={!cleanRole(roleSearch)}><Plus size={16} aria-hidden="true" />{roleSearch.trim() ? `Save “${cleanRole(roleSearch)}”` : 'Add a custom role'}<small>On this device</small></button>
            <div className="wf-options wf-role-options">
              {!roleSearch && <Option selected={!filters.role} onClick={() => selectRole('')}>All roles</Option>}
              {custom.filter(role => role.toLowerCase().includes(roleSearch.toLowerCase())).map(role => <div className="wf-custom-row" key={role}><Option selected={filters.role === role} onClick={() => selectRole(role)}>{role}<small>Saved role</small></Option><button type="button" className="wf-icon-button" aria-label={`Remove saved role ${role}`} onClick={() => { storeRoles(custom.filter(item => item !== role)); if (filters.role === role) update({ role: '' }); }}><X size={14} /></button></div>)}
              {ROLE_GROUPS.map(group => {
                const roles = group.roles.filter(role => role.toLowerCase().includes(roleSearch.toLowerCase()));
                return roles.length > 0 && <section className="wf-role-group" key={group.label}><h2>{group.label}</h2>{roles.map(role => <Option key={role} selected={filters.role === role} onClick={() => selectRole(role)}>{role}</Option>)}</section>;
              })}
              {roleSearch && !ROLE_GROUPS.some(group => group.roles.some(role => role.toLowerCase().includes(roleSearch.toLowerCase()))) && <p className="wf-popup-note">Can't find your role? Save it as a custom role above.</p>}
            </div>
          </Filter>

          <Filter name="city" title="Location" value={filters.city || 'All India'} icon={MapPin} panel={panel} setPanel={setPanel}>
            <div className="wf-popup-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Find a city" placeholder="Find a city" value={citySearch} onChange={e => setCitySearch(e.target.value)} /></div>
            <div className="wf-options">
              {!citySearch && <Option selected={!filters.city} onClick={() => { update({ city: '' }); setPanel(null); }}>All India</Option>}
              {cityOptions.map(city => <Option key={city.name} selected={filters.city === city.name} onClick={() => { update({ city: city.name }); setCitySearch(''); setPanel(null); }}>{city.name}{city.aliases?.length > 0 && <small>{city.aliases.join(' / ')}</small>}</Option>)}
              {!cityOptions.length && <p className="wf-popup-note">No matching city. Try a different spelling or choose All India.</p>}
            </div>
          </Filter>

          <Filter name="date" expanded={filters.date === 'custom'} title="Posted date" value={dateLabel(filters)} icon={CalendarDays} panel={panel} setPanel={setPanel}>
            <div className="wf-date-presets">{([
              ['day', 'Past 24 hours'], ['week', 'Past week'], ['month', 'Past month'], ['custom', 'Custom date range'],
            ] as const).map(([date, label]) => <Option key={date} selected={filters.date === date} onClick={() => {
              update({ date, ...(date === 'custom' && !filters.from ? { from: previousDay(todayInIndia(), 7) } : {}) });
              if (date !== 'custom') setPanel(null);
            }}>{label}</Option>)}</div>
            {filters.date === 'custom' && <Calendar from={filters.from} to={filters.to} onChange={update} />}
            {error && <p className="wf-inline-error" role="alert">{error}</p>}
          </Filter>
        </div>

        <div className="wf-feedback" aria-live="polite">{error ? <span className="wf-error-text">{error}</span> : notice || 'Edit the query above, or let the filters build it for you.'}</div>
        <button type="submit" className="wf-see-jobs" disabled={Boolean(error) || !query.trim()}>See jobs<span className="wf-button-icon"><ArrowUpRight size={21} strokeWidth={1.8} aria-hidden="true" /></span></button>
        <p className="wf-new-tab">Opens Google Images in a new tab</p>
      </form>
    </main>

    <footer className="wf-footer"><span>More opportunities, beyond the usual job boards.</span><span>Date filters follow Google's post dates. Check the interview date on the original post.</span></footer>
  </div>;
}
