import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, BriefcaseBusiness, Code2, Eye, EyeOff, Layers3, RotateCcw, Search, Star, X } from 'lucide-react';
import { CustomDropdown } from '../common/CustomDropdown';
import { CompanyLogo } from '../common/CompanyLogo';
import { getPracticeCompanyBrand } from '../../data/practiceCompanyBranding';
import { top150Data, top150Source } from '../../data/top150Data';
import { matchesPracticeLanguage, practiceLanguageGroups } from '../../data/practiceLanguages';
import { loadPracticeCompany, loadPracticeMaster } from '../../services/practiceData';
import { filterPracticeProblems, mergePracticeProblems, metricScore, togglePracticeTopic,
  topicStudyLevel, type PracticeProblem, type TopicLevel } from '../../utils/practiceFilters';

export type LeetCodeMasterProblem = PracticeProblem;
interface Props {
  selectedMode: string;
  selectedCompany: string;
  companyAliases: string[];
  onNavigateToJobs?: (company: string) => void;
  onCompanyCountUpdate?: (company: string, count: number) => void;
  onClearScope: () => void;
  onReset: () => void;
}
const PAGE_SIZE = 100;
const languageGroups = practiceLanguageGroups.map(({ label, tone, options }) => ({
  label, tone, options: options.map(([value, label]) => ({ value, label })),
}));
const levelNotes: Record<TopicLevel, string> = {
  All: 'Select several topics to match any of them. Click a selected topic again to remove it.',
  Beginner: 'Arrays, strings, hashing and core fundamentals.',
  Intermediate: 'Linked lists, trees, searching and common problem-solving patterns.',
  Advanced: 'Dynamic programming, graphs and more advanced algorithms.',
};
function topicTone(topic: string) {
  const name = topic.toLowerCase();
  return name.includes('dynamic') || name.includes('backtracking') ? 'tone-rose' : name.includes('graph') || name.includes('tree') ? 'tone-violet'
    : name.includes('array') || name.includes('hash') ? 'tone-emerald' : name.includes('string') || name.includes('sliding') ? 'tone-cyan'
      : name.includes('math') || name.includes('bit') ? 'tone-amber' : 'tone-slate';
}
function ProblemTopics({ topics = [] }: { topics?: string[] }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="problem-topic-list">{!topics.length && <span className="problem-topic-empty">N/A</span>}
    {(expanded ? topics : topics.slice(0,3)).map(topic => <span key={topic} className={`topic-tag ${topicTone(topic)}`}>{topic}</span>)}
    {topics.length > 3 && <button type="button" className="problem-topic-toggle" aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}>{expanded ? 'Less' : `+${topics.length-3} topics`}</button>}
  </div>;
}
function ProblemMetric({ value, kind }: { value: unknown; kind: 'acceptance' | 'frequency' }) {
  const score = metricScore(value, kind);
  return <div className={`problem-metric metric-${kind}`} title={kind === 'frequency' ? 'Frequency score from the company question dataset' : 'Acceptance rate from the problem catalog'}>
    <span className={kind === 'acceptance' ? 'acceptance-rate' : 'frequency-rate'}>{score === null ? 'N/A' : `${score}${kind === 'acceptance' ? '%' : ''}`}</span>
    {score !== null && <span className="problem-metric-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={kind === 'acceptance' ? 'Acceptance rate' : 'Frequency score'}>
      <span className="problem-metric-fill" style={{ width: `${score}%` }} /></span>}
  </div>;
}
export const PracticeContent: React.FC<Props> = ({ selectedMode, selectedCompany, companyAliases,
  onNavigateToJobs, onCompanyCountUpdate, onClearScope, onReset }) => {
  const [master, setMaster] = useState<PracticeProblem[]>([]);
  const [companyRows, setCompanyRows] = useState<PracticeProblem[]>([]);
  const [masterLoading, setMasterLoading] = useState(true);
  const [companyLoading, setCompanyLoading] = useState(false);
  const [masterError, setMasterError] = useState('');
  const [companyError, setCompanyError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [difficulty, setDifficulty] = useState('All');
  const [topics, setTopics] = useState<string[]>([]);
  const [level, setLevel] = useState<TopicLevel>('All');
  const [sort, setSort] = useState('recommended');
  const [language, setLanguage] = useState('all');
  const [topicSearch, setTopicSearch] = useState('');
  const [topicsExpanded, setTopicsExpanded] = useState(false);
  const [topicsHidden, setTopicsHidden] = useState(() => {
    try { return localStorage.getItem('allcareer:practice:hideTopics') === 'true'; } catch { return false; }
  });
  const [page, setPage] = useState(1);
  const content = useRef<HTMLElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const countCallback = useRef(onCompanyCountUpdate);
  countCallback.current = onCompanyCountUpdate;
  const aliasesKey = companyAliases.join('\n');
  useEffect(() => {
    let cancelled = false;
    setMasterLoading(true); setMasterError('');
    loadPracticeMaster(retry > 0).then(rows => { if (!cancelled) setMaster(rows); })
      .catch(() => { if (!cancelled) setMasterError('The question catalog could not be loaded. Please retry.'); })
      .finally(() => { if (!cancelled) setMasterLoading(false); });
    return () => { cancelled = true; };
  }, [retry]);
  useEffect(() => {
    if (selectedMode !== 'company' || !selectedCompany) return;
    let cancelled = false;
    setCompanyRows([]); setCompanyLoading(true); setCompanyError('');
    loadPracticeCompany(selectedCompany, companyAliases, [], retry > 0).then(rows => {
      if (!cancelled) { setCompanyRows(rows); countCallback.current?.(selectedCompany, rows.length); }
    }).catch(error => { if (!cancelled) setCompanyError(error.message || 'Company questions could not be loaded.'); })
      .finally(() => { if (!cancelled) setCompanyLoading(false); });
    return () => { cancelled = true; };
  }, [selectedMode, selectedCompany, aliasesKey, retry]);
  useEffect(() => { try { localStorage.setItem('allcareer:practice:hideTopics', String(topicsHidden)); } catch {} }, [topicsHidden]);

  const source = useMemo(() => selectedMode === 'company' ? mergePracticeProblems(companyRows, master)
    : selectedMode === 'top150' ? mergePracticeProblems(top150Data, master) : master, [selectedMode, companyRows, master]);
  const languageSource = useMemo(() => source.filter(problem => matchesPracticeLanguage(problem, language)), [source, language]);
  const resolvedSort = sort === 'recommended' ? selectedMode === 'company' ? 'freq' : selectedMode === 'top150' ? 'study' : 'id' : sort;
  const filtered = useMemo(() => filterPracticeProblems(languageSource, { query, difficulty, topics, level, sort: resolvedSort }),
    [languageSource, query, difficulty, topics, level, resolvedSort]);
  const topicBase = useMemo(() => filterPracticeProblems(languageSource, { query, difficulty, topics: [], level, sort: 'study' }),
    [languageSource, query, difficulty, level]);
  const topicOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const problem of topicBase) for (const topic of problem.topics || []) {
      if (level === 'All' || topicStudyLevel(topic) === level) counts.set(topic, (counts.get(topic) || 0)+1);
    }
    return [...counts.entries()].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
  }, [topicBase, level]);
  const topicQuery = topicSearch.trim().toLowerCase().replace(/\b2\s*pointers?\b/g, 'two pointers').replace(/[-–_]+/g, ' ');
  const visibleTopics = topicOptions.filter(([topic]) => topic.toLowerCase().replace(/[-–_]+/g, ' ').includes(topicQuery));
  useEffect(() => { setPage(1); }, [selectedMode, selectedCompany, query, difficulty, topics, level, sort, language]);
  const pageCount = Math.max(1, Math.ceil(filtered.length/PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage-1)*PAGE_SIZE;
  const items = filtered.slice(start, start+PAGE_SIZE);
  const loading = selectedMode === 'company' ? companyLoading : selectedMode === 'top150' ? false : masterLoading;
  const error = selectedMode === 'company' ? companyError : selectedMode === 'top150' ? '' : masterError;
  const title = selectedMode === 'company' ? selectedCompany : selectedMode === 'top150' ? 'Top Interview 150' : 'All questions';
  const reset = () => { setQuery(''); setDifficulty('All'); setTopics([]); setLevel('All'); setSort('recommended');
    setLanguage('all'); setTopicSearch(''); setTopicsExpanded(false); setPage(1); onReset(); };
  const chips: { key: string; label: string; remove: () => void }[] = [];
  if (selectedMode !== 'all_questions') chips.push({ key: 'scope', label: title, remove: onClearScope });
  if (query) chips.push({ key: 'query', label: `Search: ${query}`, remove: () => setQuery('') });
  if (difficulty !== 'All') chips.push({ key: 'difficulty', label: difficulty, remove: () => setDifficulty('All') });
  if (level !== 'All') chips.push({ key: 'level', label: `Topic level: ${level}`, remove: () => setLevel('All') });
  for (const topic of topics) chips.push({ key: 'topic-'+topic, label: topic, remove: () => setTopics(previous => previous.filter(value => value !== topic)) });
  if (language !== 'all') chips.push({ key: 'language', label: practiceLanguageGroups.flatMap(group => [...group.options]).find(([value]) => value === language)?.[1] || language, remove: () => setLanguage('all') });
  if (sort !== 'recommended') chips.push({ key: 'sort', label: `Sort: ${sort === 'freq' ? 'Frequency' : sort === 'accept' ? 'Acceptance' : 'ID'}`, remove: () => setSort('recommended') });
  if (topicSearch) chips.push({ key: 'topic-search', label: `Find topic: ${topicSearch}`, remove: () => setTopicSearch('') });
  const pages = [...new Set([1, currentPage-1, currentPage, currentPage+1, pageCount])].filter(value => value > 0 && value <= pageCount).sort((a,b) => a-b);
  const scrollBehavior = (): ScrollBehavior => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const changePage = (value: number) => { setPage(value); content.current?.scrollTo({ top: 0, behavior: scrollBehavior() }); };
  const selectLevel = (value: TopicLevel) => {
    const next = level === value ? 'All' : value;
    setLevel(next);
    if (next !== 'All') setTopics(previous => previous.filter(topic => topicStudyLevel(topic) === next));
  };
  const topicVisibilityToggle = (placement: string) => <button type="button" className={`practice-problem-topics-toggle ${placement}`}
    aria-label={topicsHidden ? 'Show problem topics' : 'Hide problem topics'} aria-expanded={!topicsHidden}
    aria-controls="practice-problem-results" onClick={()=>setTopicsHidden(value=>!value)}>
    {topicsHidden ? <Eye size={13} aria-hidden="true"/> : <EyeOff size={13} aria-hidden="true"/>}
    {topicsHidden ? 'SHOW' : 'HIDE'}</button>;
  return <main className="practice-content" ref={content}>
    <section className="practice-context" aria-label="Question collection">
      <div className="practice-context-title">
        {selectedMode === 'company' ? <CompanyLogo name={selectedCompany} size="md" brand={getPracticeCompanyBrand(selectedCompany)} />
          : selectedMode === 'top150' ? <Star size={23} className="practice-plan-star" aria-hidden="true" /> : <Layers3 size={23} aria-hidden="true" />}
        <div><h2>{title}</h2><p>{loading ? 'Loading questions…' : `${source.length.toLocaleString()} unique problems`}
          {selectedMode === 'top150' && <> · <a href={top150Source} target="_blank" rel="noopener noreferrer">Official LeetCode study plan</a></>}</p></div>
      </div>
      {selectedMode === 'company' && onNavigateToJobs && <button className="practice-open-jobs" type="button" onClick={() => onNavigateToJobs(selectedCompany)}><BriefcaseBusiness size={15} aria-hidden="true" /> View company jobs</button>}
    </section>
    {!!chips.length && <section className="practice-active-filters" aria-label="Active practice filters">
      <button type="button" className="practice-reset" onClick={reset}><RotateCcw size={15} aria-hidden="true" /> Reset filters <span>{chips.length}</span></button>
      {chips.map(chip => <button type="button" key={chip.key} className="practice-filter-chip" aria-label={`Remove ${chip.label} filter`} onClick={chip.remove}>{chip.label}<X size={13} aria-hidden="true" /></button>)}
    </section>}
    <section className="topic-wrapper practice-topics" aria-labelledby="practice-topic-label" aria-busy={loading}>
      <div className="topic-header-row">
        <span className="topic-label" id="practice-topic-label"><Layers3 size={16} aria-hidden="true"/> Topics <span className="practice-section-count">{topicOptions.length}</span></span>
        <button className="toggle-btn" type="button" aria-expanded={topicsExpanded} aria-controls="practice-topic-list"
          aria-label={topicsExpanded ? 'Collapse topics' : 'Expand topics'} onClick={()=>setTopicsExpanded(value=>!value)}>{topicsExpanded ? 'Collapse' : 'Expand'}</button>
      </div>
      <p className="practice-topic-help">{levelNotes[level]}</p>
      <div className="practice-search-input-wrapper topic-search-control"><Search size={15} aria-hidden="true"/>
        <input className="practice-search-input" aria-label="Search topics" placeholder="Search topics…" value={topicSearch}
          onChange={event=>{setTopicSearch(event.target.value);grid.current?.scrollTo({top:0});}}/>
        {topicSearch && <button className="practice-search-clear" type="button" aria-label="Clear topic search" onClick={()=>setTopicSearch('')}><X size={13} aria-hidden="true"/></button>}
      </div>
      <div className={`topic-grid ${topicsExpanded ? 'expanded' : ''}`} id="practice-topic-list" ref={grid} tabIndex={0} role="region" aria-label="Available topics">
        <button type="button" className={`topic-btn ${topics.length ? '' : 'active'}`} aria-pressed={!topics.length} onClick={()=>setTopics([])}><span>All Topics</span></button>
        {visibleTopics.map(([topic,count])=><button type="button" className={`topic-btn ${topics.includes(topic) ? 'active' : ''}`} key={topic}
          aria-pressed={topics.includes(topic)} onClick={()=>setTopics(previous=>togglePracticeTopic(previous,topic))}>
          <span>{topic}</span><span className="topic-count">{count.toLocaleString()}</span></button>)}
        {!loading && !visibleTopics.length && <p className="topic-search-empty" role="status">No matching topics.</p>}
      </div>
      <p className="practice-topic-scroll-hint">Scroll to see all topics.</p>
    </section>
    <section className="practice-controls" aria-label="Question filters">
      <div className="practice-control-group practice-problem-search"><label htmlFor="practice-problem-search">Find a problem</label>
        <div className="practice-search-input-wrapper"><Search size={16} aria-hidden="true" /><input id="practice-problem-search" className="practice-search-input" aria-label="Search problems" placeholder="Search ID or name…" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" className="practice-search-clear" aria-label="Clear problem search" onClick={() => setQuery('')}><X size={13}/></button>}</div></div>
      <div className="practice-control-group practice-difficulty-field"><span>Problem difficulty</span><div className="difficulty-filter-set" role="group" aria-label="Problem difficulty">
        {['All','Easy','Medium','Hard'].map(value => <button type="button" key={value} aria-pressed={difficulty === value} className={`difficulty-filter difficulty-${value.toLowerCase()} ${difficulty === value ? 'active' : ''}`}
          onClick={() => setDifficulty(difficulty === value ? 'All' : value)}>{value}</button>)}</div></div>
      <div className="practice-control-group practice-level-field"><span>Topic level</span><div className="difficulty-filter-set topic-level-set" role="group" aria-label="Topic level" title="Curated study groups, separate from problem difficulty">
        {(['All','Beginner','Intermediate','Advanced'] as TopicLevel[]).map(value => <button type="button" key={value} aria-pressed={level === value} className={`difficulty-filter level-${value.toLowerCase()} ${level === value ? 'active' : ''}`}
          onClick={() => selectLevel(value)}>{value}</button>)}</div></div>
      <div className="practice-control-group practice-sort-field"><span>Sort by</span><CustomDropdown id="practice-sort-all" value={sort} onChange={setSort} options={[
        { value: 'recommended', label: selectedMode === 'top150' ? 'Study plan order' : selectedMode === 'company' ? 'Company frequency' : 'Problem ID' },
        { value: 'id', label: 'Problem ID' }, { value: 'freq', label: 'Highest frequency' }, { value: 'accept', label: 'Highest acceptance' }]}
        icon={<ArrowUpDown size={15} aria-hidden="true" />} ariaLabel="Sort practice problems" className="practice-sort-custom" /></div>
      <div className="practice-control-group practice-language-field"><span>Language</span><CustomDropdown id="practice-language-all" value={language} onChange={setLanguage} options={[{ value: 'all', label: 'All languages' }]} groups={languageGroups}
        icon={<Code2 size={16} aria-hidden="true" />} ariaLabel="Language" className="practice-language-control" /></div>
    </section>
    <div className={`practice-results-toolbar ${loading || error || !items.length ? 'results-no-table' : ''}`} role="group" aria-label="Problem results">
      <p className="practice-result-summary" role="status">{loading ? 'Loading questions…' : `Showing ${filtered.length ? `${start+1}–${Math.min(start+PAGE_SIZE,filtered.length)}` : '0'} of ${filtered.length.toLocaleString()} problems`}
        {topics.length > 1 && <span> · Matching any selected topic</span>}{selectedMode === 'top150' && masterLoading && <span> · Updating metrics…</span>}</p>
      <div className="result-topic-visibility"><span>Problem topics</span>{topicVisibilityToggle('result-topic-toggle')}</div>
    </div>
    <div className={`practice-table-container ${topicsHidden ? 'with-hidden-topics' : ''}`} id="practice-problem-results">
      {loading ? <div className="practice-empty" role="status">Loading questions…</div>
        : error ? <div className="practice-empty" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value+1)}>Retry</button></div>
          : !items.length ? <div className="practice-empty"><h3>No matching problems</h3><p>Remove a filter or reset to explore all questions.</p><button type="button" onClick={reset}>Reset filters</button></div>
            : <table className="problem-table practice-metrics-table"><colgroup><col className="practice-col-id"/><col/><col className="practice-col-topics"/><col className="practice-col-metric"/><col className="practice-col-difficulty"/><col className="practice-col-metric"/></colgroup>
              <thead><tr><th scope="col">ID</th><th scope="col">Problem name</th><th scope="col"><div className="problem-topics-heading"><span>Topics</span>{topicVisibilityToggle('table-topic-visibility')}</div></th><th scope="col">Acceptance</th><th scope="col">Difficulty</th><th scope="col">Frequency</th></tr></thead>
              <tbody>{items.map(problem => <tr key={problem.id}>
                <td className="problem-id">#{problem.id}</td><td className="problem-name"><a className="problem-link" href={problem.url} target="_blank" rel="noopener noreferrer">{problem.title}</a></td>
                <td className="problem-topics">{topicsHidden ? <span className="problem-topics-concealed" aria-label="Topics hidden">—</span> : <ProblemTopics topics={problem.topics}/>}</td>
                <td data-label="Acceptance"><ProblemMetric value={problem.acceptance} kind="acceptance"/></td><td data-label="Difficulty"><span className={`diff-tag diff-${problem.difficulty}`}>{problem.difficulty || 'N/A'}</span></td>
                <td data-label="Frequency"><ProblemMetric value={problem.frequency} kind="frequency"/></td></tr>)}</tbody>
            </table>}
    </div>
    {pageCount > 1 && !loading && <nav className="pagination-container" aria-label="Question pages">
      <button className="page-btn" type="button" disabled={currentPage === 1} aria-label="Previous page" onClick={() => changePage(currentPage-1)}>←</button>
      {pages.map((value,index) => <React.Fragment key={value}>{index > 0 && value-pages[index-1]>1 && <span>…</span>}
        <button type="button" className={`page-btn ${currentPage === value ? 'active' : ''}`} aria-current={currentPage === value ? 'page' : undefined} onClick={() => changePage(value)}>{value}</button></React.Fragment>)}
      <button className="page-btn" type="button" disabled={currentPage === pageCount} aria-label="Next page" onClick={() => changePage(currentPage+1)}>→</button>
    </nav>}
  </main>;
};
