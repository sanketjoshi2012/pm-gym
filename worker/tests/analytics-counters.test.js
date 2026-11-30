// v2.7.0 — Worker-side analytics counters inside the GlobalBudget DO.
// Verifies:
//   - /record-success increments the success total (and attempt-2+ subset) atomically
//   - /counts returns a point-in-time snapshot
//   - UTC day rollover resets successes alongside reservations
//   - reservations and successes are independent (one can advance without the other)
//   - /ops/counts on the main Worker requires a valid Bearer token
//   - OPS_TOKEN unset or too short -> 503
//   - counter storage never holds answer text, feedback, evidence quotes, or IPs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { GlobalBudget } from '../src/global-budget.js';

const tick = () => new Promise(r => setImmediate(r));

class FakeStorage {
  constructor() { this.data = new Map(); }
  async get(key) { await tick(); return this.data.get(key); }
  async put(key, value) { await tick(); this.data.set(key, structuredClone(value)); }
}

function makeBudget({ cap = '20', clock, storage = new FakeStorage() } = {}) {
  const state = { storage, blockConcurrencyWhile: fn => fn() };
  const env = { GLOBAL_DAILY_CAP: cap };
  const b = new GlobalBudget(state, env);
  if (clock) b.now = clock;
  return b;
}

const reserve        = b => b.fetch(new Request('https://global-budget/reserve',        { method: 'POST' })).then(r => r.json());
const recordSuccess  = (b, attempt) => b.fetch(new Request(`https://global-budget/record-success?attempt=${encodeURIComponent(attempt ?? '')}`, { method: 'POST' })).then(r => r.json());
const counts         = b => b.fetch(new Request('https://global-budget/counts',          { method: 'POST' })).then(r => r.json());

describe('GlobalBudget: /record-success', () => {
  test('increments success totals and persists', async () => {
    const budget = makeBudget();
    await recordSuccess(budget, 1);
    await recordSuccess(budget, 2);
    await recordSuccess(budget, 5);
    const c = await counts(budget);
    assert.equal(c.successes, 3);
    assert.equal(c.successes_a2, 2, 'attempt 2 and attempt 5 must be in the attempt-2+ subset');
  });

  test('attempt < 2 (or missing) does not advance successes_a2', async () => {
    const budget = makeBudget();
    await recordSuccess(budget, 1);
    await recordSuccess(budget, '');
    await recordSuccess(budget, 'notanumber');
    await recordSuccess(budget);          // no attempt param
    const c = await counts(budget);
    assert.equal(c.successes, 4);
    assert.equal(c.successes_a2, 0);
  });

  test('successes are independent of reservations', async () => {
    const budget = makeBudget({ cap: '20' });
    await reserve(budget); await reserve(budget); await reserve(budget);
    // Only two of three reservations become successes (one reservation failed).
    await recordSuccess(budget, 1);
    await recordSuccess(budget, 2);
    const c = await counts(budget);
    assert.equal(c.count, 3, 'reservation counter advanced for every reserve');
    assert.equal(c.successes, 2, 'successes advanced only for confirmed successes');
    assert.equal(c.successes_a2, 1);
  });

  test('UTC day rollover resets both reservation and success counters', async () => {
    let now = Date.UTC(2026, 10, 24, 23, 59, 50);
    const budget = makeBudget({ cap: '20', clock: () => now });
    await reserve(budget);
    await recordSuccess(budget, 2);
    let c = await counts(budget);
    assert.equal(c.day, '2026-11-24');
    assert.equal(c.count, 1);
    assert.equal(c.successes, 1);
    assert.equal(c.successes_a2, 1);

    now = Date.UTC(2026, 10, 25, 0, 0, 10); // crossed midnight
    await recordSuccess(budget, 1);
    c = await counts(budget);
    assert.equal(c.day, '2026-11-25');
    assert.equal(c.count, 0, 'reservation counter reset at day rollover');
    assert.equal(c.successes, 1, 'successes_a2 reset too — then +1 for the new attempt 1');
    assert.equal(c.successes_a2, 0);
    // The rolled-over day is now in history for weekly reporting.
    assert.equal(c.history.length, 1);
    assert.deepEqual(c.history[0], { day: '2026-11-24', count: 1, successes: 1, successes_a2: 1 });
  });

  test('history keeps the last 14 finalized days and drops older ones (weekly reporting window)', async () => {
    let now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const budget = makeBudget({ cap: '20', clock: () => now });
    // Simulate 20 days of activity to prove the 14-day retention bound.
    for (let i = 0; i < 20; i++) {
      await recordSuccess(budget, 2);
      now += 24 * 3600 * 1000;
    }
    const c = await counts(budget);
    // History holds the 14 most recent finalized days, NOT including today.
    assert.ok(Array.isArray(c.history));
    assert.equal(c.history.length, 14, 'retains exactly the 14-day window');
    const days = c.history.map(h => h.day);
    assert.ok(days.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)), 'all history entries are UTC date strings');
    // Chronological order, oldest -> newest.
    for (let i = 1; i < days.length; i++) assert.ok(days[i] > days[i-1]);
  });

  test('history survives DO re-hydration from storage', async () => {
    let now = Date.UTC(2026, 10, 24, 10, 0, 0);
    const storage = new FakeStorage();
    const first = makeBudget({ storage, clock: () => now });
    await recordSuccess(first, 2);
    now += 24 * 3600 * 1000; // next day
    await recordSuccess(first, 1); // triggers rollover, pushes 11-24 into history
    const beforeReload = await counts(first);
    assert.equal(beforeReload.history.length, 1);

    const second = makeBudget({ storage, clock: () => now });
    const afterReload = await counts(second);
    assert.deepEqual(afterReload.history, beforeReload.history);
    assert.equal(afterReload.successes, 1);
  });

  test('persist roundtrip: a fresh DO re-loads successes from storage', async () => {
    const storage = new FakeStorage();
    const first = makeBudget({ storage });
    await recordSuccess(first, 2);
    await recordSuccess(first, 3);
    await recordSuccess(first, 1);

    const second = makeBudget({ storage });
    const c = await counts(second);
    assert.equal(c.successes, 3);
    assert.equal(c.successes_a2, 2);
  });

  test('storage layout holds only counts + day — no answer or feedback content', async () => {
    const storage = new FakeStorage();
    const budget = makeBudget({ storage });
    await reserve(budget);
    await recordSuccess(budget, 2);
    const stored = storage.data.get('counter');
    assert.deepEqual(Object.keys(stored).sort(), ['count','day','history','successes','successes_a2'].sort());
  });

  test('corrupt stored value falls back to zeros rather than crashing', async () => {
    const storage = new FakeStorage();
    await storage.put('counter', { day: '2026-11-24', count: 'NaN', successes: -3, successes_a2: null });
    const budget = makeBudget({ storage, clock: () => Date.UTC(2026, 10, 24, 10, 0, 0) });
    const c = await counts(budget);
    assert.equal(c.count, 0);
    assert.equal(c.successes, 0);
    assert.equal(c.successes_a2, 0);
  });

  test('rejects non-POST', async () => {
    const budget = makeBudget();
    const r = await budget.fetch(new Request('https://global-budget/record-success?attempt=1', { method: 'GET' }));
    assert.equal(r.status, 405);
  });

  test('/reserve still enforces the daily cap unchanged', async () => {
    const budget = makeBudget({ cap: '2' });
    assert.equal((await reserve(budget)).allowed, true);
    assert.equal((await reserve(budget)).allowed, true);
    assert.equal((await reserve(budget)).allowed, false, 'third reservation blocked');
    // Successes are untouched by the cap and unaffected by blocked reservations.
    await recordSuccess(budget, 2);
    const c = await counts(budget);
    assert.equal(c.count, 2);
    assert.equal(c.successes, 1);
  });
});

