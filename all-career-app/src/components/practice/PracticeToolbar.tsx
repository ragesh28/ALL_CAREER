import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, Check, ListFilter, LockKeyhole, RotateCcw, Search, X } from 'lucide-react';
import { CustomDropdown } from '../common/CustomDropdown';
import { practiceLanguageGroups } from '../../data/practiceLanguages';
import { practiceFilterCount, practiceSortOptions, togglePracticeTopic,
  type PracticeFilters, type PracticeRangeField, type TopicLevel } from '../../utils/practiceFilters';

interface Props {
  filters: PracticeFilters;
  onChange: (patch: Partial<PracticeFilters>) => void;
  onReset: () => void;
  companies: { name: string }[];
  selectedCompany: string;
  onCompanyChange: (name: string) => void;
  availableTopics: string[];
  resultCount: number;
}

const languageGroups = practiceLanguageGroups.map(group => ({
  label: group.label, tone: group.tone,
  options: group.options.map(([value, label]) => ({ value, label })),
}));
const rangeLabels: Record<PracticeRangeField, string> = {
  id: 'Question ID', acceptance: 'Acceptance', frequency: 'Frequency',
};

function TopicPicker({ label, topics, selected, onChange }: {
  label: string; topics: string[]; selected: string[]; onChange: (selected: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const visible = topics.filter(topic => topic.toLowerCase().includes(query.trim().toLowerCase()));
  return <details className="practice-topic-picker">
    <summary>{label}<span>{selected.length || 'Any'}</span></summary>
    <div className="practice-topic-picker-body">
      <input type="search" aria-label={'Search ' + label.toLowerCase()} placeholder="Find a topic…" value={query}
        onChange={event => setQuery(event.target.value)} />
      <div className="practice-topic-checklist" role="group" aria-label={label}>
        {visible.map(topic => <label key={topic}><input type="checkbox" checked={selected.includes(topic)}
          onChange={() => onChange(togglePracticeTopic(selected, topic))} /><span>{topic}</span></label>)}
        {!visible.length && <p>No matching topics.</p>}
      </div>
    </div>
  </details>;
}

export function PracticeToolbar({ filters, onChange, onReset, companies, selectedCompany, onCompanyChange,
  availableTopics, resultCount }: Props) {
  const [sortOpen, setSortOpen] = useState(false);
  const [companyQuery, setCompanyQuery] = useState('');
  const sortContainer = useRef<HTMLDivElement>(null);
  const sortTrigger = useRef<HTMLButtonElement>(null);
  const sortMenu = useRef<HTMLDivElement>(null);
  const filterDialog = useRef<HTMLDialogElement>(null);
  const filterTrigger = useRef<HTMLButtonElement>(null);
  const sortLabel = practiceSortOptions.find(option => option.value === filters.sort)?.label || 'Custom';
  const filterCount = practiceFilterCount(filters) + Number(!!selectedCompany);

  useEffect(() => {
    if (!sortOpen) return;
    const outside = (event: PointerEvent) => {
      if (!sortContainer.current?.contains(event.target as Node)) setSortOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    sortMenu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    return () => document.removeEventListener('pointerdown', outside);
  }, [sortOpen]);

  const closeSort = () => { setSortOpen(false); sortTrigger.current?.focus(); };
  const moveSortFocus = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); closeSort(); return; }
    if (event.key === 'Tab') { setSortOpen(false); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const options = Array.from(sortMenu.current?.querySelectorAll<HTMLButtonElement>('button') || []);
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length-1
      : (index + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
    options[next]?.focus();
  };


  return <section className="practice-filter-controls" aria-label="Question search and filters">
    <div className="practice-visible-filters">        <div className="practice-filter-field"><span>Problem difficulty</span><div className="difficulty-filter-set" role="group" aria-label="Problem difficulty">
          {['All','Easy','Medium','Hard'].map(value => <button type="button" key={value}
            aria-pressed={filters.difficulty === value} className={'difficulty-filter difficulty-' + value.toLowerCase() + (filters.difficulty === value ? ' active' : '')}
            onClick={() => onChange({ difficulty: filters.difficulty === value ? 'All' : value })}>{value}</button>)}</div></div>
        <div className="practice-filter-field"><span>Topic level</span><div className="difficulty-filter-set" role="group" aria-label="Topic level">
          {(['All','Beginner','Intermediate','Advanced'] as TopicLevel[]).map(value => <button type="button" key={value}
            aria-pressed={filters.level === value} className={'difficulty-filter level-' + value.toLowerCase() + ' ' + (filters.level === value ? 'active' : '')}
            onClick={() => onChange({ level: filters.level === value ? 'All' : value })}>{value}</button>)}</div></div>
        <div className="practice-filter-field"><span>Language</span><CustomDropdown value={filters.language || 'all'}
          onChange={language => onChange({ language })} options={[{ value: 'all', label: 'All languages' }]}
          groups={languageGroups} ariaLabel="Language" /></div>
    </div>
    <div className="practice-query-toolbar">
    <div className="practice-search-input-wrapper">
      <Search size={18} aria-hidden="true" />
      <input className="practice-search-input" aria-label="Search problems" placeholder="Search ID or problem name…"
        value={filters.query} onChange={event => onChange({ query: event.target.value })} />
      {filters.query && <button className="practice-search-clear" type="button" aria-label="Clear problem search"
        onClick={() => onChange({ query: '' })}><X size={15} aria-hidden="true" /></button>}
    </div>
    <div className="practice-sort-menu-container" ref={sortContainer}>
      <button type="button" ref={sortTrigger} className={'practice-toolbar-button ' + (filters.sort !== 'recommended' ? 'is-active' : '')}
        title={'Sorted by ' + sortLabel} aria-label={'Sorted by ' + sortLabel} aria-haspopup="menu"
        aria-expanded={sortOpen} aria-controls={sortOpen ? 'practice-sort-menu' : undefined}
        onClick={() => setSortOpen(value => !value)}
        onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setSortOpen(true); } }}>
        <ArrowDownUp size={20} aria-hidden="true" />
      </button>
      {sortOpen && <div id="practice-sort-menu" className="practice-sort-menu" ref={sortMenu}
        role="menu" aria-label="Sort problems" onKeyDown={moveSortFocus}>
        <p>Sort problems</p>
        {practiceSortOptions.map(option => <button key={option.value} type="button" role="menuitemradio"
          aria-checked={filters.sort === option.value} onClick={() => { onChange({ sort: option.value }); closeSort(); }}>
          <span>{option.label}</span>{filters.sort === option.value && <Check size={16} aria-hidden="true" />}
        </button>)}
      </div>}
    </div>
    <button type="button" className={'practice-toolbar-button practice-filter-trigger ' + (filterCount ? 'is-active' : '')}
      ref={filterTrigger} title="Filter problems" aria-label={filterCount ? 'Filter problems, ' + filterCount + ' active' : 'Filter problems'}
      aria-haspopup="dialog" onClick={() => { setSortOpen(false); filterDialog.current?.showModal(); }}>
      <ListFilter size={21} aria-hidden="true" />{filterCount > 0 && <span>{filterCount}</span>}
    </button>
    </div>
    <dialog className="practice-filter-dialog" ref={filterDialog} aria-labelledby="practice-filter-title"
      onClose={() => filterTrigger.current?.focus()} onClick={event => {
        if (event.target !== filterDialog.current) return;
        const rect = filterDialog.current.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) filterDialog.current.close();
      }}>
      <header><div><h3 id="practice-filter-title">Filter problems</h3><p>Build your next practice set.</p></div>
        <button type="button" className="practice-dialog-close" aria-label="Close problem filters"
          onClick={() => filterDialog.current?.close()}><X size={20} aria-hidden="true" /></button></header>
      <div className="practice-filter-body">
        <div className="practice-filter-field practice-company-field">
          <span>Company collection</span>
          <input type="search" aria-label="Search filter companies" placeholder="Find a company…" value={companyQuery}
            onChange={event => setCompanyQuery(event.target.value)} />
          <CustomDropdown value={selectedCompany || 'all'} onChange={name => onCompanyChange(name === 'all' ? '' : name)}
            options={[{ value: 'all', label: 'All companies' }, ...companies.filter(company =>
              company.name === selectedCompany || company.name.toLowerCase().includes(companyQuery.trim().toLowerCase()))
              .map(company => ({ value: company.name, label: company.name }))]} ariaLabel="Company collection" />
        </div>
        <div className="practice-match-mode"><span>Match</span><CustomDropdown value={filters.match || 'all'}
          onChange={value => onChange({ match: value as 'all' | 'any' })}
          options={[{ value: 'all', label: 'All' }, { value: 'any', label: 'Any' }]} ariaLabel="Match filters" /><span>of the filters below</span></div>
        <div className="practice-filter-field"><span>Access</span><div className="practice-access-options" role="group" aria-label="Problem access">
          {([{ value: 'all', label: 'All problems' }, { value: 'free', label: 'Free' }, { value: 'premium', label: 'Premium' }] as const)
            .map(option => <button type="button" key={option.value} className={filters.access === option.value ? 'active' : ''}
              aria-pressed={filters.access === option.value} onClick={() => onChange({ access: option.value })}>
              {option.value === 'premium' && <LockKeyhole size={14} aria-hidden="true" />}{option.label}</button>)}
        </div></div>
        <div className="practice-filter-field"><span>Topics</span>
          <TopicPicker label="Include topics" topics={availableTopics} selected={filters.topics} onChange={topics => onChange({ topics })} />
          <TopicPicker label="Exclude topics" topics={availableTopics} selected={filters.excludedTopics || []} onChange={excludedTopics => onChange({ excludedTopics })} />
        </div>
        {(['id','acceptance','frequency'] as PracticeRangeField[]).map(field => {
          const range = filters.ranges?.[field] || {};
          const invalid = range.min !== undefined && range.max !== undefined && range.min > range.max;
          return <div className="practice-filter-field" key={field}><span>{rangeLabels[field]}{field === 'acceptance' ? ' (%)' : ''}</span>
            <div className="practice-range-inputs">{(['min','max'] as const).map(bound => <input type="number"
              key={bound} min={field === 'id' ? 1 : 0} max={field === 'id' ? undefined : 100}
              step={field === 'id' ? 1 : 'any'} placeholder={bound === 'min' ? 'Min' : 'Max'}
              aria-label={rangeLabels[field] + (bound === 'min' ? ' minimum' : ' maximum')} aria-invalid={invalid || undefined}
              value={range[bound] ?? ''} onChange={event => onChange({ ranges: { ...filters.ranges,
                [field]: { ...range, [bound]: event.target.value === '' ? undefined : Number(event.target.value) },
              } })} />)}</div>{invalid && <p className="practice-range-error">Minimum must be less than or equal to maximum.</p>}
          </div>;
        })}
      </div>
      <footer><span role="status">{resultCount.toLocaleString()} matching problems</span><div>
        <button type="button" className="practice-filter-reset" onClick={onReset}>
          <RotateCcw size={14} aria-hidden="true" />Reset</button>
        <button type="button" className="practice-filter-done" onClick={() => filterDialog.current?.close()}>Done</button>
      </div></footer>
    </dialog>
  </section>;
}
