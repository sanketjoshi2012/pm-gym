# PM Gym — Product Decision Log

This document records the significant product decisions behind PM Gym, backfilled from
release history, CHANGELOGs, and session notes. It is a **living document**: new entries
are appended as decisions are approved, and existing entries are only updated when their
outcome / validation status materially changes.

The format for each entry:
- **Context** — what forced the decision, with a date bound.
- **Options considered** — what we weighed, not just what we picked.
- **Decision** — the choice.
- **Rationale** — why this one won.
- **Trade-offs** — what we knowingly gave up.
- **Outcome / current validation** — what we observed, or the still-open signal we're waiting for.

Backfill rule: for decisions that predate this log, entries are reconstructed from the
release that implemented them. Where no durable evidence exists for an earlier debate,
the "Options considered" field is marked *"reconstructed from the shipped outcome; prior
alternatives not documented"* rather than invented.

---

## DEC-001 · Platform shape: single-page static app on GitHub Pages (MVP)

- **Context:** Early–Oct 2026. A single operator (Sanket) wanted learners to practise PM scenarios without an auth wall or a backend to maintain.
- **Options considered:**
  1. Static single-page app on GitHub Pages, data in `js/data.js`, state in `localStorage`.
  2. Lightweight hosted backend with accounts (Supabase / Firebase).
  3. Notion-based learning hub.
- **Decision:** Option 1 (static SPA + Pages + localStorage).
- **Rationale:** Zero hosting cost, no identity surface, no privacy footprint for progress data, immediate shippability by one person.
- **Trade-offs:** No server-side analytics by construction, no cross-device state, no soft deletion of accounts (because there are no accounts).
- **Outcome:** Shipped through v1.x. Later releases layered a Cloudflare Worker for grading only (DEC-005); the Pages+static shape is unchanged. Confirmed appropriate for solo-operator scale.

---

## DEC-002 · 15 case studies spanning a diverse industry set, 4 AI-graded

- **Context:** Late Oct – Nov 2026. v2.2 promoted case teardowns to the hero; v2.4 added 5 cases bringing the library to 15.
- **Options considered:**
  1. Grow the library broadly (many cases, model answers for all, no AI).
  2. Deep-focus on a small pilot (4 cases) with AI grading, keep 11 model-answer-only.
  3. AI-grade every case.
- **Decision:** Option 2 — exactly four pilot cases (FotMob, Cricbuzz, Spotify, Swiggy) carry AI grading; the other eleven stay model-answer + rubric only.
- **Rationale:** Bounded surface to calibrate (one rubric per pilot, 5–6 dimensions each); avoids cost blow-out before the experiment metric is validated; the "AI feedback on 4 selected cases" line is honest and sets expectation.
- **Trade-offs:** Learners browsing non-pilot cases cannot get AI feedback; some discovery friction if a learner expected it on every case (mitigated by homepage copy + per-case banner in v2.6/v2.7).
- **Outcome:** `PILOT_CASE_IDS` has held across every release since v2.1. Malay's Review 3 signed off on this scope. Currently correct; revisit if the Dec 31 experiment hits the ≥30% branch.

---

## DEC-003 · AI grading model: Anthropic Claude Haiku 5.5

- **Context:** v1.10.0 wired the real model in. Decision made before the production Worker went live in v2.0.0.
- **Options considered:** Haiku 5.5 vs. Sonnet 5.5 vs. a third-party fine-tuned grader.
- **Decision:** `claude-haiku-5-5` via the Messages API (reconstructed from the shipped outcome; prior alternatives not documented in detail).
- **Rationale:** Cost per grade ≈ $0.00115 median (measured in later calibration); latency ≈ 7–9s (acceptable for a single click + spinner UX); schema-constrained JSON output stable across runs. A heavier model would have doubled latency and multiplied cost for marginal rubric-dimension gain on 3-point scales.
- **Trade-offs:** Haiku is mildly more generous on partial-credit edge cases than a stricter model would be. See DEC-008 — this was later measured and mitigated.
- **Outcome:** Measured reliability in v2.5.0 calibration: **100% technical success, zero fabricated evidence quotes, 65.7% exact agreement with one human reviewer, 95.2% within-one-point.** Decision stands.

---

## DEC-004 · Fixed rubric per case, 5–6 dimensions, 1–3 point scale with server-side total

- **Context:** v1.7.0 wrote `js/grader-rubric.js` with explicit anchors.
- **Options considered:**
  1. Free-form AI feedback (no rubric constraint).
  2. Fixed rubric with 1–3 scale and server-recomputed totals.
  3. 1–5 scale for finer-grained discrimination.
