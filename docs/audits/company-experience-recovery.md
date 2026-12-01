# Big Company experience recovery

An active known job can receive missing experience without becoming a new job.
Original publication and first-seen dates stay intact; expired identities never
enter recovery. All four company collection pipelines use the same recovery
contract. `Recover Big Company Experience` also checks saved jobs independently
of whether they appear on the next listing page.

## Per-job outcomes

| Outcome | Behavior |
| --- | --- |
| Experience found | Save the verified short value. Explicit fresher eligibility is preserved. |
| Not mentioned | Save a completed outcome separately. Do not repeatedly send that description to AI. |
| Description unavailable | Try that individual posting at most three failed reads; record a description error. Empty failures are not cached. |
| AI unknown | Two normal calls, then one quality call. After three actual calls, record an AI error. |
| API quota / deadline | Defer when no request can be sent. Never invent completed attempts or bypass provider limits. |

Attempt reservations are written before network calls, so restarts preserve the
budget. A health check discovers Cloudflare and Gemini model inventories and
tests allowed extraction models. Listing a model does not imply inference access.
Unavailable models are skipped in favor of another configured model. A stronger
model is selected only for the third attempt; the next job starts with normal
models again.

`Check Company AI Health` separately checks explicit work experience, fresher
eligibility and absent requirements on normal and quality candidates. No API
credentials, complete descriptions, response bodies or quoted evidence are saved
in the recovery reports. The admin page lists missing-description failures, AI
errors and API deferrals separately from company/source and proxy failures.

The recovery workflow runs after company collectors, daily around 04:00 India
time, or manually. Its default batch is 100 active jobs. It checkpoints each job;
later batches prioritize untouched jobs. Terminal errors stay visible for review
and do not silently restart another three-attempt cycle on the next day.
