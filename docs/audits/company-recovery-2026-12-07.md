# Company recovery — 7 December 2026

Scope: the latest admin attachment contains 32 companies. These checks use public career sources, anonymous browsers where required, and no AI. Full descriptions are read only for verification and are not committed in this report. A successful collection check is not a claim that new jobs were published.

## Verified local recoveries

| Company | India jobs returned in this bounded check | Job-specific description sample | Repair |
| --- | ---: | --- | --- |
| IBM | 1,000 | Blocked; remains missing | Current public IBM careers search API; native job IDs and explicit country retained. Search previews are not treated as descriptions. |
| Grundfos | 31 | Returned | Current SAP recruiting API with pagination and posting start dates. |
| Dell | 85 | Returned | Current branded Oracle site, India location facet, alphanumeric requisitions, and encoded pagination parameters. |
| Lenovo | 50 | Returned | Current country filter, card locations, native posting IDs, and the role description rather than the company introduction. |
| GlobalLogic | 99 | Returned | Current official India-filtered career pages replace the incomplete legacy board. Native IRC IDs and page links are retained. |
| Bain & Company | 32 | Returned | Current public API in its anonymous career browser session; India results are selected before the sample limit. |

Counts are bounded observations, not complete employer vacancy totals. IBM reached the 1,000-result verification limit. HTML and browser samples never authorize deleting retained job identities.

## Other fresh outcomes

- Athenahealth, Autodesk, and Novartis returned India jobs without a new reader repair. Earlier failures do not prove a persistent outage.
- Thoughtworks' current API returned 37 overseas jobs and no confirmed India location. It is no longer using the retired Greenhouse endpoint.
- TotalEnergies' actual India filter explicitly returned “No jobs found.” That state is healthy for this checked filter, but does not authorize deleting saved identities.

## Still requiring investigation

These are unresolved outcomes, not claims that scraping is impossible. A landing page, third-party search result, or HTTP 200 without genuine postings is not accepted as a repair.

| Company | Current issue |
| --- | --- |
| Alvarez & Marsal | Public career page rejects the current request with HTTP 403. |
| BigBasket | Official career link reaches a tenant shell; no validated live posting feed yet. |
| Confluent | Career link redirects to IBM. A separately verified Confluent employer scope is needed before importing parent-company jobs. |
| Crossover | Public listings exist, but remote eligibility and the actual hiring brand must be verified before saving them as India/Crossover jobs. |
| Flipkart | Current TurboHire board has not returned validated postings through the existing reader. |
| GE | Configured link now belongs to GE Vernova. Preserve the separate employer identity; do not label its jobs as generic GE. |
| ITC Infotech | Current portal times out or returns an error page from this environment. |
| Intellect Design | Old HTTP route fails; browser reveals an Adrenalin candidate portal that still needs a validated listing adapter. |
| McKinsey | No usable public sample from the configured reader; browser/request failures remain. |
| Mu Sigma | Career marketing page has not exposed a verified live posting list. |
| Netflix | Job-specific data is visible, but the full India listing/search route has not been verified. A single hard-coded job is not a collection reader. |
| Nykaa | Current career request is blocked. |
| Ola | Marketing career page did not return validated postings. |
| Splunk | Career link now redirects to Cisco. A verified Splunk employer scope is needed before importing parent-company jobs. |
| Subex | Public Darwinbox link has not yielded a validated live feed. |
| Tally Solutions | Public job HTML is available, but the site's company filter returns empty. Distinct role identities and subsidiary attribution need verification before saving. |
| Tech Mahindra | Role cards are visible; a stable read-only posting/detail path still needs verification. Apply/shortlist controls were not triggered. |
| Twitter | Current redirected career request is blocked; no verified X/Twitter employer board. |
| Virtusa | Configured public career request is blocked. |
| Zepto | Current board is blocked or rate limited. |
| Zomato | Career request is blocked or returns no validated postings. |

## Verification and publication

GitHub runner [47827108703](https://github.com/ragesh28/ALL_CAREER/actions/runs/47827108703) independently checked all 32 targets: **9 returned India jobs, 2 returned verified no-India results, and 21 remain unresolved**. All six repaired readers passed on the runner. The three already-working sources are included in the nine.

Bounded proxy tests did not recover usable jobs from ITC Infotech or Virtusa. Provider failures are recorded separately from site results. The investigation tool was also repaired to include newer configured boards and reject unknown requested companies rather than silently skip them; A fresh [Alvarez & Marsal investigation](https://github.com/ragesh28/ALL_CAREER/actions/runs/47828591239) using the corrected inventory still returned no usable jobs after direct HTTP, browser and one configured proxy request. It remains flagged.

The full Python regression suite passed locally (219 checks before the inventory regression was added). The expanded GitHub regression and frontend checks also passed, including the inventory regression. The final deployed monitor verification follows the main-branch health run. Existing job storage, AI credential handling, 30-day expiry, and saved-ID safeguards remain in place.


## Latest main-branch verification

Production [check 47830637921](https://github.com/ragesh28/ALL_CAREER/actions/runs/47830637921), after merging [PR 29](https://github.com/ragesh28/ALL_CAREER/pull/29), again confirmed all six repaired readers. This run returned India jobs from **7** targets and verified no-India results from **2** targets. **23** targets remain flagged.

Athenahealth and Autodesk, which returned jobs in the earlier check, both returned HTTP 429 in the production check. They are intermittent rate-limit cases and remain visible. The current warning reduction is therefore **32 to 23**, not 32 to 21. The other 21 unresolved companies are listed above.

The final source revision passed **220 Python regression checks**, the admin monitor regression, and frontend build/checks. Probe results update source health without being counted as new saved jobs. The source merge is `23d7cfa11c548cac50abacf667c0189409efe068`; this report-only update preserves subsequent catalog and monitor data.


The live verification caught and fixed a status-classification gap: TotalEnergies’ explicit, verified empty India page was still marked “needs review” because it is not a complete historical snapshot. Source health now accepts that separate empty-page proof while keeping `complete_snapshot=false` for job-ID retention. The follow-up regression covers warning removal, preserved snapshot safety, and rejected HTTP-error evidence.
