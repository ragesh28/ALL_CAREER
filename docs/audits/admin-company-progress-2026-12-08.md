# Admin company progress and daily recovery checks

The four primary admin sections are native keyboard-accessible disclosures. Their open state is remembered on the device. Big company collection is now Big company progress. Corpus rows and data rendering are unchanged.

Company website issues are counted once per employer, numbered, and grouped newest first by the opening date of the current failure episode in Asia/Kolkata. Repeated failures, stale data and missing checks preserve that date. A verified recovery closes the episode; only a newer failure reopens it with a new date. Provider credit errors do not open a company website issue. Existing unresolved sources begin tracking on 8 December 2026, without claiming an unknown historical start date.

The 23 reviewed failing sources are paused in production collection, without deleting catalogs or identity history. The Check Company Sources workflow probes all 224 configured employers daily at 02:00 IST, independently of production pauses. A fresh positive India-job result permits collection to resume. A verified empty board clears its warning but does not resume a paused collector until India jobs return. Run the workflow manually with all_companies enabled for an immediate complete check. Source results trigger the existing Workflow Health & Telemetry Monitor, which persists episode history and refreshes admin data.

The distribution table describes stored catalog source labels, including upstream aggregator labels and career-site variants. It is not a list of currently running portal scrapers or evidence that every saved record is India-only. The All Jobs menu groups these labels into fewer source choices.
