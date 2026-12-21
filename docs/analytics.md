# PM Gym Analytics — instrumentation and experiment notes (through v2.8.1)

## December 21, 2026 decision snapshot

**Status: Freeze active development; preserve the existing product.** The experiment's predefined <15% repeat-grading boundary was reached with **1 of 7 (14.3%)** original graded browser IDs receiving a second grade. This decision is documented in [DEC-025](PRODUCT_DECISIONS.md).

| Measure | Observed |
|---|---:|
| Dec 14–20 tracked browser IDs | 57 |
| Dec 14–20 browser IDs with `practice_started` (any practice content) | 23 |
| Dec 14–20 browser IDs with `grade_requested` | 4 |
| Dec 14–20 browser IDs with `grade_received` | 4 |
| Original cohort second-grade rate | **1 / 7 = 14.3%** |
| Netflix LinkedIn impressions / link engagements | 41,534 / 259 |

**Interpretation limits:** These rows are **not** a single conversion funnel: the Netflix LinkedIn numbers, Dec 14–20 Mixpanel browser counts, and original graded-browser cohort refer to different scopes. A browser ID is not a verified person, internal QA may appear in recent grading events, and the original seven-browser sample is too small to establish product-market demand or lack of it. The two external voice testers did not provide feedback; do not classify non-response as a usability failure. Consent gating creates additional Mixpanel blind spots.

**What changes:** No new AI case expansion, features, or recurring acquisition experiments. Operational health may still be monitored and urgent issues fixed. The event dictionary and existing instrumentation below remain documentation of the live system, not a proposal for new analytics work.

---


This release instruments the AI-feedback user journey with seven Mixpanel events (including the Yes/No fairness-rating control that landed with v2.7.0), the `?ref=` attribution super property, adds a
consent-independent Worker-side success counter, and documents the known blind spots.
It is deliberately narrow: no new UI, no new product features, no changes to the grader
itself, and no paid API calls were made to prepare it.

## 1. Event dictionary

All events flow through `mp(event, props)` in [js/app.js](../js/app.js). `mp()` is
consent-gated: it is a no-op unless `localStorage['pmgym_analytics_consent'] === 'accepted'`
AND the Mixpanel SDK has loaded. The SDK uses the EU endpoint
(`https://api-eu.mixpanel.com`) with `ip: false`.

### 1.1 `case_answer_saved`

| | |
|---|---|
| **Trigger** | User clicks **Save Draft** on any case page with a non-empty draft |
| **NOT fired on** | reveal model answer (internal `persistCaseAnswer` is used), typing keystrokes, grade-request internal persist, empty drafts |
| **Properties** | `case_id` (string), `word_count_bucket` (string, one of `0-119`, `120-299`, `300-599`, `600+`), `is_pilot_case` (boolean) |
| **Consent-gated** | Yes |
| **Known limits** | Users can grade without an explicit save, so this is a *diagnostic* step, not a mandatory funnel gate. |

### 1.2 `model_answer_revealed`

| | |
|---|---|
| **Trigger** | User opens a previously hidden model answer |
| **NOT fired on** | hiding the model answer |
| **Properties** | `case_id` (string), `had_answer` (boolean — non-empty draft in textarea at reveal time), `was_graded_first` (boolean — a successful grade existed when reveal happened) |
| **Consent-gated** | Yes |
| **Known limits** | `was_graded_first` is per-browser (no cross-device stitching). |

### 1.3 `grade_requested`

| | |
|---|---|
| **Trigger** | Grading request passes frontend word-count and character validation; emitted BEFORE `fetch()` |
| **NOT fired on** | word-count-under-min answers, grading disabled (`GRADER_ENABLED = false`), non-pilot cases |
| **Properties** | `case_id` (string), `attempt` (integer, 1-based), `assisted` (boolean), `word_count_bucket` (string) |
| **Consent-gated** | Yes |
| **Known limits** | A request labelled `attempt: 2` is not the same as a returning user — see §4.2. |

### 1.4 `grade_received`

| | |
|---|---|
| **Trigger** | Worker returned HTTP 200 **AND** `body.dimensions` is an array **AND** state has been persisted |
| **NOT fired on** | rendering stored feedback, reopening via View Last Feedback, page reload with stored result, invalid responses, failed fetches |
| **Properties** | `case_id` (string), `attempt` (integer), `total_score` (integer or null), `max_total_score` (integer or null), `latency_ms` (integer — monotonic `performance.now()` delta from pre-fetch to after validation) |
| **Consent-gated** | Yes |
| **Known limits** | Firing this event does not prove the result reached the user — the client may crash or close the tab before render. The Worker success counter provides a Worker-confirmed count instead. |

