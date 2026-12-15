import React, { useEffect, useState } from 'react';
import { MobileFilters } from '../common/MobileFilters';
import { GlobalLogoPill } from '../common/GlobalLogoPill';
import { PracticeSidebar } from './PracticeSidebar';
import { PracticeContent } from './PracticeContent';
import { fetchJsonWithFallback } from '../../utils/urlHelper';
import { practiceRequest } from '../../services/practiceData';
import { groupPracticeCompanies, practiceCompanyKey, type PracticeCompany } from '../../utils/practiceCompanies';
import { defaultPracticeFilters, type PracticeFilters } from '../../utils/practiceFilters';
import { readPracticeHash, writePracticeHash, type PracticeLocation } from '../../utils/practiceUrl';
import './practice.css';

interface Props { onGoHub: () => void; onNavigateToJobs?: (company: string) => void }
const fallbackNames = ['Accenture','Adobe','Amazon','Apple','Atlassian','Bloomberg','Cisco','Flipkart',
  'Goldman Sachs','Google','Infosys','LinkedIn','Meta','Microsoft','Oracle','TCS','Uber','Wipro'];

export const PracticeView: React.FC<Props> = ({ onGoHub, onNavigateToJobs }) => {
  const [location, setLocation] = useState(() => readPracticeHash(window.location.hash));
  const { mode: selectedMode, company: selectedCompany, filters } = location;
  useEffect(() => {
    const restore = () => {
      if (window.location.hash.split('?')[0] === '#practice') setLocation(readPracticeHash(window.location.hash));
    };
    window.addEventListener('hashchange', restore);
    window.addEventListener('popstate', restore);
    return () => { window.removeEventListener('hashchange', restore); window.removeEventListener('popstate', restore); };
  }, []);
  const navigate = (next: PracticeLocation, replace = false) => {
    const hash = writePracticeHash(next);
    if (window.location.hash !== hash) window.history[replace ? 'replaceState' : 'pushState'](null, '', hash);
    setLocation(next);
  };
  const changeFilters = (patch: Partial<PracticeFilters>) => navigate(
    { ...location, filters: { ...filters, ...patch } }, Object.keys(patch).length === 1 && 'query' in patch);

  const [resetKey, setResetKey] = useState(0);
  const [companies, setCompanies] = useState<PracticeCompany[]>(groupPracticeCompanies(fallbackNames));
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let rows;
      try { rows = await practiceRequest('/api/companies'); }
      catch { rows = await fetchJsonWithFallback<any[]>('data/leetcode_companies.json').catch(() => []); }
      if (!cancelled && Array.isArray(rows) && rows.length) setCompanies(groupPracticeCompanies(rows));
    })();
    return () => { cancelled = true; };
  }, []);
  const selectMode = (mode: string) => navigate({ ...location, mode, company: '' });
  const selectCompany = (company: string) => navigate({ ...location, mode: 'company', company });
  const selected = companies.find(company => practiceCompanyKey(company.name) === practiceCompanyKey(selectedCompany));
  const updateCount = (name: string, count: number) => setCompanies(previous => previous.map(company =>
    practiceCompanyKey(company.name) === practiceCompanyKey(name) ? { ...company, count } : company));
  return <div className="practice-page">
    <header className="practice-app-header">
      <GlobalLogoPill onGoHome={onGoHub} />
      <div className="practice-app-heading"><h1>Learn coding</h1><p>Interview questions. Your way to practice.</p></div>
    </header>
    <div className="practice-layout">
      <MobileFilters><PracticeSidebar selectedMode={selectedMode} onSelectMode={selectMode}
        selectedCompany={selectedCompany} onSelectCompany={selectCompany} companiesList={companies} resetKey={resetKey} /></MobileFilters>
      <PracticeContent selectedMode={selectedMode} selectedCompany={selectedCompany}
        companies={companies} onSelectCompany={selectCompany} filters={filters} onChangeFilters={changeFilters}
        companyAliases={selected?.canonical ? [selected.name] : selected?.aliases || [selectedCompany]}
        onNavigateToJobs={onNavigateToJobs} onCompanyCountUpdate={updateCount}
        onClearScope={() => selectMode('all_questions')}
        onReset={() => { navigate({ mode: 'all_questions', company: '', filters: defaultPracticeFilters }); setResetKey(key => key+1); }} />
    </div>
  </div>;
};
