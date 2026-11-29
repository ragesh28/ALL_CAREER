import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, Check, ChevronDown, ChevronUp, Database, GitBranch, Layers3, Route, Search, X } from 'lucide-react';
import { buildPracticeTopicTree, type StudyLevel, type TopicBranch } from '../../utils/practiceTopicTree';
import type { TopicLevel } from '../../utils/practiceFilters';
import './topic-tree.css';

interface Props {
  options: [string, number][];
  selected: string[];
  search: string;
  level: TopicLevel;
  problemCount: number;
  loading: boolean;
  onSearch: (value: string) => void;
  onToggle: (topic: string) => void;
  onClear: () => void;
  onViewProblems: () => void;
}
const initialClosedTiers = () => new Set(['structures:Intermediate','structures:Advanced','algorithms:Intermediate','algorithms:Advanced']);
function toggleMember<T>(values: Set<T>, key: T) {
  const next = new Set(values); if (next.has(key)) next.delete(key); else next.add(key); return next;
}
export function PracticeTopicTree({ options, selected, search, level, problemCount, loading,
  onSearch, onToggle, onClear, onViewProblems }: Props) {
  const id = 'topic-map-'+useId().replace(/:/g,'');
  const [expanded,setExpanded] = useState(true);
  const [closedBranches,setClosedBranches] = useState<Set<TopicBranch>>(new Set());
  const [closedTiers,setClosedTiers] = useState(initialClosedTiers);
  const bodies = useRef<Record<string, HTMLDivElement | null>>({});
  const branches = useMemo(() => buildPracticeTopicTree(options,search),[options,search]);
  const visible = branches.filter(branch => branch.total > 0 || loading);
  const matchCount = branches.reduce((sum,branch) => sum+branch.total,0);
  useEffect(() => {
    if (search.trim()) { setExpanded(true); setClosedBranches(new Set()); setClosedTiers(new Set()); }
    Object.values(bodies.current).forEach(body => body?.scrollTo({top:0}));
  },[search]);
  useEffect(() => {
    if (level !== 'All') {
      setExpanded(true); setClosedBranches(new Set());
      setClosedTiers(previous => new Set([...previous].filter(key => !key.endsWith(':'+level))));
      Object.values(bodies.current).forEach(body => body?.scrollTo({top:0}));
    }
  },[level]);
  const toggleTier = (branch: TopicBranch, tier: StudyLevel) => setClosedTiers(previous => toggleMember(previous,branch+':'+tier));
  return <section className="practice-topic-explorer" aria-labelledby={id+'-title'} aria-busy={loading}>
    <header className="topic-explorer-header">
      <div className="topic-explorer-title"><GitBranch size={19} aria-hidden="true"/>
        <h3 id={id+'-title'}>Topic map</h3><span className="topic-explorer-total">{loading ? '…' : options.length} topics</span>
        {!!selected.length && <span className="topic-explorer-selected">{selected.length} selected</span>}
      </div>
      <div className="topic-explorer-actions">
        <button type="button" onClick={onViewProblems}><ArrowDown size={14} aria-hidden="true"/> View problems</button>
        <button type="button" aria-expanded={expanded} aria-controls={id+'-content'} onClick={() => setExpanded(value=>!value)}>
          {expanded ? <ChevronUp size={15} aria-hidden="true"/> : <ChevronDown size={15} aria-hidden="true"/>}
          {expanded ? 'Collapse tree' : 'Expand tree'}</button>
      </div>
    </header>
    <div id={id+'-content'} hidden={!expanded}>
      <div className="topic-explorer-tools">
        <div className="practice-search-input-wrapper topic-tree-search"><Search size={15} aria-hidden="true"/>
          <input className="practice-search-input" aria-label="Search topics" placeholder="Find a topic…" value={search} onChange={event=>onSearch(event.target.value)}/>
          {search && <button className="practice-search-clear" type="button" aria-label="Clear topic search" onClick={()=>onSearch('')}><X size={13} aria-hidden="true"/></button>}
        </div>
        <p>Open a level, then select topics. Scroll each branch or search to find any topic.</p>
      </div>
      <nav className="topic-tree-canvas" aria-label="Topics by data structure and algorithm">
        <button type="button" className={`topic-tree-root ${selected.length ? '' : 'is-selected'}`} aria-pressed={!selected.length}
          aria-label={`All topics: ${problemCount.toLocaleString()} problems`} onClick={onClear}>
          <span className="topic-root-icon"><Layers3 size={19} aria-hidden="true"/></span>
          <span><strong>Problems</strong><small>All topics</small></span>
          <span className="topic-root-count">{loading ? '…' : problemCount.toLocaleString()}</span>
        </button>
        {visible.length ? <div className={`topic-tree-branches ${visible.length===1 ? 'one-branch' : ''}`}>
          {visible.map(branch => {
            const open = !closedBranches.has(branch.id);
            const branchSelected = branch.tiers.flatMap(tier=>tier.topics).filter(topic=>selected.includes(topic.name)).length;
            return <section key={branch.id} className={`topic-tree-branch branch-${branch.id}`} aria-label={branch.label+' topics'}>
              <button type="button" className="topic-branch-heading" aria-expanded={open} aria-controls={id+'-'+branch.id}
                onClick={()=>setClosedBranches(previous=>toggleMember(previous,branch.id))}>
                <span className="topic-branch-icon">{branch.id==='structures' ? <Database size={19} aria-hidden="true"/> : <Route size={19} aria-hidden="true"/>}</span>
                <span className="topic-branch-label"><strong>{branch.label}</strong><small>{branch.description}</small></span>
                <span className="topic-branch-count">{branchSelected ? `${branchSelected} selected` : `${branch.total} topics`}</span>
                <ChevronDown size={16} className={open ? 'is-open' : ''} aria-hidden="true"/>
              </button>
              <div id={id+'-'+branch.id} className="topic-branch-body" hidden={!open} ref={node=>{bodies.current[branch.id]=node;}}
                tabIndex={0} role="region" aria-label={`Scroll ${branch.label.toLowerCase()} topics`}>
                {loading ? <div className="topic-tree-loading" role="status">Loading topics…</div> : <ol className="topic-tier-list">
                  {branch.tiers.filter(tier=>tier.topics.length).map(tier => {
                    const tierKey=branch.id+':'+tier.level;
                    const tierOpen=!closedTiers.has(tierKey);
                    const tierSelected=tier.topics.filter(topic=>selected.includes(topic.name)).length;
                    return <li key={tier.level} className={`topic-tier tier-${tier.level.toLowerCase()}`}>
                      <button type="button" className="topic-tier-heading" aria-expanded={tierOpen} aria-controls={id+'-'+tierKey}
                        onClick={()=>toggleTier(branch.id,tier.level)}>
                        <span className="topic-tier-number">{tier.level==='Beginner' ? '01' : tier.level==='Intermediate' ? '02' : '03'}</span>
                        <strong>{tier.level}</strong><span className="topic-tier-count">{tierSelected ? `${tierSelected} selected` : `${tier.topics.length} topics`}</span>
                        <ChevronDown size={14} className={tierOpen ? 'is-open' : ''} aria-hidden="true"/>
                      </button>
                      <ul className="topic-leaves" id={id+'-'+tierKey} hidden={!tierOpen}>
                        {tier.topics.map(topic => <li key={topic.name} className="topic-leaf-item">
                          <button type="button" className={`topic-btn topic-leaf ${selected.includes(topic.name) ? 'active' : ''}`}
                            aria-pressed={selected.includes(topic.name)} aria-label={`${topic.name}, ${topic.count.toLocaleString()} problems`} onClick={()=>onToggle(topic.name)}>
                            <span className="topic-leaf-check" aria-hidden="true">{selected.includes(topic.name) && <Check size={11}/>}</span>
                            <span className="topic-leaf-name">{topic.name}</span><span className="topic-count">{topic.count.toLocaleString()}</span>
                          </button>
                        </li>)}
                      </ul>
                    </li>;
                  })}
                </ol>}
              </div>
              {open && branch.total>6 && <p className="topic-branch-scroll-hint"><ChevronDown size={12} aria-hidden="true"/> Scroll for more topics</p>}
            </section>;
          })}
        </div> : <p className="topic-tree-empty" role="status">{search ? `No topics match “${search}”.` : 'No topics match the current question filters.'}</p>}
      </nav>
      <footer className="topic-explorer-footer"><span>{search ? `${matchCount} matching topics` : 'Beginner → Intermediate → Advanced'}</span><span>Scroll each branch to explore. Learning order is separate from problem difficulty.</span></footer>
    </div>
  </section>;
}
