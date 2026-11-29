import React, { useState, useEffect } from 'react';
import { Layers3, Search, Star } from 'lucide-react';
import { CompanyLogo } from '../common/CompanyLogo';
import { getPracticeCompanyBrand } from '../../data/practiceCompanyBranding';
import { practiceCompanyKey, type PracticeCompany } from '../../utils/practiceCompanies';

interface PracticeSidebarProps {
  selectedMode: string;
  onSelectMode: (mode: string) => void;
  selectedCompany: string;
  onSelectCompany: (company: string) => void;
  companiesList: PracticeCompany[];
  resetKey?: number;
}

export const PracticeSidebar: React.FC<PracticeSidebarProps> = ({
  selectedMode,
  onSelectMode,
  selectedCompany,
  onSelectCompany,
  companiesList,
  resetKey
}) => {
  const [search, setSearch] = useState('');
  useEffect(() => { setSearch(''); }, [resetKey]);

  const companiesByName = new Map<string, (typeof companiesList)[number]>();
  const query = search.trim().toLowerCase();
  for (const company of companiesList) {
    const key = practiceCompanyKey(company.name);
    if (!key.includes(practiceCompanyKey(query))) continue;
    const existing = companiesByName.get(key);
    if (!existing) companiesByName.set(key, company);
  }
  const filteredCompanies = [...companiesByName.values()].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <aside className="practice-sidebar">
      {/* Search Box */}
      <div className="practice-search-box">
        <Search size={15} aria-hidden="true" />
        <input
          type="text"
          placeholder="Search Company..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      {/* Company & Category List */}
      <div className="practice-company-list">
        {/* Top 150 Interview Questions */}
        <button type="button" aria-pressed={selectedMode === 'top150'}
          className={`practice-company-item ${selectedMode === 'top150' ? 'active' : ''}`}
          style={{ border: '1px solid #fbbf24' }}
          onClick={() => onSelectMode('top150')}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: '20px', height: '20px', background: '#fbbf24', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'black', fontWeight: 'bold', fontSize: '0.8rem' }}>
              <Star size={14} aria-hidden="true" />
            </div>
            <span style={{ color: '#fbbf24', fontWeight: 'bold' }}>Top Interview 150</span>
          </div>
          <span className="practice-count-tag" style={{ background: '#fbbf24', color: 'black', fontWeight: 'bold' }}>
            150
          </span>
        </button>

        {/* 2. All Questions (Master) (Purple) */}
        <button type="button" aria-pressed={selectedMode === 'all_questions'}
          className={`practice-company-item ${selectedMode === 'all_questions' ? 'active' : ''}`}
          style={{ border: '1px solid #a855f7' }}
          onClick={() => onSelectMode('all_questions')}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: '20px', height: '20px', background: '#a855f7', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 'bold', fontSize: '1rem' }}>
              <Layers3 size={14} aria-hidden="true" />
            </div>
            <span style={{ color: '#a855f7', fontWeight: 'bold' }}>All Questions</span>
          </div>
          <span className="practice-count-tag" style={{ background: '#a855f7', color: 'white', fontWeight: 'bold' }}>
            Master
          </span>
        </button>

        {/* 3. Companies List with Authentic Logos */}
        {filteredCompanies.map(c => {
          const isSelected = selectedMode === 'company' && selectedCompany.toLowerCase() === c.name.toLowerCase();
          return (
            <button type="button" aria-pressed={isSelected}
              key={c.name}
              className={`practice-company-item ${isSelected ? 'active' : ''}`}
              onClick={() => onSelectCompany(c.name)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <CompanyLogo name={c.name} size={20} brand={getPracticeCompanyBrand(c.name)} />
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '170px' }}>
                  {c.name}
                </span>
              </div>
              <span className="practice-count-tag" title={c.count === null ? 'Unique question count loads when opened' : 'Unique questions'}>{c.count === null ? '…' : c.count.toLocaleString()}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
