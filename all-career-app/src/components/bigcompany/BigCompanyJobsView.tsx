import { MobileFilters } from '../common/MobileFilters';
import React, { useState, useEffect, useMemo } from 'react';
import { Banknote, Route, BriefcaseBusiness, CalendarDays, History, Home, MapPin, RotateCcw, Search, Send, X } from 'lucide-react';
import { AuthenticLogoBox } from '../alljobs/JobCard';
import { ROLE_KEYWORDS } from '../../utils/filterUtils';
import { matchesCompanyExperienceGroup } from '../../utils/companyExperience';
import { bridgeService } from '../../services/bridgeService';
import { resolveAssetUrl, fetchJsonWithFallback } from '../../utils/urlHelper';
import { companyBusinessTypes, COMPANY_BUSINESS_LABELS, companyCityLabel, companyMatchesCity, type CompanyBusinessType } from '../../utils/companyJobPresentation';
import { isExpiredListing } from '../../utils/jobRetention';
import { STRING_THEORY_LOGO } from '../../utils/brandLogo';

interface BigCompanyJob {
  experience?: string;
  salary?: string;
  date_posted?: string;
  first_seen?: string;
  is_walkin?: boolean;
  walkin_date?: string;
  company_logo?: string;
  company_website?: string;
  title: string;
  company: string;
  location: string;
  apply_url?: string;
  url?: string;
  posted?: string;
  fetched_at?: string;
  fetchedAt?: string;
  date?: string;
}

interface BigCompanyJobsViewProps {
  onGoHub: () => void;
}

// 39 Top Cities from big_company_jobs.html
const BIG_COMPANY_CITIES = [
  'Bengaluru', 'Chennai', 'Hyderabad', 'Mumbai', 'Delhi', 'Pune', 'Noida', 'Kolkata',
  'Ahmedabad', 'Remote', 'Trivandrum', 'Kochi', 'Coimbatore', 'Jaipur', 'Lucknow', 'Indore',
  'Nagpur', 'Bhubaneswar', 'Patna', 'Chandigarh', 'Guwahati', 'Visakhapatnam', 'Surat', 'Vadodara',
  'Gurgaon', 'Ghaziabad', 'Faridabad', 'Thiruvananthapuram', 'Mangalore', 'Mysore', 'Trichy',
  'Madurai', 'Bhopal', 'Nashik', 'Secunderabad', 'Guntur', 'Vijayawada', 'Warangal'
];

// Exact 84 Roles from big_company_jobs.html (Top 8 displayed initially + 76 more)
const BIG_COMPANY_ROLES = [
  // --- Technical Roles (IT & Engineering) ---
  'Software Engineer',
  'Software Developer',
  'Full Stack Developer',
  'Frontend Developer',
  'Backend Developer',
  'React Developer',
  'Java Developer',
  'Python Developer',
  'Node.js Developer',
  'Android Developer',
  'iOS Developer',
  'Mobile App Developer',
  'Data Analyst',
  'Data Scientist',
  'Data Engineer',
  'DevOps Engineer',
  'UI UX Designer',
  'QA Engineer',
  'QA Analyst',
  'QA Automation Engineer',
  'Test Automation Engineer',
  'SDET',
  'AI Engineer',
  'Machine Learning Engineer',
  'Cloud Engineer',
  'Cloud Architect',
  'AWS Engineer',
  'Azure Engineer',
  'Systems Administrator',
  'System Administrator',
  'Network Engineer',
  'Cybersecurity Analyst',
  'Cybersecurity Engineer',
  'Security Analyst',
  'Penetration Tester',
  'Database Administrator',
  'Flutter Developer',
  'React Native Developer',
  'Angular Developer',
  'Salesforce Developer',
  'SAP Consultant',
  'Blockchain Developer',
  'Game Developer',
  'Embedded Systems Engineer',
  'VLSI Engineer',
  'Hardware Engineer',
  'ETL Developer',
  'Business Intelligence Analyst',
  'Deep Learning Engineer',
  'NLP Engineer',
  'Site Reliability Engineer',
  'Software Architect',
  'Technical Lead',
  'Engineering Manager',

  // --- Business, Management & Product ---
  'Product Manager',
  'Project Manager',
  'Technical Project Manager',
  'Product Owner',
  'Scrum Master',
  'Business Analyst',
  'Business Development Executive',
  'Business Development Manager',
  'Sales Executive',
  'Sales Manager',

  // --- Non-Technical & HR ---
  'HR Executive',
  'HR Manager',
  'Technical Recruiter',
  'Talent Acquisition Specialist',
  'HR Business Partner',
  'Customer Support Executive',
  'Customer Success Manager',
  'Digital Marketer',
  'Digital Marketing Manager',
  'Product Marketing Manager',
  'SEO Specialist',
  'Content Writer',
  'Graphic Designer',
  'UX Researcher',
  'Technical Writer',
  'Operations Manager',
  'Video Editor',
  'Social Media Manager',
  'Pre-Sales Consultant',
  'IT Support Specialist'
];