### 1.5 `grade_failed`

| | |
|---|---|
| **Trigger** | Grading request returned a non-2xx HTTP status, OR a 2xx with an invalid body, OR the fetch threw a network exception |
| **Properties** | `case_id` (string), `status` — one of: HTTP status integer (e.g. `429`, `502`, `503`), `'network_error'`, `'invalid_response'` |
| **Consent-gated** | Yes |
| **Known limits** | `'timeout'` is reserved for an explicit AbortController deadline, which does not currently exist. Network exceptions are *not* classified as timeouts. |

### 1.6 `retry_with_fix_clicked`

| | |
|---|---|
| **Trigger** | User clicks **Improve my answer** on a grading result |
| **NOT fired on** | closing the result, reopening the result, editing the textarea without clicking the button |
| **Properties** | `case_id` (string), `attempt` (integer or null — the stored attempt count at click time; null if no prior success) |
| **Consent-gated** | Yes |
| **Known limits** | Measures *intent to improve*, not actual repeat practice. Only a successful second `grade_received` counts as a repeat. |

### 1.7a Voice-input events (v2.8.0)

Three events describe the lifecycle of a dictation session started from the mic button
next to the case-study textarea. They contain no transcript, no audio, and no answer
text — only timing, bucketed length, and short error codes.

| Event | Fires when | Properties |
|---|---|---|
| `voice_input_started` | User clicks the mic button and `SpeechRecognition.start()` succeeds | `case_id`, `is_pilot_case` |
| `voice_input_completed` | Dictation ends (user-stop, silence timeout, or navigation) | `case_id`, `duration_ms` (monotonic), `transcript_length_bucket` (`empty` / `1-59` / `60-299` / `300-999` / `1000+` chars appended to the textarea), `is_pilot_case` |
| `voice_input_failed` | Browser dispatches an error, or `SpeechRecognition` constructor throws | `case_id`, `error_code` (one of `not-allowed`, `no-speech`, `audio-capture`, `network`, `service-not-allowed`, `aborted`, `init_failed`, `start_threw`, or whatever the browser emits — never the raw error message) |

All three are consent-gated through `mp()`. Hidden on browsers without
`SpeechRecognition`; no fallback UI, so unsupported-browser users don't generate events.

### 1.7b `input_method` on grade events

`grade_requested` and `grade_received` carry a new `input_method` property with one of
three values:

| Value | Set when |
|---|---|
| `typed` | The only input to the textarea since the case opened was keyboard typing. |
| `voice` | The only input since the case opened was dictated transcript. |
| `mixed` | Both typing and dictation have contributed to the current answer. |

Per-topic, not per-attempt. Resets when the learner re-enters the case page.

### 1.7 `grade_feedback_rated`

| | |
|---|---|
| **Trigger** | User clicks **Yes** or **No** under "Was this feedback fair?" below the overall summary |
| **NOT fired on** | reopening stored feedback, rendering on reload, closing the panel, repeat clicks on the same attempt (dedup via `grading.rated_attempt`) |
| **Properties** | `case_id` (string), `attempt` (integer), `rating` (`'yes'` or `'no'`), `lever_dimension` (string — the dimension the Biggest Lever pointed to at rating time, or null if no biggest dimension existed) |
| **Consent-gated** | Yes |
| **Known limits** | At most one rating per attempt; a learner regrading the same case produces one new rating slot per successful grade. `lever_dimension` lets us correlate "not fair" votes with the specific dimension we steered them toward. |

### 1.8 `?ref=XYZ` attribution (super property)

Not an event — a Mixpanel super property registered automatically on every event after
analytics consent is accepted.

| | |
|---|---|
| **Trigger** | URL contains `?ref=XYZ` on first visit (first-touch wins; subsequent visits preserve the first marker) |
| **Validation** | Alphanumeric, hyphen, underscore, 1–32 chars. Anything else is ignored. |
| **Persisted to** | `localStorage.pmgym_ref` |
| **URL handling** | The `ref` query param is stripped from the URL (`history.replaceState`) immediately after capture so it does not survive a share or copy-paste. |
| **Registered as** | Mixpanel super property `ref` via `mixpanel.register({ ref })` inside `loadAnalytics()`, so it only reaches Mixpanel when consent has been accepted. Declining analytics does **not** clear the stored marker — it is attribution, not identity. |
| **Example usage** | `?ref=beta` for the private beta invitees; `?ref=linkedin` for a future LinkedIn post. |

