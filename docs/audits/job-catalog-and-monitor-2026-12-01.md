# Job catalog and company monitoring repairs — 1 December 2026

## Walk-in evidence and expiry

The Naukri reader previously accepted any nonempty `walkInDetail` object, including contact-only metadata, as an interview event. Storage, catalog publication, and the browser also promoted image/flyer sources into walk-ins without checking the text.

The shared policy now requires explicit event wording or a verified official event. A phone number, generic interview assessment, image source, or legacy flag/date alone is insufficient. OCR-derived events retain a short evidence snippet; ordinary hiring flyers remain ordinary jobs. Both the supplied Evodigital description and its compact legacy record are classified as an ordinary fresher job.

Fresh event checks are stored by stable identity in a separate verification index. This lets a corrected positive or negative result update an existing job without treating it as a new listing or changing its archival identity. The same corrections are journaled, reapplied after checkpoint recovery, and consumed by the catalog publisher and daily cleanup. Full descriptions are not part of this event index.

Known interview dates expire after the final event day in India time. The browser rejects ended interviews immediately, the hourly catalog excludes them, and Naukri's daily checkpoint cleans active indexes **after** restoring/rebasing and replaying its job journal. Original archive receipts remain. This ordering prevents checkpoint replay from undoing cleanup.

## Company collection

All legacy engines can reuse the current verified public-board adapters. A foreign-only feed no longer prevents trying an India HTML/browser reader.

Repairs verified with live India results:

| Employer | Repair |
| --- | --- |
| Accenture | Public Workday feed; recognize custom location bullet fields |
| Automation Anywhere | Public Workday feed |
| Fidelity Investments | Public Workday feed |
| Palo Alto Networks | Public Workday feed |
| Celonis | Public Greenhouse feed |
| Databricks | Public Greenhouse feed |
| Atlassian | Recognize official numeric detail URLs and read each table row's location |
| EPAM Systems | Observed public search API, native IDs, country/city metadata and pagination |
| Bloomberg | India search and sibling location parsing on its Avature board |

TotalEnergies' outdated career host was corrected, but that change alone does not establish usable India results. Other unresolved sources remain visible. Successful reads are not claims of complete coverage: HTML samples and bounded audits never authorize deleting missing job identities.

The read-only **Check Company Sources** workflow can recheck exact employer names, or the companies currently needing attention. It records route health without AI calls or storing sample job descriptions. Proxy exhaustion remains separate from website failures. Failed alternate routes remain accessible even when another route works.

## Separate publication charts

- **All Jobs:** compares stable published identities against the previous snapshot. A compact 60-day membership ledger stays outside the Pages artifact. Title changes and repeat publication do not create new arrivals. Older pages missing native IDs are matched back to the current catalog before the first comparison.
- **Big Company Jobs:** sums verified publication reports using India calendar days. Health checks and unverified reports cannot increase counts.
- Each chart shows today, the recorded last seven days, and active listings. Missing observations remain unknown. The first observed All Jobs day is partial; the system does not invent historical daily counts from posting dates.

## Website presentation

Big Company Jobs uses rectangular cards, city-only labels, the existing experience-slider style, exact-experience selection, removable product/service company filters, and the original recent-listing policy. A state code alone is displayed as “City not listed,” without guessing a city. Unclassified employers remain available in the unfiltered list; hybrid employers can appear in both business groups.

The official LeetCode Top Interview 150 snapshot was checked against all 150 supplied titles and their order. It already matches the official plan. IDs join the question catalog for topics and available acceptance/frequency metadata; missing metrics are not fabricated.

## Verification

Regression coverage includes event evidence, phone-only false positives, date ranges, India midnight, archive durability, cleanup surviving checkpoint recovery, first-publication identity counts, missing chart days, shared board recovery, Workday locations, EPAM pagination, city labels, business groups, and the official 150 metadata join. Browser checks cover desktop, narrow desktop and phone layouts.

The original Naukri URL and Instagram reel were not readable through the unauthenticated web fetch. The provided full Naukri description was used as the reproducible classification example; the reel's contents are not treated as verified evidence.
