// Durable Object holding global per-UTC-day grading counters.
// A single instance serialises every write, so the reservation cap cannot be exceeded under
// concurrency, and the success counters increment atomically (block-and-check-and-write).
//
// Three counters are tracked per UTC day:
//   count            -> reservation count (budget guard; existing behavior, path "/reserve")
//   successes        -> successful grades confirmed on the Worker (path "/record-success")
//   successes_a2     -> successes where attempt >= 2 (subset of successes)
//
// Reservations and successes are DISTINCT:
//   - A reservation is taken before the adapter is called and after the rate-limit check.
//   - A success is recorded after the adapter returns and the response passes schema validation.
//   - A reservation may not become a success (adapter error, schema failure, or the response
//     fails to reach the user's browser). The reservation cap is never adjusted to reconcile.
//
// Stores { day, count, successes, successes_a2 } under a single storage key. No answers,
// no IPs, no feedback text, no evidence quotes.

export const DEFAULT_GLOBAL_DAILY_CAP = 20;

export function parseGlobalDailyCap(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_GLOBAL_DAILY_CAP;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return null;
  const cap = Number(text);
  return Number.isSafeInteger(cap) && cap > 0 ? cap : null;
}

function safeNonNegInt(v) {
  return Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

// Rolling history of the last HISTORY_DAYS finalized UTC days. Kept in the same storage row
// as the live counter so no new infrastructure is introduced. 14 days is deliberately aligned
// with the 14-day second-answer retention window used by the experiment.
const HISTORY_DAYS = 14;

export class GlobalBudget {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.now = () => Date.now();
    this.day = null;
    this.count = 0;
    this.successes = 0;
    this.successes_a2 = 0;
    this.history = []; // [{day, count, successes, successes_a2}]
    this.ready = state.blockConcurrencyWhile(async () => {
      const stored = await state.storage.get('counter');
      if (stored && typeof stored.day === 'string') {
        this.day = stored.day;
        this.count        = safeNonNegInt(stored.count);
        this.successes    = safeNonNegInt(stored.successes);
        this.successes_a2 = safeNonNegInt(stored.successes_a2);
        if (Array.isArray(stored.history)) {
          this.history = stored.history
            .filter(h => h && typeof h.day === 'string')
            .map(h => ({
              day: h.day,
              count: safeNonNegInt(h.count),
              successes: safeNonNegInt(h.successes),
              successes_a2: safeNonNegInt(h.successes_a2),
            }))
            .slice(-HISTORY_DAYS);
        }
      }
    });
  }

  rolloverIfNeeded(today) {
    if (this.day !== today) {
      // Snapshot the finalized counts of the day we're leaving into history, so weekly
      // reporting can read them later. Only push a snapshot if we actually had a day.
      if (this.day !== null && (this.count > 0 || this.successes > 0)) {
        this.history.push({
          day: this.day,
          count: this.count,
          successes: this.successes,
          successes_a2: this.successes_a2,
        });
        if (this.history.length > HISTORY_DAYS) {
          this.history.splice(0, this.history.length - HISTORY_DAYS);
        }
      }
      this.day = today;
      this.count = 0;
      this.successes = 0;
      this.successes_a2 = 0;
    }
  }

  async persist() {
    await this.state.storage.put('counter', {
      day: this.day,
      count: this.count,
      successes: this.successes,
      successes_a2: this.successes_a2,
      history: this.history,
    });
  }

  async fetch(request) {
    if (request.method !== 'POST') {
      return Response.json({ error: 'method_not_allowed' }, { status: 405 });
    }
    await this.ready;

    const url = new URL(request.url);
    const today = new Date(this.now()).toISOString().slice(0, 10);
    this.rolloverIfNeeded(today);

    // /reserve — existing budget-guard behavior. Must stay first-class (never weakened).
    if (url.pathname === '/reserve') {
      const cap = parseGlobalDailyCap(this.env.GLOBAL_DAILY_CAP);
      if (cap === null) {
        return Response.json({ error: 'invalid_cap' }, { status: 500 });
      }
      // Check and increment synchronously, no await in between.
      if (this.count >= cap) {
        return Response.json({ allowed: false });
      }
      this.count += 1;
      await this.persist();
      return Response.json({ allowed: true });
    }

    // /record-success — v2.7.0 analytics counter. Increments the success total, and the
    // attempt-2+ subset when the attempt query param is an integer >= 2. Rolls over at UTC
    // midnight along with the reservation counter. Never affects the cap.
    if (url.pathname === '/record-success') {
      const attemptRaw = url.searchParams.get('attempt');
      const attempt = /^\d+$/.test(attemptRaw ?? '') ? Number(attemptRaw) : null;
      this.successes += 1;
      if (attempt !== null && Number.isSafeInteger(attempt) && attempt >= 2) {
        this.successes_a2 += 1;
      }
      await this.persist();
      return Response.json({
        ok: true,
        day: this.day,
        successes: this.successes,
        successes_a2: this.successes_a2,
      });
    }

    // /counts — read-only snapshot. The main Worker gates public access behind a Bearer
    // token; this DO method itself trusts the caller because only the Worker can address it.
    // Includes up to HISTORY_DAYS finalized prior UTC days so a weekly report can be
    // produced from a single call without any additional storage layer.
    if (url.pathname === '/counts') {
      return Response.json({
        day: this.day,
        count: this.count,
        successes: this.successes,
        successes_a2: this.successes_a2,
        history: this.history,
      });
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  }
}