const DATE_RANGES = [
  { id: 'all', label: 'All Time' },
  { id: '24h', label: 'Last 24 Hours' },
  { id: '3d', label: 'Last 3 Days' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '15d', label: 'Last 15 Days' }
];

function formatDate(dateStr?: string) {
  if (!dateStr) return '';
  const clean = dateStr.replace(/[^a-zA-Z0-9\s-:,]/g, '').trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(clean);
  const [year, month, day] = clean.split('-').map(Number);
  const d = dateOnly ? new Date(year, month - 1, day) : new Date(clean);
  if (isNaN(d.getTime())) return clean;
  const now = new Date();
  if (dateOnly) now.setHours(0, 0, 0, 0);
  const diffMs = now.getTime() - d.getTime();
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays <= 7) return `${diffDays} days ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const FILTER_BADGES = {
  date: { label: 'Posted Date', Icon: CalendarDays },
  location: { label: 'Location', Icon: MapPin },
  role: { label: 'Role', Icon: BriefcaseBusiness },
  search: { label: 'Search', Icon: Search },
  experience: { label: 'Experience', Icon: BriefcaseBusiness },
  companyType: { label: 'Company type', Icon: BriefcaseBusiness },
};

function FilterBadge({ kind, value, onRemove }: {
  kind: keyof typeof FILTER_BADGES;
  value: string;
  onRemove: () => void;
}) {
  const { label, Icon } = FILTER_BADGES[kind];
  const removeLabel = 'Remove ' + label.toLowerCase() + ' filter for ' + value;

  return (
    <li className={'bigcompany-filter-item bigcompany-filter-item--' + kind}>
      <button
        type="button"
        className="bigcompany-filter-badge"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
      >
        <span className="bigcompany-filter-icon"><Icon size={16} aria-hidden="true" /></span>
        <span className="bigcompany-filter-label">
          <span className="bigcompany-filter-type">{label}</span>
          <span className="bigcompany-filter-value">{value}</span>
        </span>
        <span className="bigcompany-filter-remove"><X size={14} aria-hidden="true" /></span>
      </button>
    </li>
  );
}

export const BigCompanyJobsView: React.FC<BigCompanyJobsViewProps> = ({ onGoHub }) => {
  const [jobs, setJobs] = useState<BigCompanyJob[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters state (strictly: Date Posted, Location, and Role Category only)
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDateFilter, setSelectedDateFilter] = useState('all');
  const [selectedLocations, setSelectedLocations] = useState<Set<string>>(new Set());
  const [selectedRoles, setSelectedRoles] = useState<Set<string>>(new Set());
  const [experience, setExperience] = useState('');
  const [exactExperience, setExactExperience] = useState(false);
  const [companyTypes, setCompanyTypes] = useState<Set<CompanyBusinessType>>(new Set());
  const [sortBy, setSortBy] = useState<'date' | 'company'>('date');
  const [currentPage, setCurrentPage] = useState(1);
  const JOBS_PER_PAGE = 50;

  // Search inside filter sections
  const [locSearch, setLocSearch] = useState('');
  const [roleSearch, setRoleSearch] = useState('');

  // Expand / collapse "+ more" states
  const [showMoreLocs, setShowMoreLocs] = useState(false);
  const [showMoreRoles, setShowMoreRoles] = useState(false);

  // Section toggle state (Accordion)
  const [openSections, setOpenSections] = useState({
    date: true,
    location: true,
    roles: true,
    experience: true,
    companyType: true
  });

  const toggleSection = (s: keyof typeof openSections) => {
    setOpenSections(prev => ({ ...prev, [s]: !prev[s] }));
  };

  // Load jobs from /data/big_company_jobs.json
  useEffect(() => {
    let isMounted = true;
    async function loadData() {
      try {
        const data = await fetchJsonWithFallback<BigCompanyJob[]>('data/big_company_jobs.json', [
          'data/big_company_jobs.json',
          'workday_scraper/big_company_jobs.json'
        ]);
        if (data && isMounted && Array.isArray(data)) {
          setJobs(data.filter(job => !isExpiredListing(job as unknown as Record<string,unknown>)));
          setLoading(false);
          return;
        }
      } catch (err) {
        console.warn('Local big_company_jobs.json fetch failed, trying remote fallback...', err);
      }

      // Fallback to GitHub raw if local not fetched
      try {
        const fbRes = await fetch('https://raw.githubusercontent.com/ragesh28/ALL_CAREER/main/data/big_company_jobs.json');
        if (fbRes.ok) {
          const data = await fbRes.json();
          if (isMounted && Array.isArray(data)) {
            setJobs(data.filter(job => !isExpiredListing(job as unknown as Record<string,unknown>)));
          }
        }
      } catch (e) {
        console.error('All big company jobs sources failed:', e);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadData();
    return () => {
      isMounted = false;
    };
  }, []);

  // Filtered sub-lists for sidebar
  const filteredLocs = useMemo(() => {
    if (!locSearch) return BIG_COMPANY_CITIES;
    return BIG_COMPANY_CITIES.filter(c => c.toLowerCase().includes(locSearch.toLowerCase()));
  }, [locSearch]);

  const visibleLocs = useMemo(() => {
    if (showMoreLocs || locSearch) return filteredLocs;
    return filteredLocs.slice(0, 8);
  }, [showMoreLocs, locSearch, filteredLocs]);

  const filteredRoles = useMemo(() => {
    if (!roleSearch) return BIG_COMPANY_ROLES;
    return BIG_COMPANY_ROLES.filter(r => r.toLowerCase().includes(roleSearch.toLowerCase()));
  }, [roleSearch]);

  const visibleRoles = useMemo(() => {
    if (showMoreRoles || roleSearch) return filteredRoles;
    return filteredRoles.slice(0, 8);
  }, [showMoreRoles, roleSearch, filteredRoles]);

  // Helper to check match excluding one dimension for dynamic faceted counting
  const checkJobMatchWithout = (
    j: BigCompanyJob,
    excludeDim: 'none' | 'location' | 'role' | 'date' | 'companyType',
    term: string
  ): boolean => {
    if (experience !== '') {
      if (!matchesCompanyExperienceGroup(j.experience, Number(experience), exactExperience)) return false;
    }
    if (excludeDim !== 'companyType' && companyTypes.size && !companyBusinessTypes(j.company).some(type => companyTypes.has(type))) return false;
    // 1. Search Query
    if (term) {
      const hay = [j.title, j.company, j.location].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(term)) return false;
    }

    // 2. Date Filter
    if (excludeDim !== 'date' && selectedDateFilter !== 'all') {
      const dateStr = (j.date_posted || j.posted || j.date || '').slice(0, 10);
      if (!dateStr) return false;
      if (dateStr) {
        const jd = new Date(dateStr);
        if (!isNaN(jd.getTime())) {
          const now = new Date();
          now.setHours(0, 0, 0, 0);
          const diffDays = Math.floor((now.getTime() - jd.getTime()) / 86400000);
          if (selectedDateFilter === '24h' && diffDays > 1) return false;
          if (selectedDateFilter === '3d' && diffDays > 3) return false;
          if (selectedDateFilter === '7d' && diffDays > 7) return false;
          if (selectedDateFilter === '15d' && diffDays > 15) return false;
        }
      }
    }

    // 3. Location Filter
    if (excludeDim !== 'location' && selectedLocations.size > 0) {
      let matchedLoc = false;
      for (const loc of selectedLocations) {
        if (companyMatchesCity(j.location, loc)) {
          matchedLoc = true;
          break;
        }
      }
      if (!matchedLoc) return false;
    }

    // 4. Role Filter (Exact regex word-boundary keyword matching from big_company_jobs.html)
    if (excludeDim !== 'role' && selectedRoles.size > 0) {
      const titleLow = (j.title || '').toLowerCase();
      let matchedRole = false;
      for (const role of selectedRoles) {
        const kws = ROLE_KEYWORDS[role] || [role.toLowerCase()];
        const match = kws.some(kw => {
          if (kw.endsWith(' ')) {
            return titleLow.includes(kw);
          }
          const esc_kw = kw.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
          const regex = new RegExp('(?:^|\\s|[\\-_/,])' + esc_kw + '(?:$|\\s|[\\-_/,])', 'i');
          return regex.test(titleLow);
        });
        if (match) {
          matchedRole = true;
          break;
        }
      }
      if (!matchedRole) return false;
    }

    return true;
  };

  // Main filtered jobs matching real web format
  const filteredJobs = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    return jobs.filter(j => checkJobMatchWithout(j, 'none', term)).sort((a, b) => {
      if (sortBy === 'company') {
        return (a.company || '').localeCompare(b.company || '');
      }
      return (b.first_seen || b.fetched_at || b.fetchedAt || b.date || '').localeCompare(a.first_seen || a.fetched_at || a.fetchedAt || a.date || '');
    });
  }, [jobs, searchTerm, selectedDateFilter, selectedLocations, selectedRoles, sortBy, experience, exactExperience, companyTypes]);

  // Dynamic Faceted Counts for real-time counts across filters
  const dynamicCounts = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    const locCounts: Record<string, number> = {};
    const roleCounts: Record<string, number> = {};

    BIG_COMPANY_CITIES.forEach(c => { locCounts[c] = 0; });
    BIG_COMPANY_ROLES.forEach(r => { roleCounts[r] = 0; });

    // 1. Dynamic Location counts: for jobs matching all active filters EXCEPT location
    for (const j of jobs) {
      if (checkJobMatchWithout(j, 'location', term)) {
        for (const c of BIG_COMPANY_CITIES) {
          if (companyMatchesCity(j.location, c)) {
            locCounts[c] = (locCounts[c] || 0) + 1;
          }
        }
      }
    }

    // 2. Dynamic Role counts: for jobs matching all active filters EXCEPT role
    for (const j of jobs) {
      if (checkJobMatchWithout(j, 'role', term)) {
        const titleLow = (j.title || '').toLowerCase();
        for (const role of BIG_COMPANY_ROLES) {
          const kws = ROLE_KEYWORDS[role] || [role.toLowerCase()];
          const match = kws.some(kw => {
            if (kw.endsWith(' ')) return titleLow.includes(kw);
            const esc_kw = kw.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
            const regex = new RegExp('(?:^|\\s|[\\-_/,])' + esc_kw + '(?:$|\\s|[\\-_/,])', 'i');
            return regex.test(titleLow);
          });
          if (match) {
            roleCounts[role] = (roleCounts[role] || 0) + 1;
          }
        }
      }
    }

    const typeCounts = {product:0,services:0};
    for (const job of jobs) if(checkJobMatchWithout(job,'companyType',term)) for(const type of companyBusinessTypes(job.company)) typeCounts[type]++;
    return { locCounts, roleCounts, typeCounts };
  }, [jobs, searchTerm, selectedDateFilter, selectedLocations, selectedRoles, experience, exactExperience, companyTypes]);

  // Pagination slice
  const totalPages = Math.max(1, Math.ceil(filteredJobs.length / JOBS_PER_PAGE));
  const pageJobs = useMemo(() => {
    const start = (currentPage - 1) * JOBS_PER_PAGE;
    return filteredJobs.slice(start, start + JOBS_PER_PAGE);
  }, [filteredJobs, currentPage]);

  const totalApplied = (selectedDateFilter !== 'all' ? 1 : 0) + selectedLocations.size + selectedRoles.size + (experience !== '' ? 1 : 0) + companyTypes.size;
  const query = searchTerm.trim();
  const activeCount = totalApplied + (query ? 1 : 0);
  const postedDate = DATE_RANGES.find(option => option.id === selectedDateFilter)?.label;

  const clearAllFilters = () => {
    setSearchTerm('');
    setExperience('');
    setExactExperience(false);
    setCompanyTypes(new Set());
    setSelectedDateFilter('all');
    setSelectedLocations(new Set());
    setSelectedRoles(new Set());
    setCurrentPage(1);
  };

  const handleAutoApply = () => {
    const jobsToApply = (pageJobs && pageJobs.length > 0 ? pageJobs : filteredJobs)
      .filter(j => (j.apply_url || j.url))
      .slice(0, 30);
    bridgeService.startBatchAutoApply(jobsToApply);
  };

  return (
    <div className="bigcompany-jobs-page" style={{ minHeight: '100vh', background: '#06080f', color: '#f1f5f9' }}>
      {/* ══ TOP NAVBAR (Matching big_company_jobs.html) ══ */}
      <nav className="topnav">
        <div className="topnav-left">
          <div className="topnav-logo" onClick={onGoHub} style={{ cursor: 'pointer' }}>
            <img src={STRING_THEORY_LOGO} alt="ALL_CAREER" />
            <span>ALL_CAREER</span>
            <span style={{ fontSize: '0.75rem', padding: '2px 8px', borderRadius: '12px', background: 'rgba(52, 211, 153, 0.15)', color: '#34d399', fontWeight: 700, marginLeft: '8px' }}>
              Big Company Jobs
            </span>
          </div>
        </div>

        <div className="topnav-center">
          <div className="topnav-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="text"
              id="searchInput"
              placeholder="Search big company jobs..."
              value={searchTerm}
              onChange={e => { setSearchTerm(e.target.value); setCurrentPage(1); }}
            />
          </div>
        </div>

        <div className="topnav-right">
          {/* Auto Apply & History buttons */}
          <div className="topnav-auto-apply-group">
            <button
              className="auto-apply-nav-btn"
              onClick={handleAutoApply}
              title="Auto Apply to visible jobs on this page"
            >
              <Send className="auto-apply-icon" size={15} aria-hidden="true" />
              <span className="auto-apply-text">Auto Apply ({pageJobs.length})</span>
            </button>
            <button
              className="history-nav-btn"
              onClick={() => bridgeService.openHistory()}
              title="View Application History"
            >
              <History className="history-icon" size={15} aria-hidden="true" />
              <span className="history-text">History</span>
            </button>
          </div>

          <div className="topnav-count">
            Showing <span style={{ color: '#34d399', fontWeight: 800 }}>{filteredJobs.length.toLocaleString()}</span> jobs
          </div>
        </div>
      </nav>

      {/* ══ PAGE LAYOUT ══ */}
      <div className="page-layout">
        {/* ══ LEFT SIDEBAR FILTERS (ONLY Posted Date, Location, and Role Category) ══ */}
        <MobileFilters><aside className="sidebar">
          <div className="sidebar-header">
            <span className="sidebar-title">All Filters</span>
            {totalApplied > 0 && (
              <span className="applied-badge visible">
                Applied ({totalApplied})
              </span>
            )}
          </div>

          {/* 1. Posted Date */}
          <div className={`filter-section ${openSections.date ? 'open' : ''}`} id="sec-date">
            <div className="filter-section-header" onClick={() => toggleSection('date')}>
              <span className="filter-section-label">
                <CalendarDays size={14} aria-hidden="true" /> Posted Date
                {selectedDateFilter !== 'all' && <span className="filter-count show">1</span>}
              </span>
              <svg className="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </div>
            <div className="filter-body">
              <div className="filter-body-inner">
                {DATE_RANGES.map(opt => (
                  <div
                    key={opt.id}
                    className={`filter-radio ${selectedDateFilter === opt.id ? 'selected' : ''}`}
                    onClick={() => { setSelectedDateFilter(opt.id); setCurrentPage(1); }}
                  >
                    <div className="custom-radio"><div className="radio-dot"></div></div>
                    <span className="option-label">{opt.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <section className={`filter-section ${openSections.experience ? 'open' : ''}`}>
            <button type="button" className="filter-section-header company-experience-header" onClick={() => toggleSection('experience')} aria-expanded={openSections.experience}>
              <span className="filter-section-label"><BriefcaseBusiness size={14} aria-hidden="true" /> Experience</span>
              <span aria-hidden="true">{openSections.experience ? '−' : '+'}</span>
            </button>
            {openSections.experience && <div className="company-experience-control">
              <div className="exp-slider-wrap">
                <div className={`exp-slider-bubble ${experience === '' ? 'is-everything' : Number(experience)>=10 ? 'is-ten-plus' : ''}`} style={{left:experience===''?'50px':`calc(${(Number(experience)+1)/11*100}% + ${16-(Number(experience)+1)/11*32}px)`}} aria-hidden="true"><span>{experience===''?'Everything':experience==='10'?'10+':experience}</span></div>
                <label className="sr-only" htmlFor="company-experience">Work experience in years</label>
                <input id="company-experience" className="exp-range-slider" type="range" min="-1" max="10" step="1" value={experience===''?-1:Number(experience)} aria-valuetext={experience===''?'Any experience':experience==='10'?'10 or more years':`${experience} years`} onChange={event=>{setExperience(event.target.value==='-1'?'':event.target.value);setCurrentPage(1);}}/>
                <div className="exp-number-scale">{Array.from({length:12},(_,index)=>index-1).map(years=><button type="button" key={years} className={(experience===''?years===-1:Number(experience)===years)?'active':''} aria-pressed={experience===''?years===-1:Number(experience)===years} onClick={()=>{setExperience(years===-1?'':String(years));setCurrentPage(1);}}>{years===-1?'All':years===10?'10+':years}</button>)}</div>
                <div className="exp-slider-labels"><span>Everything</span><span>10+ years</span></div>
                {experience!=='' && experience!=='10' && <label className="company-exact-experience"><input type="checkbox" checked={exactExperience} onChange={event=>{setExactExperience(event.target.checked);setCurrentPage(1);}}/>Exactly {experience} {experience==='1'?'year':'years'} only</label>}
              </div>
              <p>Matches the stated experience requirement. Unknown requirements stay out of a selected experience filter.</p>
            </div>}
          </section>

          <section className={`filter-section ${openSections.companyType?'open':''}`}>
            <button type="button" className="filter-section-header company-experience-header" onClick={()=>toggleSection('companyType')} aria-expanded={openSections.companyType}><span className="filter-section-label"><BriefcaseBusiness size={14} aria-hidden="true"/>Company type{companyTypes.size>0&&<span className="filter-count show">{companyTypes.size}</span>}</span><span aria-hidden="true">{openSections.companyType?'−':'+'}</span></button>
            {openSections.companyType&&<div className="company-type-options">{(['product','services'] as CompanyBusinessType[]).map(type=><label className="company-type-option" key={type}><input type="checkbox" checked={companyTypes.has(type)} onChange={()=>{setCompanyTypes(previous=>{const next=new Set(previous);next.has(type)?next.delete(type):next.add(type);return next;});setCurrentPage(1);}}/><span>{COMPANY_BUSINESS_LABELS[type]}</span><span className="source-count">{dynamicCounts.typeCounts[type].toLocaleString()}</span></label>)}<p>Grouped by the employer’s main business. Hybrid employers can appear in both groups.</p></div>}
          </section>

          {/* 2. Location */}
          <div className={`filter-section ${openSections.location ? 'open' : ''}`} id="sec-location">
            <div className="filter-section-header" onClick={() => toggleSection('location')}>
              <span className="filter-section-label">
                <MapPin size={14} aria-hidden="true" /> Location
                {selectedLocations.size > 0 && <span className="filter-count show">{selectedLocations.size}</span>}
              </span>
              <svg className="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </div>
            <div className="filter-body">
              <div className="filter-body-inner">
                <div className="filter-search colored-search">
                  <svg width="13" height="13" fill="none" stroke="#38bdf8" strokeWidth="2" viewBox="0 0 24 24">
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.35-4.35" />
                  </svg>
                  <input
                    type="text"
                    id="locSearch"
                    placeholder="Search location..."
                    value={locSearch}
                    onChange={e => setLocSearch(e.target.value)}
                  />
                </div>
                <div id="location-options">
                  {visibleLocs.map(city => {
                    const isChecked = selectedLocations.has(city);
                    const count = dynamicCounts.locCounts[city] ?? 0;
                    return (
                      <div
                        key={city}
                        className={`filter-option ${isChecked ? 'checked' : ''}`}
                        onClick={() => {
                          setSelectedLocations(prev => {
                            const next = new Set(prev);
                            if (next.has(city)) next.delete(city);
                            else next.add(city);
                            return next;
                          });
                          setCurrentPage(1);
                        }}
                      >
                        <div className="custom-checkbox">
                          {isChecked && (
                            <svg width="10" height="10" fill="none" stroke="white" strokeWidth="2.5" viewBox="0 0 24 24">
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          )}
                        </div>
                        <span className="option-label">{city}</span>
                        <span className="source-count">({count.toLocaleString()})</span>
                      </div>
                    );
                  })}
                </div>
                {!locSearch && BIG_COMPANY_CITIES.length > 8 && (
                  <span className="show-more-btn" onClick={() => setShowMoreLocs(prev => !prev)}>
                    {showMoreLocs ? '− Show less' : `+ ${BIG_COMPANY_CITIES.length - 8} more`}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 3. Role Category */}
          <div className={`filter-section ${openSections.roles ? 'open' : ''}`} id="sec-roles">
            <div className="filter-section-header" onClick={() => toggleSection('roles')}>
              <span className="filter-section-label">
                <BriefcaseBusiness size={14} aria-hidden="true" /> Role Category
                {selectedRoles.size > 0 && <span className="filter-count show">{selectedRoles.size}</span>}
              </span>
              <svg className="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </div>
            <div className="filter-body">
              <div className="filter-body-inner">
                <div className="filter-search colored-search">
                  <svg width="13" height="13" fill="none" stroke="#38bdf8" strokeWidth="2" viewBox="0 0 24 24">
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.35-4.35" />
                  </svg>
                  <input
                    type="text"
                    id="roleSearch"
                    placeholder="Search roles..."
                    value={roleSearch}
                    onChange={e => setRoleSearch(e.target.value)}
                  />
                </div>
                <div id="roles-options">
                  {visibleRoles.map(role => {
                    const isChecked = selectedRoles.has(role);
                    const count = dynamicCounts.roleCounts[role] ?? 0;
                    return (
                      <div
                        key={role}
                        className={`filter-option ${isChecked ? 'checked' : ''}`}
                        onClick={() => {
                          setSelectedRoles(prev => {
                            const next = new Set(prev);
                            if (next.has(role)) next.delete(role);
                            else next.add(role);
                            return next;
                          });
                          setCurrentPage(1);
                        }}
                      >
                        <div className="custom-checkbox">
                          {isChecked && (
                            <svg width="10" height="10" fill="none" stroke="white" strokeWidth="2.5" viewBox="0 0 24 24">
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          )}
                        </div>
                        <span className="option-label">{role}</span>
                        <span className="source-count">({count.toLocaleString()})</span>
                      </div>
                    );
                  })}
                </div>
                {!roleSearch && BIG_COMPANY_ROLES.length > 8 && (
                  <span className="show-more-btn" onClick={() => setShowMoreRoles(prev => !prev)}>
                    {showMoreRoles ? '− Show less' : `+ ${BIG_COMPANY_ROLES.length - 8} more`}
                  </span>
                )}
              </div>
            </div>
          </div>
        </aside></MobileFilters>

        {/* ══ MAIN CONTENT ══ */}
        <main className="main-content" style={{ flex: 1, padding: '24px 32px', minWidth: 0 }}>
          <aside className="company-listing-notice" aria-label="About these listings">
            <CalendarDays size={18} aria-hidden="true" />
            <p><strong>Focused on recent openings.</strong> We use posting dates or the date first found to keep listings for up to 30 days. Company career pages may show additional older openings.</p>
          </aside>
          {activeCount > 0 && (
            <div className="bigcompany-active-filters">
              <ul className="bigcompany-filter-list" id="activeChips" aria-label="Active filters">
                {selectedDateFilter !== 'all' && postedDate && (
                  <FilterBadge kind="date" value={postedDate} onRemove={() => {
                    setSelectedDateFilter('all');
                    setCurrentPage(1);
                  }} />
                )}
                {experience !== '' && <FilterBadge kind="experience" value={`${exactExperience && experience!=='10'?'Exactly ':''}${experience==='10'?'10+':experience} years`} onRemove={() => { setExperience(''); setCurrentPage(1); }} />}
                {[...companyTypes].map(type=><FilterBadge key={type} kind="companyType" value={COMPANY_BUSINESS_LABELS[type]} onRemove={()=>{setCompanyTypes(previous=>new Set([...previous].filter(value=>value!==type)));setCurrentPage(1);}}/>)}
                {[...selectedLocations].map(location => (
                  <FilterBadge key={location} kind="location" value={location} onRemove={() => {
                    setSelectedLocations(previous => new Set([...previous].filter(value => value !== location)));
                    setCurrentPage(1);
                  }} />
                ))}
                {[...selectedRoles].map(role => (
                  <FilterBadge key={role} kind="role" value={role} onRemove={() => {
                    setSelectedRoles(previous => new Set([...previous].filter(value => value !== role)));
                    setCurrentPage(1);
                  }} />
                ))}
                {query && (
                  <FilterBadge kind="search" value={query} onRemove={() => {
                    setSearchTerm('');
                    setCurrentPage(1);
                  }} />
                )}
              </ul>
              <button type="button" className="premium-reset-btn" onClick={clearAllFilters}>
                <span className="reset-icon-halo">
                  <RotateCcw size={13} className="reset-spin-icon" aria-hidden="true" />
                </span>
                <span className="reset-btn-label">Reset Filters</span>
                <span className="reset-count-badge">{activeCount}</span>
              </button>
            </div>
          )}

          {/* Loading Indicator */}
          {loading && (
            <div id="loading" style={{ textAlign: 'center', padding: '80px 20px', color: '#94a3b8' }}>
              <div className="hub-loader" style={{ margin: '0 auto 16px' }}></div>
              <p>Loading real big company jobs...</p>
            </div>
          )}

          {/* No results */}
          {!loading && filteredJobs.length === 0 && (
            <div id="noResults" style={{ textAlign: 'center', padding: '80px 20px', color: '#94a3b8', fontStyle: 'italic' }}>
              No big company jobs found matching your filters.
            </div>
          )}

          {/* Jobs Grid (Real Big Company Jobs) */}
          {!loading && pageJobs.length > 0 && (
            <div className="jobs-grid" id="jobsGrid">
              {pageJobs.map((job, idx) => {
                const posted = job.date_posted || job.posted || job.date;
                const date = posted ? formatDate(posted) : `Found ${formatDate(job.first_seen || job.fetched_at || job.fetchedAt).toLowerCase()}`;
                const applyUrl = job.apply_url || job.url || '';
                const rawLoc = job.location && job.location !== 'nan' && job.location !== 'None' ? job.location : 'India';
                const cityLoc = companyCityLabel(rawLoc);

                return (
                  <div key={`${job.company}-${job.title}-${idx}`} className="job-card" style={{ animationDelay: `${(idx % 30) * 0.03}s` }}>
                    <div className="card-top">
                      <AuthenticLogoBox company={job.company} job={{ ...job, url: job.apply_url || job.url }} />
                      <div className="card-info">
                        <div className="company-name">{job.company}</div>
                        <div className="job-title" title={job.title}>{job.title || 'Open Position'}</div>
                      </div>
                    </div>

                    <div className="job-meta">
                      <div className="meta-row">
                        <div className="meta-badge loc" title={cityLoc}><MapPin size={13} aria-hidden="true" />{cityLoc}</div>
                      </div>
                      <div className="meta-row">
                        {date && <div className="meta-badge date"><CalendarDays size={13} aria-hidden="true" />{date}</div>}
                        <div className="meta-badge" style={{ color: 'var(--text-main)', borderColor: 'var(--border)' }}>
                          Direct Apply
                        </div>
                      </div>
                    </div>

                    <div className="company-job-facts" aria-label="Verified job details">
                      {job.experience && <span className="company-job-fact company-job-fact--experience"><BriefcaseBusiness size={14} aria-hidden="true" />{job.experience}</span>}
                      {job.salary && <span className="company-job-fact company-job-fact--salary"><Banknote size={14} aria-hidden="true" />{job.salary}</span>}
                      {(job.is_walkin || job.walkin_date) && <span className="company-job-fact company-job-fact--walkin"><Route size={14} aria-hidden="true" />Walk-in{job.walkin_date ? ` · ${job.walkin_date}` : ''}</span>}
                    </div>

                    <div className="card-footer">
                      <span className="card-role" title={job.title}>
                        {job.title}
                      </span>
                      {applyUrl ? (
                        <a
                          href={applyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="apply-btn"
                        >
                          <Send size={13} aria-hidden="true" /> Apply
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {!loading && totalPages > 1 && (
            <div id="pagination" className="pagination-container" style={{ marginTop: '36px', display: 'flex', justifyContent: 'center', gap: '6px' }}>
              <button
                className="page-btn nav-btn"
                disabled={currentPage === 1}
                onClick={() => { setCurrentPage(prev => Math.max(1, prev - 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              >
                ←
              </button>

              {Array.from({ length: Math.min(7, Math.min(totalPages, currentPage + 1)) }, (_, i) => {
                const end = Math.min(totalPages, currentPage + 1);
                const pageNum = Math.max(1, end - 6) + i;
                return <button key={pageNum} className={`page-btn ${currentPage === pageNum ? 'active' : ''}`} aria-current={currentPage === pageNum ? 'page' : undefined} onClick={() => { setCurrentPage(pageNum); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{pageNum}</button>;
              })}

              <button
                className="page-btn nav-btn"
                disabled={currentPage === totalPages}
                onClick={() => { setCurrentPage(prev => Math.min(totalPages, prev + 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              >
                →
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