**Mixpanel setup:** in the Events view, add `ref` as a global property column. In funnels
and retention reports, add `ref == "beta"` as a filter to isolate invited-beta traffic.
The remainder is the wider acquisition cohort (or `ref == "linkedin"` once that post goes
out).

## 2. Worker-side counters (consent-independent)

The GlobalBudget Durable Object now tracks three counters per UTC day, under one storage
key (no answer text, no IPs, no feedback content):

| Field | Written by | Semantics |
|---|---|---|
| `day` | both paths | Current UTC date, e.g. `2026-11-24` |
| `count` | `POST /reserve` | Reservations taken by `checkRateLimit`. Enforces the production daily cap (**150/day as of v2.7.0**, raised from 20/day in v2.5.0). Hard spending guard. |
| `successes` | `POST /record-success` | Successful grades confirmed by the Worker after `validateAndEnrichResponse`. **New in v2.7.0.** |
| `successes_a2` | `POST /record-success?attempt=N` when `N ≥ 2` | Subset of `successes` where the request was labelled a second-or-later attempt. **New in v2.7.0.** |

### 2.1 What "success" means on the Worker

A success is recorded when:

1. The adapter (`anthropicLLM`) returned without throwing `GraderError`, AND
2. `validateAndEnrichResponse` returned `{ ok: true }` — all evidence quotes are exact
   substrings, every dimension score is 1..3, totals are recomputed server-side.

A success is NOT recorded when:

- The request was rate-limited (429) — rejection happens before adapter call.
- The reservation was denied by the global cap — rejection happens before adapter call.
- The adapter threw (`network_error` / Anthropic 4xx / 5xx).
- The response failed schema validation (no evidence match, missing dimensions).
- The user's browser never received the response (we cannot observe delivery).

A reservation that fails to become a success is NOT returned to the cap. The **150/day**
cap (v2.7.0; raised from v2.5.0's 20/day as the production-equivalent of Malay's
beta-scope recommendation) is the only hard spending guard, and reservations are
intentionally more conservative than successes.

### 2.2 History: last 14 UTC days retained in the same DO row

Since v2.7.0 the DO also persists a bounded rolling history of finalized prior days inside
the same storage key as the live counters. **No new infrastructure** — same DO, same row,
one extra array field capped at 14 entries (deliberately matched to the 14-day
second-answer window). On UTC midnight rollover, the day we're leaving is snapshotted
into history before the live counters reset; older entries beyond 14 are dropped.

A single call to `/ops/counts` therefore returns today's live counters PLUS up to 14 past
days, which is everything the weekly template in §5 needs. No cron, no Logpush, no second
data store.

### 2.3 Operational access: `GET /ops/counts`

A new authenticated endpoint on the main Worker returns the current day's counters as
JSON. **To use it:**

1. Set `OPS_TOKEN` as a Wrangler secret (minimum 24 characters):
   ```
   wrangler secret put OPS_TOKEN --env production
   ```
2. Fetch:
   ```
   curl -H "Authorization: Bearer $OPS_TOKEN" \
        https://pm-gym-grader-production.joshisanket80.workers.dev/ops/counts
   ```
3. Response (today plus history for the last 14 finalized UTC days):
   ```json
   {
     "day": "2026-11-30",
     "count": 7, "successes": 6, "successes_a2": 2,
     "history": [
       { "day": "2026-11-29", "count": 11, "successes": 9, "successes_a2": 3 },
       { "day": "2026-11-28", "count": 4,  "successes": 4, "successes_a2": 0 }
     ]
   }
   ```

Security properties:

- If `OPS_TOKEN` is unset or shorter than 24 chars, the endpoint returns 401 (fails
  closed — counters are never leaked to an unauthenticated caller).
- Token comparison is constant-time to avoid timing side channels.
- Response has `Cache-Control: no-store`.
- The DO stores only `{ day, count, successes, successes_a2 }`; the endpoint cannot leak
  answer text, feedback, evidence quotes, or IPs because those were never written.

### 2.3 Counter failure mode

If `POST /record-success` fails after a validated grade, the error is logged by reason
code only (no payloads) and **the grading response still returns to the user**. The
success counter is a measurement surface, not a user-blocking dependency.