- **Decision:** Option 2. 1–3 scale per dimension, explicit anchor text per level, validator in `worker/src/schema.js` recomputes `total_score` and `max_total_score` so the LLM's own totals are never trusted.
- **Rationale:** Bounded scale makes calibration tractable with small sample sizes; schema enforcement at the Worker makes it impossible for the LLM to inflate a score through arithmetic.
- **Trade-offs:** 3 levels compress borderline answers; a 2.5 feels like a 2 or a 3. Experienced reviewers legitimately disagree on these edges (DEC-008).
- **Outcome:** Dimension-level determinism across 3 identical runs: 7/8 answers perfectly identical, 1/8 flipped a single dimension by 1 point. Decision stands.

---

## DEC-005 · Grading runs on a Cloudflare Worker + Durable Object, not from the client

- **Context:** v1.8.0–v2.0.0.
- **Options considered:**
  1. Browser calls Anthropic directly with an API key in the page (fatal; anyone can steal the key).
  2. Serverless function on Cloudflare / Vercel / Netlify.
  3. Lightweight Node server.
- **Decision:** Cloudflare Worker + GlobalBudget Durable Object + KV rate-limit store.
- **Rationale:** Secrets live only in Wrangler's secret store, DO gives atomic global-cap enforcement (which a stateless function cannot), KV handles per-client limits approximately, free tier is comfortable at our scale.
- **Trade-offs:** Vendor lock-in to CF primitives; Worker test environment different from local Node tests.
- **Outcome:** Shipped v2.0.0, hardened through v2.3 → v2.7. Worker has been correct under every production hit measured. Reliable.

---

## DEC-006 · Global daily grading cap sized to budget (20 → 150)

