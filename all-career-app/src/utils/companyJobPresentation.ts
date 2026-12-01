const CITY_ALIASES: Record<string,string> = {
  bangalore:'Bengaluru',bengaluru:'Bengaluru',gurgaon:'Gurugram',gurugram:'Gurugram',
  chennai:'Chennai',hyderabad:'Hyderabad',mumbai:'Mumbai',pune:'Pune',noida:'Noida',
  delhi:'Delhi',kolkata:'Kolkata',ahmedabad:'Ahmedabad',coimbatore:'Coimbatore',
  kochi:'Kochi',cochin:'Kochi',trivandrum:'Thiruvananthapuram',thiruvananthapuram:'Thiruvananthapuram',
  jaipur:'Jaipur',lucknow:'Lucknow',indore:'Indore',nagpur:'Nagpur',bhubaneswar:'Bhubaneswar',
  patna:'Patna',chandigarh:'Chandigarh',guwahati:'Guwahati',visakhapatnam:'Visakhapatnam',
  surat:'Surat',vadodara:'Vadodara',ghaziabad:'Ghaziabad',faridabad:'Faridabad',
  mangalore:'Mangaluru',mangaluru:'Mangaluru',mysore:'Mysuru',mysuru:'Mysuru',trichy:'Tiruchirappalli',
  tiruchirappalli:'Tiruchirappalli',madurai:'Madurai',bhopal:'Bhopal',nashik:'Nashik',
  secunderabad:'Secunderabad',guntur:'Guntur',vijayawada:'Vijayawada',warangal:'Warangal',
  mohali:'Mohali',gandhinagar:'Gandhinagar',salem:'Salem',nellore:'Nellore',tirupati:'Tirupati',
  hosur:'Hosur',kozhikode:'Kozhikode',thrissur:'Thrissur',ernakulam:'Ernakulam',
};

/** Never infer a city from a state code, office code, or the employer's HQ. */
export function companyCityNames(location: string | undefined): string[] {
  const value = String(location || '').toLowerCase();
  const matches = [...value.matchAll(/\b[a-z]+\b/g)].map(match=>CITY_ALIASES[match[0]]).filter(Boolean);
  return [...new Set(matches)];
}

export function companyCityLabel(location: string | undefined): string {
  const cities=companyCityNames(location);
  if(cities.length) return cities.join(' · ');
  if(/\bremote|work from home\b/i.test(location || '')) return 'Remote';
  return 'City not listed';
}

export function companyMatchesCity(location: string | undefined, city: string): boolean {
  if(city==='Remote') return /\bremote|work from home\b/i.test(location || '');
  return companyCityNames(location).includes(CITY_ALIASES[city.toLowerCase()] || city);
}

export type CompanyBusinessType = 'product' | 'services';
export const COMPANY_BUSINESS_LABELS = {product:'Product-based',services:'Service-based'};
const product = `3M|ABB|Adobe|Agoda|Airbnb|AMD|Amazon|Apple|Applied Materials|Arista Networks|Atlassian|Autodesk|Automation Anywhere|Bank of America|BlackRock|Bloomberg|BMW|Booking Holdings COE|Broadcom|Cadence|Celonis|Chargebee|Cisco|Citrix|Cloudflare|Cohesity|Confluent|Continental|Cure.fit|Databricks|Dell|Dream11|Dropbox|Electronic Arts|Eli Lilly|Expedia Group|Fidelity Investments|Flipkart|Freshworks|Goldman Sachs|Google|Graviton Research|Hasura|Hasura/PromptQL|Hitachi|Honeywell|HP|HPE|HubSpot|IBM|Intel|Intuit|John Deere|JPMorgan Chase|Juniper Networks|KLA|LinkedIn|Lowe's India|MakeMyTrip|Mastercard|Meta|Micron Technology|Microsoft|MongoDB|Morgan Stanley|Myntra|Netflix|Nokia|Novartis|Nutanix|Nvidia|Nykaa|Ola|Oracle|Palo Alto Networks|PayPal|Paytm|PhonePe|Qualcomm|Ramco Systems|Razorpay|Rippling|Roblox|Salesforce|Samsung|SAP|Schneider Electric|ServiceNow|Siemens|Siemens Energy|Snap|Snowflake|Sony|Splunk|Spotify|Sprinklr|Stripe|Swiggy|Synopsys|Target|Tesco Bengaluru|Texas Instruments|TotalEnergies|Tower Research|Toyota|Twitter|Uber|Ubisoft|Unity|Visa|VMware|Volkswagen|Walmart|Western Digital|Workday|WorldQuant|Zepto|Zerodha|Zoho|Zomato|Zscaler`;
const services = `Accenture|Alvarez & Marsal|Bain & Company|Birlasoft|Bounteous|Capgemini|Cognizant|Coforge|Crossover|Deloitte|DXC Technology|EPAM Systems|Ernst & Young|EY|Genpact|GlobalLogic|Globant|HCLTech|HCL Technologies|Hexaware Technologies|IBM|Infosys|Intellect Design|Kearney|KPIT Technologies|KPMG|LatentView Analytics|LTIMindtree|LTI Mindtree|McKinsey|Mphasis|Mu Sigma|Nagarro|NTT DATA|Optum|Persistent Systems|PwC|Publicis Sapient|Quest Global|Schlumberger|Sify Tech|SLK Software|Societe Generale|Subex|Tata Elxsi|TCS|Tech Mahindra|Thoughtworks|Tiger Analytics|UBS|UST|Virtusa|Wipro|Zensar Technologies|ZS Associates`;
const employerKey=(name:string)=>name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'');
const products=new Set(product.split('|').map(employerKey)), serviceProviders=new Set(services.split('|').map(employerKey));
export function companyBusinessTypes(company: string): CompanyBusinessType[] {
  const key=employerKey(company);
  return [...(products.has(key)?['product' as const]:[]),...(serviceProviders.has(key)?['services' as const]:[])];
}