## 3. Mixpanel funnel and retention report setup

### 3.1 Funnel: "Pilot case → successful grade"

In Mixpanel → Funnels, create a new funnel with these steps (all restricted to the four
pilot cases):

| Step | Event | Filter |
|---|---|---|
| 1 | `practice_started` | `content_type = case_study` AND `content_id ∈ {case-study-fotmob, case-study-cricbuzz, case-study-spotify, case-study-swiggy}` |
| 2 | `case_answer_saved` | `is_pilot_case = true` *(diagnostic — not a mandatory step; see note below)* |
| 3 | `grade_requested` | *(all)* |
| 4 | `grade_received` | *(all)* |

**Important:** mark step 2 as optional / diagnostic in the funnel definition, because a
learner can submit a valid grade without ever clicking Save Draft. Also break down by
`case_id` and by `attribution` dimensions where available.

Secondary funnel for failure analysis:

| Step | Event | Property |
|---|---|---|
| 1 | `grade_requested` | *(all)* |
| 2 | `grade_failed` | group by `status` |

### 3.2 Retention: 14-day second-answer rate (primary metric)

Create a Retention report (or an equivalent cohort analysis) with:

- **Cohort-forming event:** `grade_received`, attempting the user's FIRST ever
  `grade_received`. In Mixpanel this is a "First time event occurs" condition.
- **Return event:** `grade_received`, any case_id in the pilot set.
- **Window:** 14 days.
- **Cohort maturity:** exclude any user whose first `grade_received` is within the last
  14 days from the "final" column of the report. In the weekly template below, those users
  are reported separately as "immature cohorts".

To match the experiment definition exactly:

- **Denominator:** distinct Mixpanel users whose first `grade_received` is ≥ 14 days before
  the measurement date.
- **Numerator:** that same set, with at least one additional `grade_received` strictly
  after the first and within 14 days of it.
- **"A second answer" includes both** a revised submission for the same case AND a new
  submission for a different pilot case.

### 3.3 Decision thresholds (set beforehand, do not change mid-experiment)

| 14-day second-answer rate | Decision |
|---|---|
| ≥ 30% | Continue, subject to independent human calibration before expanding AI grading. |
| 15–29% | Iterate and retest. |
| < 15% | Freeze expansion and reassess the product hypothesis. |

**Target cohort size:** 30 independent first-graded users. **Decision deadline:** 2026-12-31.

## 4. Known blind spots and how to interpret them

### 4.1 Consent bias

Mixpanel sees only users who accepted analytics. The Worker success counter
(`successes` / `successes_a2`) sees every validated grade regardless of consent.

**Weekly reconciliation procedure** (see template below):

1. Pull the Worker's `successes` for each UTC day (via `GET /ops/counts`, or accumulate
   `wrangler tail` logs if the ops token is not yet provisioned).
2. Pull Mixpanel's `grade_received` count for the same UTC day range.
3. Compute `delta = successes - mixpanel_grade_received`.

Differences arise from, in priority order:

- Users who declined analytics consent.
- Users whose analytics request was blocked (ad-blocker, corporate firewall, offline).
- Browser / network failures between Worker 200 and client event emission.
- Any instrumentation bug.

**Do not** interpret the whole delta as "N users declined consent". The decomposition is
unknowable from our data; this is a bound on the consent-gated view, not a precise count.

### 4.2 Cross-device identity fragmentation

Without login, a learner who grades on a laptop and returns on a phone is two Mixpanel
users. This causes the measured second-answer rate to **undercount** returning humans.

Distinguish three concepts that are sometimes conflated:

| Concept | Source | Caveat |
|---|---|---|
| `attempt >= 2` on a successful grade | Worker `successes_a2` or Mixpanel `grade_received.attempt` | A single tab-local counter. Does NOT prove a returning human — one session can reach attempt 5. |
| Second successful grade for the same browser identity | Mixpanel retention report | Bounded above by consent + bounded below by device fragmentation. |
| A returning person within 14 days | Not directly observable | The experiment estimate approximates this with the Mixpanel cohort, with known biases. |

We deliberately do not add accounts, logins, or fingerprinting to resolve this. The
estimate is interpreted with the fragmentation caveat.

### 4.3 Score-change is diagnostic, not the outcome

The product question is *repeat practice*, not *score improvement*. Report score
distributions and median latency as diagnostic data only.

### 4.4 Beta vs wider cohorts