- **Context:** v1.9.0 introduced the DO cap at 20/day. v2.5.0 kept it. v2.7.0 raised it to 150/day for the public beta.
- **Options considered (v1.9):** 20, 50, 100, 500.
- **Options considered (v2.7):** 150 (Malay's recommendation), 300 (public-LinkedIn-safe), 500 (aggressive).
- **Decision:** 20/day at launch; **150/day** from v2.7.0.
- **Rationale:** The cap is the only hard spend guard, so we sized it from measured cost (≈ $0.00120/grade median, ≈ $0.00165 upper) against the stated €10–20/month budget. 150 projects to ~$5–8/month, leaving ~30% headroom. 300 would cost ~€10, leaving no margin for growth; 500 would exceed budget at the upper bound.
- **Trade-offs:** 150 is still consumable in a few hours if a LinkedIn post takes off; the kinder 429 copy (v2.7.0 Priority 6 §6.4) is the UX mitigation, not a cap replacement.
- **Outcome:** Live on 2026-11-30. Weekly reconciliation via `/ops/counts` history (DEC-013) will show if it's binding. Rollback is one line + a redeploy.

---

## DEC-007 · Freeze grading during Cohort 21 calibration (v2.3.0)

- **Context:** 2026-11-19. Cohort 21 was lined up to provide independent human calibration answers. Keeping the public grader live would mean learners getting AI feedback before we knew whether that feedback was defensible.
- **Options considered:**
  1. Freeze: `GRADER_ENABLED = false` + Worker `LLM_PROVIDER = "off"`, keep code paths intact.
  2. Keep grading live and label as experimental.
  3. Remove the grader entirely.
- **Decision:** Option 1. Hard freeze, code preserved, flipped back in one commit later.
- **Rationale:** Calibration was the gate for responsible exposure; the freeze protected against "we told users this was validated" while gathering the signal. Preserving code made resumption low-risk.
- **Trade-offs:** 4–5 days of invisible-to-user grading paused. In hindsight the cohort didn't materialize at the planned size (DEC-008), so the delay didn't buy as much calibration data as hoped.
- **Outcome:** Freeze lifted in v2.5.0 after the synthetic + single-reviewer calibration passed Malay's bars. The freeze mechanism itself (flag-based) is now reusable for future emergencies.

---

## DEC-008 · Calibrate with a single human reviewer (yourself), 20 synthetic answers

- **Context:** 2026-11-23. Cohort 21 recruitment produced only one answer. The 10 private beta invitees were the alternative source of hand-scored data, but not instrumented yet.
- **Options considered:**
  1. Delay the beta indefinitely until more human raters appear.
  2. Hand-score 20 ChatGPT-generated answers yourself, run the AI grader blind against them, report the gap with its limitations explicitly.
  3. Skip calibration and rely on synthetic agreement only.
- **Decision:** Option 2.
- **Rationale:** Something > nothing, and the alternative was months of delay. Malay set the acceptance bar (≥60% exact, ≤ 1-point disagreements, zero fabricated quotes) and we met it.
- **Trade-offs:** One-reviewer benchmark is NOT inter-rater reliability. The limitation is documented in every release note, in `docs/analytics.md §4`, and must be in the LinkedIn launch copy.
- **Outcome:** 65.7% exact / 95.2% within-1 / MAE 0.39 / 0 fabricated quotes. All 5 two-point disagreements were AI-generous (DEC-003 trade-off materialised). Replacement plan: keep opted-in beta answers for a 20-answer hand-score, which needs a tiny opt-in UI (tracked as a future decision).

---

## DEC-009 · Biggest Lever that stays visible during revision (v2.6.0)

- **Context:** 2026-11-24. The v2.5.0 "Improve my answer" button hid the entire feedback card, forcing learners to edit from memory.
- **Options considered:**
  1. Keep behaviour; rely on the learner to open "View last feedback" manually.
  2. A persistent compact Biggest Lever panel below the editor + "View full feedback" link.
  3. Sticky positioning so the full panel floats as the learner scrolls.
- **Decision:** Option 2.
- **Rationale:** Named by the lever's dimension and its score (e.g. *"Prioritisation Reasoning · 1/3"*), compact enough to not dominate a mobile viewport, specific enough to be actionable. Sticky was ruled out because it covers the editor on 375px screens.
- **Trade-offs:** The compact panel duplicates the lever block from the full panel on wide screens (while both are open), so we enforce "one at a time" with hidden-state management.
- **Outcome:** Malay Review 3 described this as *"the real retention hook"* and *"the best part of the product"*. Zero regressions in v2.7.0 regression suite. Keep.

---

## DEC-010 · Consent-gated Mixpanel on EU host, no fingerprinting, no accounts

- **Context:** v1.6.1 and refined through v2.7.0. Built in Berlin, so GDPR-aware from the start.
- **Options considered:**
  1. Mixpanel EU host + explicit consent banner, device ID only.
  2. Self-hosted PostHog / Matomo.
  3. Google Analytics (ruled out at v1.6.1 for GDPR + third-party cookie reasons).
  4. Add login so users become identified entities.
- **Decision:** Option 1. Zero accounts. All events gated on `pmgym_analytics_consent === 'accepted'`. `api-eu.mixpanel.com`, `ip: false`, `opt_out_tracking + reset` on decline.
- **Rationale:** Minimum-necessary instrumentation to answer the experiment question (does AI feedback cause repeat practice?) without the identity surface of an account system. Follows the PM principle *"test the riskiest assumption with the least product scope expansion."*
- **Trade-offs:** Consent bias (users who decline are invisible to Mixpanel); cross-device fragmentation (same person on laptop + phone = two IDs). Documented explicitly in `docs/analytics.md §4`.
- **Outcome:** Consent flow unchanged across seven releases. Mixpanel confirmed receiving events (2026-11-30). Decision validated.

---

## DEC-011 · Worker success counter independent of consent (DEC-010 complement)

- **Context:** v2.7.0. The user asked: if Mixpanel only sees consenting users, how do we know total grading volume?
- **Options considered:**
  1. Trust Mixpanel alone, document the consent-bias caveat, accept ignorance of declined-consent users.
  2. Extend the GlobalBudget DO with `successes` + `successes_a2` counters, independent of consent.
  3. Add Logpush / another data store.
- **Decision:** Option 2.
- **Rationale:** Zero new infrastructure (same DO, same row, four extra fields). Counts validated grades, not requests, so it's a lower bound on real grading volume. `/ops/counts` with Bearer auth gives a privacy-safe read.
- **Trade-offs:** The counter counts grading events, not distinct users. Cannot be confused with retention. Documented in `docs/analytics.md §4.2`.
- **Outcome:** Live 2026-11-30. One production grade incremented `successes` from 0 → 2 and `successes_a2` 0 → 1 (another session's second-attempt grade also landed). Working as designed.

---

## DEC-012 · Fairness rating is a Yes/No under the overall summary, not a text box (v2.7.0)

- **Context:** 2026-11-24. Malay R3 called for an at-scale generosity-bias detector given DEC-008's observation that the AI was more generous than a human on all five 2-point disagreements.
- **Options considered:**
  1. Nothing (reactive — wait for user complaints).
  2. Yes/No "Was this feedback fair?" with `lever_dimension` captured.
  3. 1–5 star rating with free text.
  4. Full free-text feedback form.
- **Decision:** Option 2.
- **Rationale:** Lowest friction; binary is actionable (we tighten the dimension's 3-anchor if "no" clusters on a specific `lever_dimension`); free text is noise at the current scale; stars require interpretation.
- **Trade-offs:** No qualitative text means we won't learn *why* a rating was unfair, only *which dimension's lever* was suspected. Mitigation: at 5–10 LinkedIn users, we do 15-min interviews (Malay §7) that ask the "why" verbally.
- **Outcome:** Shipped v2.7.0. Dedup enforced per attempt. Pending first `rating = "no"` in production.

---

## DEC-013 · Rolling 14-day history inside the DO row, aligned to the retention window

- **Context:** 2026-11-30, in response to "how do we retain daily counts for weekly reporting without new infra?"
- **Options considered:**
  1. Logpush → external log store.
  2. Daily cron that snapshots `/ops/counts` into a new KV key.
  3. Extend the DO storage row with a bounded 14-day `history` array, pushed on rollover.
- **Decision:** Option 3.
- **Rationale:** 14 days matches the experiment's second-answer window exactly; same DO, same row, no new service, no new credential, no external vendor. A single `/ops/counts` call now returns the full weekly-reporting surface.
- **Trade-offs:** If we ever need longer than 14 days or need per-case / per-ref breakdowns, we'll need a real log store. Explicitly deferred until the metric demands it.
- **Outcome:** Live 2026-11-30. History already shows 2026-11-27 count=1, successes=0 (a reservation that never became a success — exactly the semantics we wanted visible).

---

## DEC-014 · `?ref=XYZ` first-touch attribution, not login (v2.7.0)

- **Context:** 2026-11-30. Need to distinguish the 10 private beta invitees from wider traffic once a LinkedIn post ships.
- **Options considered:**
  1. Login / account so invitees are known identities.
  2. `?ref=XYZ` URL param → `localStorage.pmgym_ref` → Mixpanel super property, first-touch wins.
  3. Fingerprinting / device ID matching.
- **Decision:** Option 2.
- **Rationale:** Zero PII, zero identity surface, Mixpanel filter `ref == "beta"` isolates the invitee cohort cleanly. Works later for `?ref=linkedin` without a code change.
- **Trade-offs:** Attribution lost if the user clicks the invite link on a different device, or clears localStorage, or never accepts consent (the marker is stored but never registered). Explicitly called *"attribution, not identity"* in docs.
- **Outcome:** Live 2026-11-30. Confirmed `ref: "beta"` attached as a Mixpanel super property on the live site. Working.

---

## DEC-015 · Privacy copy corrected and sourced to Anthropic (v2.7.0)

- **Context:** 2026-11-30. Pre-v2.7.0 copy claimed case drafts were never sent anywhere. That claim became false the moment the Worker went live (v2.0.0) and stayed false through six releases. GDPR exposure under German jurisdiction.
- **Options considered:**
  1. Minimal edit ("drafts stay local unless you request AI feedback").
  2. Full rewrite distinguishing local-only learning data from the specific submitted answer, with sourced Anthropic retention language and links to privacy.claude.com.
  3. Wait until a formal DPIA.
- **Decision:** Option 2.
- **Rationale:** The claim was wrong, not just vague; the remedy must be accurate, not just softer. Anthropic retention numbers were verified via web fetch today (30-day default deletion, no training on commercial API by default, up to 2 years for flagged content).
- **Trade-offs:** The privacy dialog grew in length. Accepted — accuracy > brevity when the jurisdiction is Berlin.
- **Outcome:** Live 2026-11-30. `privacy.claude.com` appears in rendered Pages HTML (verified by `curl`). The old false clause is gone.

---

## DEC-016 · Defer broader UI redesign; ship measurement before polish

- **Context:** Malay R3 §6 listed 11 small UX fixes. v2.7.0 took the 4 that protected the learning loop (primary button, Reveal-during-grading disable, loading text, kinder 429) and deferred the other 7.
- **Options considered:**
  1. Ship all 11 before any launch.
  2. Ship only measurement + privacy + 4 critical UX fixes; defer the rest until first LinkedIn users produce funnel data.
  3. Rebuild the result panel from scratch.
- **Decision:** Option 2.
- **Rationale:** The Dec 31 experiment deadline and 14-day retention window leave 17 days of effective recruiting. Polish beats polish-plus-polish-plus-polish when the measurement question hasn't been answered yet. Data from the first 5 LinkedIn users tells us which deferred items actually matter.
- **Trade-offs:** The score bands, "+2 since last attempt" delta, Progress-page AI-case scores, auto-growing textarea, and "AI Feedback" tag in Practice are all still open. They are annoyances, not blockers.
- **Outcome:** Current. Re-evaluate after Dec 7 (first mature cohort).

---

## DEC-017 · `/ops/counts` requires a Bearer token; endpoint fails closed (v2.7.0)

- **Context:** The DO success counters are not PII but they're operationally sensitive — total grading volume should not be publicly observable.
- **Options considered:**
  1. No endpoint; read counters via `wrangler tail` logs only.
  2. Public endpoint; counters aren't secrets.
  3. Bearer token check against `OPS_TOKEN` env var, ≥ 24 chars, constant-time compare, 401 if unset or short.
- **Decision:** Option 3.
- **Rationale:** `wrangler tail` doesn't scale for weekly reporting; a public endpoint invites scraping; the Bearer check is 25 lines of code. Fails closed when the secret is absent so a misconfiguration can never leak counters.
- **Trade-offs:** Token custody is now a concern (see DEC-018).
- **Outcome:** Live and verified: no-bearer → 401; wrong token → 401; correct token → 200 with history.

---

## DEC-018 · OPS_TOKEN rotation after accidental exposure (2026-11-30)

- **Context:** Immediately after v2.7.0 shipped, I printed the active `OPS_TOKEN` in the deployment report so the user could store it. The user flagged this as a leak and asked for a rotation with the new value kept out of chat, logs, and the repo.
- **Options considered:**
  1. Leave the exposed token; trust the Bearer+HTTPS pair.
  2. Rotate and re-share the new value through a second channel.
  3. Rotate and keep the new value out of every artifact; the user can re-rotate at any time with a value only they know.
- **Decision:** Option 3.
- **Rationale:** The exposed token lived in the session transcript; even if the transcript is private, "never print the secret again" is a policy we should adopt going forward. Rotation was a one-command wrangler operation plus edge propagation polling.
- **Trade-offs:** The current token value is known to the agent session only; the user must rotate it themselves if they want independent custody. Documented in `docs/analytics.md` §2.3.
- **Outcome:** Verified post-rotation: old exposed token → 401; new token → 200. No secret echoed to chat, logs, or docs in this rotation.

---

## DEC-019 · Delay LinkedIn hard launch until analytics is landing

- **Context:** 2026-11-30. The user wanted to go public on LinkedIn; four friends had replied favourably to the private beta; Mixpanel had been suspected of not receiving events.
- **Options considered:**
  1. Post to LinkedIn immediately on the signal from 4 friends.
  2. Debug Mixpanel first (confirm events land), then ship the deferred analytics, then launch to LinkedIn targeting Dec 3–8.
  3. Wait for independent human calibration before any public launch.
- **Decision:** Option 2.
- **Rationale:** 4 friendly replies validate *quality*, not the *funnel*. An invisible launch burns the one-time LinkedIn moment with no observable return. Option 3 was too strict given Cohort 21's single reply (DEC-008).
- **Trade-offs:** 3–5 days of delay on the public post. Acceptable in exchange for being able to measure the result.
- **Outcome:** Mixpanel confirmed landing on 2026-11-30 (user manual check). v2.7.0 shipped. Launch now scheduled for 2026-12-03 per the user.

---

## DEC-020 · First community contributor credited on the About page (2026-11-30)

- **Context:** 2026-11-30. The v2.7.1 About page included a dormant Contributors scaffold (`CONTRIBUTORS = []`) designed to render only when real entries landed with the contributor's permission. Ishita Anand contributed practice answers that were used in the AI-grader calibration work recorded in DEC-008, and confirmed she is happy to be publicly credited with name and LinkedIn link.
- **Options considered:**
  1. Credit her with name and LinkedIn link in the Contributors section.
  2. Credit her with initials only, no link.
  3. Credit her anonymously in the CHANGELOG instead of the About page.
- **Decision:** Option 1 — populate the existing `CONTRIBUTORS` array with `{ name: "Ishita Anand", initials: "IA", role: "AI Grader Calibration Contributor", contribution: "Contributed practice answers to help test and calibrate PM Gym's AI feedback system…", linkedin: "https://www.linkedin.com/in/ishitaanand2000/" }`.
- **Rationale:** Named credit with a clickable LinkedIn link is how a community project signals that contributions matter and makes the contributor findable. The initials avatar (`IA`) avoids inventing a profile photo. `target="_blank"` + `rel="noopener noreferrer"` + descriptive `aria-label` meet the usual security and accessibility bar for outbound personal links.
- **Trade-offs:** Hard-coding the contributor list in `js/app.js` doesn't scale beyond a handful of entries. Accepted for now — the current design fits the current volume. Future contributors will append to the same array; when the array grows past ~10 entries, we revisit (likely move to a small JSON file loaded by `data.js`).
- **Outcome:** Populated in the v2.7.2 commit on 2026-11-30. Scaffold → first live entry. The CONTRIBUTORS pipeline is now proven end-to-end, so subsequent additions are a one-line edit.

---

## DEC-021 · Mixpanel 2026-12-04 incident response — rotate project token as defense in depth

- **Context:** 2026-12-07. Mixpanel disclosed a security incident on 2026-12-04 and asked every customer to rotate API Secrets, OAuth tokens, and service account credentials; reconnect third-party apps; review audit logs; and have the team rotate passwords. PM Gym's only Mixpanel surface is the client-side project token in `js/app.js` (public by design, visible in every browser that loads the SPA). We have no server-side API Secret in use, no OAuth integrations, no service accounts, and no team to notify (single operator). An `wrangler secret list` on the production Worker confirmed no Mixpanel-related secrets live there either.
- **Options considered:**
  1. Do nothing on our code side; follow Mixpanel's advisory in their UI only (rotate the auto-provisioned API Secret, change the operator password, enable 2FA, review the audit log).
  2. Option 1 PLUS rotate the client-side project token as defense in depth, swapping the value in `js/app.js` and bumping the cache buster so live visitors refetch the new JS.
  3. Build a backend proxy so the project token is no longer in the client at all.
- **Decision:** Option 2.
- **Rationale:** The project token is write-only and public by design, so Mixpanel didn't ask to rotate it; the cost of rotating it is trivial (one string change + cache-buster bump + single commit); the value of removing any residual exposure during a confirmed incident while the LinkedIn launch traffic is hitting production outweighs the near-zero disruption. Option 3 was overkill for a project-token (write-only) exposure concern; it would also add a new attack surface we'd have to maintain.
- **Trade-offs:** During the Pages propagation + browser-cache refresh window, any visitor running the old cached JS still writes events using the old token. Mixpanel typically continues accepting the old token for a short grace period. Expected effect on the launch funnel: a handful of in-flight events during the propagation window. Accepted. Also: `declineAnalytics()` now has to clear two sets of Mixpanel localStorage keys (old + new); the old removals stay as a backward-compat no-op so returning visitors who accepted analytics under the old token still get cleaned up on decline.
- **Outcome:** New project token in production from commit landed on 2026-12-07. The old API Secret rotation + password rotation + 2FA + audit-log review remain a Mixpanel-UI action by the operator, tracked separately in-chat.

---

## DEC-022 · Netflix added as a 5th AI-graded case (v2.8.0)

- **Context:** 2026-12-11. The Netflix "cheaper subscription tier" case shipped in v2.4.0 as a non-graded model-answer-only case. After the LinkedIn launch (2026-12-03) we wanted to add an acquisition-topic case to the AI-graded set to see whether the mix of pilot cases affects where learners engage. Netflix's existing scenario + 5-dimension rubric in `js/data.js` were already structurally compatible.
- **Options considered:**
  1. Promote Netflix to a pilot case by translating its existing rubric into `js/grader-rubric.js` and adding it to `PILOT_CASE_IDS`.
  2. Write a new acquisition case from scratch rather than reuse Netflix.
  3. Hold at the 4 current pilot cases and let the LinkedIn traffic settle before adding anything.
- **Decision:** Option 1.
- **Rationale:** Netflix content is already written and rubric-ready; the incremental work is adapting 5 dimensions into the machine-readable 3-anchor format and running a synthetic calibration. Adding a monetisation / experiment-design case broadens the type of PM thinking the grader sees from pilot traffic without expanding the product footprint. Option 2 is 10× the content effort for marginal signal; Option 3 delays a signal we want this week.
- **Preliminary calibration — NOT proof of fairness (3 synthetic answers, 1 run each, $0.00415 total spend):**
  - Strong (launch with rigor): 15/15 — 3/3 on every dimension.
  - Medium (launch, shallow): 10/15 — 2/3 on every dimension (consistent monotone step).
  - Weak (growth-only, no unit economics): 6/15 — 2/3 on Business Framing (the AI credited the one segmentation sentence), 1/3 on all four other dimensions.
  - **Explicit limitations of this result:** (a) three synthetic answers written by me, not independent human submissions; (b) one grading run per answer, so inter-run variance for Netflix is unmeasured (unlike the original four pilots which had 3 runs); (c) only confirms monotone discrimination strong > medium > weak, NOT inter-rater agreement; (d) the Business Framing 2/3 for the weak answer is the same AI-generosity pattern DEC-003 and DEC-012 warned about, now observed on Netflix too; (e) no human calibration cohort exists for Netflix yet. This is a go/no-go signal that the rubric wiring is sane and the ladder behaves, NOT evidence that Netflix grading is fair at scale. The `grade_feedback_rated` + `lever_dimension` instrumentation is the at-scale detector; first 10 real `grade_received` events on Netflix are the real test.
- **Trade-offs:** The homepage grid now has 4 cards instead of 3; Netflix takes the first slot as the newest. Swiggy stays as the hero (DEC-002 scope). Mixpanel funnel needs to be re-saved with `case_id ∈ {fotmob, cricbuzz, spotify, swiggy, netflix}` so Netflix traffic is counted.
- **Outcome:** Live in v2.8.0 once pushed. Watch the first 10 Netflix `grade_received` events for: (a) does Netflix pull a different `?ref=linkedin` segment than the Swiggy hero, and (b) does the Business Framing dimension produce `rating = "no"` votes clustered on weak answers.

---

## DEC-024 · Final v2.8.0 homepage: Netflix replaces Swiggy as hero; 4 featured, 5 total AI-graded

- **Context:** 2026-12-11. v2.8.0 added Netflix as the 5th AI-graded case (DEC-022). The pre-deploy review surfaced an inconsistency between "4 featured cards" copy and a 5-card layout (hero Swiggy + 4 grid cards including Netflix). Final homepage decision needed to resolve what "featured" means and where Swiggy sits.
- **Options considered:**
  1. Keep Swiggy as hero + 4 grid cards (5 featured total) — original v2.8.0 layout.
  2. Promote Netflix to hero + 3 grid cards (Spotify, FotMob, Cricbuzz) → 4 featured total. Swiggy stays AI-graded but is accessed via Practice instead of the homepage spotlight.
  3. Keep Swiggy as hero + 3 grid cards (Netflix, Spotify, FotMob) — drops Cricbuzz from the homepage.
- **Decision:** Option 2.
- **Rationale:** Netflix is the newest case, the one we're actively testing against LinkedIn traffic (via `?ref=linkedin_netflix`), and the one we want the hero attention on. Swiggy has had the hero slot for two release cycles and its signal from the first LinkedIn launch is already in Mixpanel; letting a different acquisition case headline the next post is a cleaner A/B than reusing the same hero. Option 1 made the scope-note copy awkward ("5 selected cases" when we meant "4 featured, 5 total"); Option 3 removes an existing graded case from the homepage without good reason.
- **Trade-offs:**
  - Swiggy is no longer discoverable from the homepage — anyone wanting it has to click into Practice. The hero-flow-note explicitly says "The homepage features 4 of our 5 AI-graded cases. Every graded case (including Swiggy) is available via Practice." so the discovery path is named, not hidden.
  - Swiggy's prior `?ref=linkedin` cohort (from the Dec 3 launch) stops getting new impressions from the homepage; existing stored Swiggy answers, grades, and learner progress are untouched.
  - Four featured cards instead of five means one less first-screen entry point. Mitigated by the "Explore all case studies" button in the section header.
- **Outcome:** Live in v2.8.0 after the commit on 2026-12-11. The first ~2 weeks of Mixpanel data will tell us whether Netflix-as-hero draws a different pattern of `practice_started → grade_requested → grade_received` than Swiggy did.

---

## DEC-023 · Speak Your Answer — Web Speech API, no paid provider, on every case (v2.8.0)

- **Context:** 2026-12-11. A learner reported that typing long case answers (250-400 words for Swiggy, Netflix) takes more time than they expected and suggested dictating. We had no voice input today; the shortest path to responding to that feedback without inventing infrastructure was to use the browser's built-in `SpeechRecognition` API.
- **Learner feedback (verbatim, paraphrased for privacy):** *"Typing takes me too long on these long answers. Can I dictate into the box?"* — single learner, from the private beta cohort.
- **Problem hypothesis:** Typing friction on 250+ word answers is a meaningful drop-off cause in the funnel between `grade_requested` and `grade_received` and may deter learners from attempting the longer cases (Swiggy, Netflix) at all. We do not have event-level evidence for this yet — it's a hypothesis seeded by one qualitative data point, which is why DEC-023 explicitly tracks `input_method` so a signal shows up at scale.
- **Options considered:**
  1. Browser's built-in `SpeechRecognition` / `webkitSpeechRecognition` — free, no new vendor, works offline on iOS 16+ for the recogniser that exists.
  2. Cloud speech vendor (Deepgram, AssemblyAI, Whisper via OpenAI) — better accuracy, uniform cross-browser behaviour, but adds a paid dependency, a new Worker surface, and a privacy surface that includes audio payloads.
  3. Do nothing; collect more feedback before building.
- **Decision:** Option 1, enabled on **every** case study (not just the AI-graded ones), on **every** browser that supports the API. Hidden on unsupported browsers (Firefox desktop today), no fallback UI. No audio ever reaches a PM Gym server; the browser handles everything locally or via its own vendor service.
- **Rationale:** Option 2 would be the right move if the hypothesis proves out at scale, but shipping it first would be building infrastructure ahead of evidence. Option 1 is a 1-day change, uses zero additional credentials, and is measurable via the new `voice_input_*` events + the `input_method` tag on grade events. We can upgrade to Option 2 in a follow-up if `input_method = "voice"` or `"mixed"` shows meaningful adoption AND users report accuracy issues in the `grade_feedback_rated = "no"` sample.
- **Trade-offs:**
  - Browser support is uneven — works in Chrome / Edge / Safari (desktop + iOS), hidden in Firefox. The button simply doesn't show rather than offering a broken flow.
  - Recognition quality depends on the browser vendor's speech service, not on us — we can't improve it without taking on a paid dependency.
  - Privacy copy got a new line disclosing that the browser forwards audio to its own speech service; verified against the existing privacy-dialog wording.
  - `input_method` is per-topic, not per-attempt, so a learner who types attempt 1 and dictates attempt 2 will have both attempts tagged `mixed`. Acceptable for a first-cut funnel; we can add per-attempt granularity if the signal demands it.
  - No real mobile testing was done in this preview environment. Android Chrome and iOS Safari support is **unverified** on real hardware for this release.
- **Metrics:**
  - Adoption: ratio of `voice_input_started` to `grade_requested` per week.
  - Completion health: `voice_input_completed` / `voice_input_started` (dropped-mid-dictation rate).
  - Error pattern: `voice_input_failed` grouped by `error_code` (expect `not-allowed`, `no-speech`, `network`).
  - Signal on the hypothesis: `grade_received` success rate and `rating = "yes"` fraction, segmented by `input_method`.
- **Remaining uncertainties:**
  - Does voice input actually reduce friction, or just add a novelty button?
  - Does dictated text pass the AI rubric at similar rates to typed text, or does the AI penalise spoken-style structure?
  - Is iOS Safari's recogniser accurate enough for PM vocabulary (ARPU, cannibalisation, etc.)?
  - Explicitly **not claimed** in this release: faster completion time or higher conversion. We'll let the next 2 weeks of `input_method` data speak before making any such claim.
- **Outcome:** Live in v2.8.0 once pushed. Re-visit after 14 days of `voice_input_*` data.

---

## DEC-025 · Freeze active development; preserve PM Gym as a live portfolio product (2026-12-21)

- **Context:** The AI grading experiment asked whether people would improve and resubmit a graded case within 14 days. The decision rule was set before the outcome: ≥30% continue, 15–29% investigate one intervention, <15% freeze expansion. We shipped Retry with Fix, added Speak Your Answer after learner feedback, verified the retry/regrade flow on mobile, and ran Spotify/Netflix LinkedIn challenges. Two invited external voice-input testers did not respond, so their experience is unknown.
- **Options considered:**
  1. Continue building new features and AI-graded cases to increase engagement.
  2. Run another acquisition or writing-friction experiment despite limited confirmed repeat behavior.
  3. **Freeze active development**, retain the functioning website, and use the work as a portfolio and interview case.
- **Decision:** Option 3, effective **December 21, 2026**, after reviewing results with mentor Malay. Keep PM Gym live; stop feature development, expansion of AI grading, and routine acquisition campaigns. Allow operational fixes and occasional editorial content within **1–2 hours per week**. Focus remaining time on job applications and interview preparation.
- **Evidence (do not merge different cohorts into one funnel):**

  | Metric | Observation |
  |---|---:|
  | Netflix post impressions | 41,534 |
  | Netflix post link engagements | 259 |
  | Distinct tracked browser IDs, Dec 14–20 | 57 |
  | Browser IDs starting any practice, Dec 14–20 | 23 |
  | Browser IDs requesting an AI grade, Dec 14–20 | 4 |
  | Browser IDs receiving an AI grade, Dec 14–20 | 4 |
  | Original graded-browser cohort with second grade | **1 / 7 (14.3%)** |

- **Rationale:** The **14.3%** observed repeat-grading rate was below the pre-specified **15%** freeze boundary. While the LinkedIn content reached large audiences, engagement with the repeat-grade learning loop remained limited. Respecting the decision rule and conserving time for the PM job search is preferable to feature expansion without stronger learner evidence.
- **Trade-offs / limitations:** The original cohort had only seven graded browser IDs, which are not necessarily seven distinct individuals. Some recent grading activity may be internal QA. Post-level LinkedIn link engagements cannot be equated to consented Mixpanel browser IDs, and the Dec 14–20 practice counts are a separate observation window. Some individual 14-day windows may be incompletely observed in the available exports. This is a **product investment decision under uncertainty**, not evidence of zero demand or demonstrated failure of speech input.
- **Outcome / follow-up:** Product remains functional and publicly accessible. Existing AI grading is preserved subject to operating costs and reliability. Document the decision, include it in the PM portfolio/PRISM interview story, and make the India job search the priority. Reconsider expansion only if materially new, independent learner evidence justifies reopening the hypothesis.

---

## How this log is maintained

- Added to whenever a new product decision is approved. I own appending; the user does not need to prompt me.
- Each entry gets a stable `DEC-NNN` ID, in append order. Existing IDs are never renumbered.
- A decision that gets reversed or materially revised gets its **Outcome** updated with the date; a new entry is only created if the reversal is itself a fresh deliberation with alternatives to record.
- The Backfill rule above still applies to any pre-dating decision that comes up later.
