# Company job availability and identity

The **Daily Company Job Availability** workflow is scheduled at **03:45 IST**. GitHub may delay scheduled runs. A manual run can select employers or check all saved company jobs and retained history, including listings already hidden by the 30-day rule. To recheck specific saved listings on the same day, enter their URLs one per line in the **job_urls** input.

## Identity and age

- The shared store checks both published jobs and `data/company_job_history/<company>.json` before spending description/AI requests on a new job.
- The identity is a SHA-256 hash of canonical employer plus the supplied native job ID; when there is no native ID, it uses the canonical application URL. Tracking parameters are removed while requisition parameters are retained.
- A listing expires 30 days after its original posting/first discovery, whichever is earlier. The first-discovery date never advances when it is scraped or checked again. Its ID remains recorded while the original job remains available, so it cannot return as a newly discovered listing.
- The availability checker extracts observed Greenhouse posting IDs, Lever UUIDs, SmartRecruiters posting IDs, Workday/Oracle requisition IDs, Workable shortcodes, and job-ID query parameters where supported. Other career sites retain their existing native ID or canonical URL identity; it never guesses an ID from a title.
- The dated per-company inventory in `docs/audits/company-job-identities-2026-12-15.csv` covers the 199 employers in the saved catalog at audit time. There were 17,877 saved listings: 5,193 with an explicit `job_id` field and 12,684 using URL identity.

## Closure evidence

| Result | Action |
| --- | --- |
| Greenhouse ID is absent from a validated, complete, unfiltered official list **and** its job API says `404: Job not found` | Remove the listing and retained ID immediately |
| A Deloitte USI detail URL redirects to Deloitte's own “Page not found” screen, or S&P Global's current careers page identifies the matching requisition as unavailable | Remove the listing and retained ID immediately |
| A specific job endpoint returns 404/410 or its main heading explicitly says that job is closed | Confirm on two distinct checking dates before removal; same-day reruns do not count twice |
| Matching official API record or matching JobPosting structured data | Keep the ID; do not republish an already expired listing |
| Redirect, HTTP 200 shell, timeout, 401/403/429/5xx, malformed/partial board, challenge, or undecidable page | Keep the listing and ID; report an unknown result |
| Aggregator link without an original career URL | Keep it and report that the original career URL is needed |

Every employer is covered by the daily inventory. A site that hides its status behind JavaScript or a block can remain **unknown** until a reliable reader is available. Unknown does not mean active, closed, or successfully verified. The checker does not use AI or save descriptions.

Greenhouse lists are cached once per board per run. The S&P Global checker looks up requisition numbers from legacy Workday links on the company's current careers site. Query variants of the same posting share closure evidence. Other links use specific job endpoints with up to eight workers and two simultaneous requests per host. Rate-limited or blocked hosts are paused for the rest of that run.

## Persistence and publication

Confirmed closed jobs leave both `data/big_company_jobs.json` and `workday_scraper/big_company_jobs.json`. Their entries leave the retained-ID ledger and matching legacy `seen_job_ids.json` values. A compact closure receipt lasts at most seven days to stop a concurrently running, older scraper from restoring the job. Receipts are rechecked for reopening, do not extend their own expiry, and then age out. A confirmed reopened posting clears its receipt and may be collected again.

All company writers consult the closure receipts before enrichment/upsert. The publisher also reads the **latest remote** receipts during each merge, including when the producer's checkout predates the cleanup. This prevents a concurrent metadata update or stale scraper snapshot from restoring a confirmed closed job.

The daily run saves `data/company_scraper2/availability/state.json`, `closed.json`, and `latest.json`. A report records checked/pending counts, active/closed/unknown results per company, and jobs/IDs removed. There are no API secrets or description text in these files. The workflow uploads these as a seven-day artifact and writes a run summary.

Before its runtime budget ends, it saves a checkpoint. A bounded continuation checks the oldest unchecked IDs first and skips IDs checked on the same date. If a cycle remains incomplete, the pending count stays visible and the next scheduled run resumes in that order. Successful publication triggers the Pages deployment automatically.

## Verification and commands

```powershell
python -m unittest tests.test_company_availability tests.test_company_scraper2 tests.test_company_publication -v
python -m scripts.company_availability --root <test-copy> --companies Razorpay --max-seconds 120
gh workflow run company_job_availability.yml --ref main --field companies=Razorpay
```

On 2026-12-15, the isolated live Razorpay test checked 43 saved IDs: 13 remained available and 30 were confirmed closed. The supplied posting `4761165005` redirected to `?error=true`, was absent from the 25-job official board, and its job API returned `Job not found`. Its listing and history entry were removed. The test also expired 33 public records under the existing 30-day rule without discarding their history.

Official references: [Greenhouse Job Board API](https://docs.greenhouse.io/job-board), [Lever Postings API](https://github.com/lever/postings-api), [SmartRecruiters Posting API endpoints](https://developers.smartrecruiters.com/docs/endpoints).