- **Group A — 10 invited beta testers:** maintained as a list OUTSIDE Mixpanel (privately
  shared contact details). No fingerprinting. In Mixpanel we treat them the same as any
  anonymous user; qualitative feedback from them is tracked out-of-band.
- **Group B — wider acquisition:** everyone we observe in Mixpanel. First-time
  `grade_received` events define cohort entry.

The two groups may overlap in the Mixpanel view and we accept that limitation.

### 4.5 Left-censoring

Users who received grades before v2.7.0 (soft-launch window 2026-11-23 to 2026-11-24)
may appear as "first-timers" the first time they are seen post-instrumentation. For the
primary cohort analysis, pick a measurement start date **≥ 2026-11-24** (first full day
of instrumentation) and exclude anonymous IDs that were seen before that date without a
`grade_received`. This is documented in the weekly template.

### 4.6 Internal QA

Any `grade_requested` / `grade_received` events from in-session browser QA runs are
likely to be rare and do not reliably correlate with a distinguishable Mixpanel
identity. We deliberately do not collect additional personal info to filter them.
The weekly template includes a line item for noting them if they are reliably
identifiable (e.g. by date, by `latency_ms` outliers from stubbed fetches).

## 5. Weekly measurement template

Use this block each Monday for the prior UTC week (`YYYY-MM-DD` to `YYYY-MM-DD`). Copy
into whatever doc you use for weekly readouts; nothing in it needs Mixpanel's own report
builder.

```
## Week of <start> to <end>  (UTC)

### Worker (consent-independent)
- successes:              N
- successes_a2:           N
- reservations (count):   N  (cap=150/day)
- days observed:          N / 7

### Mixpanel (consent-dependent)
- grade_received events:            N
- distinct users successfully graded: N
- distinct first-time graders:      N
- mature 14-day cohort size:        N   <- first-grade event ≥ 14 days before report date
- repeated within 14 days:          N
- 14-day second-answer rate:        X.X%

### Failures and latency
- grade_requested:             N
- grade_failed by status:      { 429: N, 502: N, 503: N, network_error: N, invalid_response: N }
- grading success rate:        X.X%  (grade_received / grade_requested)
- median latency_ms:           N

### Supporting metrics
- Model-answer reveals:         N
- retry_with_fix_clicked:       N
- case_answer_saved explicit:   N
- score distribution (diagnostic): mean, p25, p75, range

### Reconciliation
- Worker successes − Mixpanel grade_received = Δ
- Share of delta that is explainable:  (unknowable precisely — document bounds only)

### Qualitative (out-of-band)
- Beta fairness feedback:   [free text]
- Beta usefulness feedback: [free text]

### Limitations and caveats
- Cross-device fragmentation may undercount repeat users.
- Cohort maturity: X users excluded as immature.
- Internal QA events: [noted / not identifiable this week]

### Decision for next week
- Continue / Iterate / Freeze per the pre-set thresholds in §3.3.
```

**Do not** invent historical data. If the Worker was not yet recording successes for a
given day, the row is `unavailable` — not zero.

## 6. Outstanding gaps and proposed infrastructure

- **`OPS_TOKEN` is provisioned and rotated.** `/ops/counts` is live behind a Bearer
  token check. The secret can be rotated at any time with `wrangler secret put
  OPS_TOKEN --env production` and a value only the operator chooses.
- **`grade_feedback_rated` is shipped** as of v2.7.0 (Yes/No "Was this feedback fair?"
  under the overall summary, dedup via `grading.rated_attempt`, emits with
  `lever_dimension` so "not fair" votes are correlatable with the lever target).
- **Explicit timeout handling.** Fetch currently has no client-side deadline. A later
  change can add an AbortController with a reasonable budget; the `grade_failed` schema
  already reserves `'timeout'` for that case so the event dictionary does not need to
  change.
- **Worker attempt counts ≠ returning users.** `successes_a2` on the DO is the count of
  successful grades labelled attempt ≥ 2. Those can all come from a single user in a
  single session — the counter is not an upper bound on distinct returning humans.
  See §4.2 for the full three-way distinction between tab-local attempt, repeat
  browser-identity grade, and returning person.
- **No new provider, no new dashboard inside PM Gym.** Mixpanel + `/ops/counts` are the
  surfaces.

---

**Product principle:** build the minimum measurement infrastructure necessary to test
the riskiest product assumption (does structured AI feedback cause repeat practice?)
without expanding the product's scope.
