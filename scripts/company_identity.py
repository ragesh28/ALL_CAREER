"""Exact employer identity for curated company jobs; never first-word matching."""
import ast
from functools import lru_cache
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
ALIASES = {
    'Meta': ['Meta Platforms', 'Meta Platforms Inc', 'Meta Platforms Technologies', 'Facebook', 'Facebook India Online Services'],
    'Google': ['Google LLC', 'Google India', 'Google Operations Center'],
    'Microsoft': ['Microsoft Corporation', 'Microsoft India', 'Microsoft India R&D'],
    'Amazon': ['Amazon Development Centre India', 'Amazon Development Center India', 'Amazon Web Services', 'Amazon AI', 'Amazon.com'],
    'HCLTech': ['HCL Technologies', 'HCL Tech'],
    'TCS': ['Tata Consultancy Services', 'TCS (Prime/Digital)'],
    'Infosys': ['Infosys (SP/DSE)'],
    'Walmart': ['Walmart Global Tech', 'Walmart Global Tech India'],
    'SAP': ['SAP Labs', 'SAP Labs India'],
    'Citi': ['Citibank', 'Citicorp Services India'],
    'Goldman Sachs': ['Goldman Sachs Group'],
    'Optum': ['Optum (UnitedHealth Group)'],
    'Juniper Networks': ['Juniper Networks / HPE'],
    'LTIMindtree': ['LTI Mindtree', 'LTM', 'Larsen & Toubro Infotech'],
    'Schlumberger': ['SLB'],
    'S&P Global': ['S&P Global Market Intelligence'],
    'Accenture': ['Accenture in India', 'Accenture India'],
    'IBM': ['International Business Machines', 'IBM India'],
    'AT&T': ['AT&T Global Business Services India'],
    'Standard Chartered': ['Standard Chartered Bank'],
    'Capgemini': ['Capgemini Invent', 'Capgemini Engineering'],
    'Mercedes-Benz': ['Mercedes-Benz Group'],
    'Ford': ['Ford Motor Company'],
    'Dell': ['Dell Technologies'],
    'HPE': ['Hewlett Packard Enterprise', 'Hewlett Packard Enterprise | HPE'],
    'Marvell': ['Marvell Technology'],
    'McKinsey': ['McKinsey & Company'],
    # These are separate employers, not aliases of their parent/older brand.
    'Siemens Healthineers': [],
    'GE Vernova': [],
    'GE Aerospace': [],
    'BMW TechWorks India': [],
}
LEGAL = {'pvt','private','ltd','limited','inc','incorporated','llc','llp','corp','corporation','plc'}


def employer_key(name):
    text = unicodedata.normalize('NFKC', str(name or '')).casefold().replace('&',' and ')
    words = re.findall(r'[^\W_]+', text, re.UNICODE)
    while words and words[-1] in LEGAL:
        words.pop()
    return ''.join(words)


def clean_config_name(name):
    text = re.sub(r'^\d+\.\s*','',str(name or '')).strip()
    return re.sub(r'\s*\((?:phenom|workday|greenhouse|smartrecruiters|oracle|taleo|icims)\)\s*$', '',text,flags=re.I).strip()


@lru_cache(maxsize=1)
def known_employers():
    lookup = {}
    names = []
    for filename in ('scripts/company_sources.json','scripts/company_scraper2_sources.json','workday_scraper/companies_links.json'):
        path = ROOT / filename
        if path.exists():
            rows = json.loads(path.read_text(encoding='utf-8'))
            names.extend(row['company'] for row in rows if isinstance(row,dict) and row.get('company'))
    path = ROOT / 'step3_big_company_scrape.py'
    if path.exists():
        for node in ast.parse(path.read_text(encoding='utf-8')).body:
            if isinstance(node,ast.Assign) and any(isinstance(target,ast.Name) and target.id=='TOP_COMPANIES' for target in node.targets):
                try:
                    values = ast.literal_eval(node.value)
                except (ValueError,TypeError):
                    continue
                if isinstance(values,list):names.extend(values)
    for name in names:
        name = clean_config_name(name)
        lookup[employer_key(name)] = name
    # Reviewed aliases override source labels, retaining the canonical spelling.
    for canonical, aliases in ALIASES.items():
        for name in [canonical,*aliases]:
            lookup[employer_key(name)] = canonical
    return lookup


def canonical_company(name):
    raw = clean_config_name(name)
    return known_employers().get(employer_key(raw),raw)


def employer_matches(actual, expected):
    if not str(actual or '').strip() or str(actual).strip().casefold() in ('nan','none','null'):
        return False
    return employer_key(canonical_company(actual)) == employer_key(canonical_company(expected))


def known_employer(name):
    return employer_key(name) in known_employers()


def is_aggregator_job(job):
    source = str(job.get('source','')).casefold()
    url = str(job.get('apply_url') or job.get('url') or '').casefold()
    return any(term in source or term in url for term in ('indeed','linkedin'))


def accepted_company_job(job):
    company = job.get('company')
    actual = job.get('source_company')
    if actual and not employer_matches(actual,company):
        return False
    return not is_aggregator_job(job) or known_employer(company)
