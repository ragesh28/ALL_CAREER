# Company source recovery — 4 December 2026

All 58 employers in the supplied admin report were investigated. This audit separates repaired readers, verified empty queries, blocked access and unresolved parsing. It does not claim every employer was fixed.

## Evidence

- [58-company GitHub public-reader check](https://github.com/ragesh28/ALL_CAREER/actions/runs/47277078942): 24 returned India samples. Counts below are bounded samples capped at 50, not total vacancies.
- [Nine-board production-reader audit](https://github.com/ragesh28/ALL_CAREER/actions/runs/47277083046): seven returned India jobs, Kearney confirmed an empty query, and Alvarez & Marsal remained blocked. Cadence returned 24 India jobs and a description in this later audit despite the earlier limit.
- Local MakeMyTrip detail verification read 3,328 description characters and explicit 4–6 years of experience after correcting its request headers. Descriptions are not published in this report.
- Regression checks cover identity, experience, duplicate/retention safeguards, publication, source completeness and admin ordering. Edge desktop/mobile checks confirmed recovery clearing while retaining failed-route history.

An empty response proves only that the configured board/query completed. It does not establish that an employer has no jobs on every site. GlobalLogic's legacy board cannot confirm current employer coverage, so its empty response now remains under review.

## Automatic admin recovery

- Each company observation keeps its actual check time and board ID. A slow older run cannot replace a newer observation.
- A verified recovery removes the employer from the attention list. Older failed routes remain in expandable history. Stale or unchecked companies are not marked healthy.
- The page checks for updates every minute and when returning to it. Older cached reports cannot revive a warning cleared by a newer report.
- HTTP 200 is insufficient. Unparsed records, partial HTML pages and incomplete legacy boards cannot confirm absence or authorize identity-history deletion.
- Branch checks do not publish production status. Read-only checks do not call AI, publish descriptions or count as new-job collection. Provider issues remain separate.

## Employer results

| Employer | GitHub result | India sample | Fix or remaining issue |
| --- | --- | ---: | --- |
| Accenture | Returned jobs | 40 | Corrected Workday TLS/User-Agent mismatch. |
| Alstom | Returned jobs | 50 | Fixed capitalized jobLocation, India search and pagination. |
| Alvarez & Marsal | Blocked | 0 | Current Jobvite India reader works locally; GitHub still returns HTTP 403. |
| Bain & Company | Needs repair | 0 | HTTP/browser career inspection yielded no validated India posting. |
| BigBasket | Needs repair | 0 | Official Darwinbox destination returns a tenant shell without job data. |
| BlackRock | Returned jobs | 10 | Recovered current official India HTML board; partial coverage remains explicit. |
| Blue Prism | Empty India query | 0 | Verified SS&C Workday query for Blue Prism and India. Unfiltered parent-board fallback is disabled. |
| BMW | No India-tagged locations | 0 | Complete official RSS feed works; advertised locations did not match India. |
| Cadence Design Systems | Intermittent limit | 0 | Later native audit returned 24 India jobs and a description. Limits remain recorded. |
| Cloudera | Returned jobs | 2 | Existing official reader returned usable India records. |
| Confluent | Needs repair | 0 | Careers now points toward IBM; no reliable current India reader verified. IBM roles are not relabeled Confluent. |
| Crossover | Needs repair | 0 | Rendered page/public requests did not expose usable linked India records. |
| Cure.fit | Returned jobs | 50 | Recovered Cult.fit Zwayam form API, pagination, native IDs and job-specific details. |
| D. E. Shaw | Returned jobs | 50 | Recovered native IDs, cleaned titles and HYD location codes. Full descriptions remain incomplete. |
| Danfoss | Returned jobs | 25 | Recovered complete official RSS feed and native GUIDs. |
| Epic Games | No India-tagged locations | 0 | Complete Greenhouse feed works. |
| Expedia Group | Returned jobs | 5 | Existing Workday reader returned India jobs. |
| Fidelity Investments | Returned jobs | 8 | Corrected compatible Workday transport. |
| Flipkart | Needs repair | 0 | Official Turbohire destination inspected; no usable public listing response recovered. |
| Fortinet | Returned jobs | 14 | Added Oracle India search; foreign rows no longer exhaust the India sample limit. |
| GE | Needs repair | 0 | Current destination is GE Vernova; a verified GE-branded reader remains unresolved. Subsidiaries are not silently renamed. |
| GlobalLogic | Needs current-board verification | 0 | Empty legacy SmartRecruiters response cannot establish current India coverage. Absence confirmation is disabled. |
| Globant | Returned jobs | 18 | Added current SAP requisition API, IN country filter, pagination and genuine share URLs. |
| IBM | Needs repair | 0 | Corporate/external career pages inspected without recovering a usable India feed. |
| Intellect Design | Needs repair | 0 | Current career route did not complete reliably over HTTP/browser. |
| John Deere | Returned jobs | 2 | Verified official India search/RSS routes and corrected location extraction. |
| Kearney | Empty India query | 0 | Official Recsolu India-organization query explicitly completed with zero results. |
| KPMG | Returned jobs | 25 | Recovered official KGS Oracle CX_3 board and native IDs. |
| Maersk | Returned jobs | 50 | Existing public reader returned India jobs. |
| MakeMyTrip | Returned jobs | 46 | Added official allJobs API and genuine opportunity URLs. Private/group-mismatched records are excluded; explicit experience and detail reading verified. |
| Mercedes-Benz | Returned jobs | 50 | Added observed Beesite search API, native requisitions, India locations and publication dates. Position start dates are not posting dates. |
| Mu Sigma | Needs repair | 0 | Public WordPress page lacked a verified independently linked live requisition. |
| NatWest Group | Blocked | 0 | Official India route still returns HTTP 403 on GitHub. |
| Netflix | Needs listing-reader repair | 0 | Browser rendered one genuine India detail; a reliable paginated listing feed remains unverified. |
| Novartis | Returned jobs | 35 | Existing Workday reader returned India jobs. |
| Nykaa | Blocked | 0 | Public career route returns HTTP 403. |
| Ola | Blocked | 0 | Current career route returns HTTP 403 on GitHub. |
| PagerDuty | No India-tagged locations | 0 | Complete Greenhouse feed works. |
| Pinterest | No India-tagged locations | 0 | Complete Greenhouse feed works. |
| Riot Games | No India-tagged locations | 0 | Verified complete Greenhouse feed works. |
| S&P Global | Returned jobs | 49 | Replaced obsolete Workday production route with current Jibe API. |
| Samsung | Returned jobs | 31 | Existing public reader returned India jobs. |
| Snap | Returned jobs | 2 | Fixed query-ID links and table locations. Related descriptions must match the same job ID. |
| Societe Generale | Returned jobs | 50 | Recovered current all-job-offers route and icon-wrapped locations. |
| Sony | Empty India query | 0 | Verified official Sony Jobs CTA to SonyGlobalCareers Workday; configured India query completed empty. |
| Splunk | Needs repair | 0 | No reliable current India feed verified. Broad Cisco jobs are not imported as Splunk. |
| Subex | Needs repair | 0 | Official Darwinbox v2 destination returns a tenant shell without usable jobs. |
| Tech Mahindra | Needs parser repair | 0 | Public WebForms roles exist, but stable per-job links/details remain unresolved. This is not evidence of no jobs. |
| TotalEnergies | Needs India-reader repair | 0 | Public Avature pagination works; bounded global pages returned no confirmed India sample. The board is not marked empty. |
| Toyota | Empty board query | 0 | Replaced obsolete corporate URL with official Toyota Bharat RSS; valid response is currently empty. |
| Twitter | Blocked | 0 | Configured public career route is blocked; no current X feed verified. |
| UBS | Returned jobs | 33 | Recovered current India LinkID and BrassRing preload JSON, native IDs and full skills sections. Updated dates are not posting dates. |
| Virtusa | Blocked | 0 | Official configured route returns HTTP 403 on GitHub. |
| VMware | Returned jobs via parent source | 5 | Broadcom reader is filtered for VMware and India instead of all India roles. This remains a parent-company source. |
| Volkswagen | No India-tagged locations | 0 | Complete official RSS feed works. |
| Zepto | Challenge/error response | 0 | Public career routes did not return usable jobs. |
| Zomato | Needs repair | 0 | HTTP/browser public routes did not expose a verified linked India feed. |
| ZS Associates | Returned jobs | 50 | Recovered current Jibe/iCIMS India API and pagination. |

## Safeguards and remaining work

Existing first-seen dates and durable identities remain authoritative. Recovered readers do not reset old jobs to today. Partial pages cannot remove previously seen identities. Descriptions and credentials are excluded from this audit.

Blocked, limited and unresolved readers remain visible in admin. Further work requires a reliable current public board/session or a healthy configured provider for the blocked sites. Full-description recovery is incomplete for some working listing readers, including D. E. Shaw.