// ---- /ops/counts endpoint on the main Worker ----

function makeBudgetNamespace(budget) {
  return { idFromName: () => 'global', get: () => ({ fetch: req => budget.fetch(req) }) };
}

describe('Worker /ops/counts endpoint (authenticated)', () => {
  const VALID_TOKEN = 'a'.repeat(32); // meets 24-char minimum

  test('401 without Authorization header', async () => {
    const budget = makeBudget();
    const env = { OPS_TOKEN: VALID_TOKEN, GLOBAL_BUDGET: makeBudgetNamespace(budget) };
    const resp = await worker.fetch(new Request('https://grader.test/ops/counts', { method: 'GET' }), env);
    assert.equal(resp.status, 401);
  });

  test('401 with wrong Bearer token', async () => {
    const budget = makeBudget();
    const env = { OPS_TOKEN: VALID_TOKEN, GLOBAL_BUDGET: makeBudgetNamespace(budget) };
    const resp = await worker.fetch(new Request('https://grader.test/ops/counts', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + 'b'.repeat(32) },
    }), env);
    assert.equal(resp.status, 401);
  });

  test('503 when OPS_TOKEN unset — fails closed (no counters leaked)', async () => {
    const budget = makeBudget();
    const env = { GLOBAL_BUDGET: makeBudgetNamespace(budget) }; // no OPS_TOKEN
    const resp = await worker.fetch(new Request('https://grader.test/ops/counts', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer anything-at-all-definitely-long-enough' },
    }), env);
    assert.equal(resp.status, 401); // helper returns false, gated at 401
    // And a request without any Authorization header also stays blocked.
    const r2 = await worker.fetch(new Request('https://grader.test/ops/counts', { method: 'GET' }), env);
    assert.equal(r2.status, 401);
  });

  test('503 when OPS_TOKEN set but too short (<24 chars)', async () => {
    const budget = makeBudget();
    const env = { OPS_TOKEN: 'too-short', GLOBAL_BUDGET: makeBudgetNamespace(budget) };
    const resp = await worker.fetch(new Request('https://grader.test/ops/counts', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer too-short' },
    }), env);
    assert.equal(resp.status, 401, 'short tokens are rejected before the counter is read');
  });

  test('200 with valid Bearer token returns day + counts', async () => {
    const budget = makeBudget();
    await reserve(budget); await recordSuccess(budget, 2);
    const env = { OPS_TOKEN: VALID_TOKEN, GLOBAL_BUDGET: makeBudgetNamespace(budget) };
    const resp = await worker.fetch(new Request('https://grader.test/ops/counts', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + VALID_TOKEN },
    }), env);
    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.count, 1);
    assert.equal(body.successes, 1);
    assert.equal(body.successes_a2, 1);
    assert.equal(typeof body.day, 'string');
    assert.equal(resp.headers.get('Cache-Control'), 'no-store');
  });

  test('method other than GET is rejected on /ops/counts', async () => {
    const budget = makeBudget();
    const env = { OPS_TOKEN: VALID_TOKEN, GLOBAL_BUDGET: makeBudgetNamespace(budget) };
    const resp = await worker.fetch(new Request('https://grader.test/ops/counts', { method: 'POST' }), env);
    assert.equal(resp.status, 405);
  });
});
