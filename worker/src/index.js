import { validateInput } from './validate.js';
import { buildGradingContext } from './context.js';
import { mockLLM } from './mock-llm.js';
import { anthropicLLM, GraderError } from './anthropic-llm.js';
import { validateAndEnrichResponse } from './schema.js';
import { checkRateLimit } from './rate-limit.js';
import { readJsonBody } from './body.js';

// Mock mode must be explicitly selected. Any other value (including missing) fails closed,
// so a misconfigured production Worker never silently returns mock grades to real learners.
function pickAdapter(env) {
  switch (env?.LLM_PROVIDER) {
    case 'anthropic': return anthropicLLM;
    case 'mock': return mockLLM;
    default: return null;
  }
}

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS_HEADERS, ...extraHeaders } });
}

export { GlobalBudget } from './global-budget.js';

// Fire-and-await write to the GlobalBudget DO after a successful grade. Separate from the
// reservation path: a successful reservation that produces no valid grade is not a success.
// Failure to write the counter must NEVER fail the user's grading response — the user got a
// valid grade, they should see it. Errors are logged by reason code only (no payloads).
async function recordSuccessfulGrade(env, attempt) {
  try {
    if (!env || !env.GLOBAL_BUDGET || typeof env.GLOBAL_BUDGET.idFromName !== 'function') {
      console.error('success_counter_unavailable', 'budget_binding');
      return;
    }
    const stub = env.GLOBAL_BUDGET.get(env.GLOBAL_BUDGET.idFromName('global'));
    const url = `https://global-budget/record-success?attempt=${encodeURIComponent(String(attempt ?? ''))}`;
    const resp = await stub.fetch(new Request(url, { method: 'POST' }));
    if (!resp.ok) console.error('success_counter_write_failed', String(resp.status));
  } catch (err) {
    console.error('success_counter_write_error', err instanceof Error ? err.name : 'unknown');
  }
}

// Minimal bearer-token guard for the operational counts endpoint. The token is read from
// env.OPS_TOKEN (Wrangler secret). If unset or too short, the endpoint fails closed (503):
// no counters are ever returned to an unauthenticated caller.
function opsAuthorised(request, env) {
  const token = env?.OPS_TOKEN;
  if (typeof token !== 'string' || token.length < 24) return false;
  const header = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return false;
  // Constant-time compare to avoid timing side channels on token length.
  const given = m[1];
  if (given.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Operational counters — authenticated read of the GlobalBudget DO state.
    // Never exposes answer text, feedback, evidence quotes, or IPs. The DO stores none of those.
    if (url.pathname === '/ops/counts') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
      if (!opsAuthorised(request, env)) return json({ error: 'Unauthorised' }, 401);
      if (!env?.GLOBAL_BUDGET || typeof env.GLOBAL_BUDGET.idFromName !== 'function') {
        return json({ error: 'Counters unavailable' }, 503);
      }
      try {
        const stub = env.GLOBAL_BUDGET.get(env.GLOBAL_BUDGET.idFromName('global'));
        const r = await stub.fetch(new Request('https://global-budget/counts', { method: 'POST' }));
        if (!r.ok) return json({ error: 'Counters unavailable' }, 503);
        const data = await r.json();
        return json(data, 200, { 'Cache-Control': 'no-store' });
      } catch {
        return json({ error: 'Counters unavailable' }, 503);
      }
    }

    if (url.pathname !== '/grade') {
      return json({ error: 'Not found' }, 404);
    }

    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405);
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return parsed.status === 413
        ? json({ error: 'Request body too large' }, 413)
        : json({ error: 'Invalid JSON body' }, 400);
    }

    const validation = validateInput(parsed.body);
    if (!validation.ok) {
      return json({ error: validation.error }, 400);
    }

    const { case_id, answer, attempt, assisted } = validation.data;

    const adapter = pickAdapter(env);
    if (!adapter) {
      console.error('adapter_misconfigured', { provider: env?.LLM_PROVIDER ?? null });
      return json({ error: 'Grading is temporarily unavailable. Please try again later.' }, 503);
    }

    // Runs after validation so rejected requests never consume the global budget,
    // and immediately before the LLM call so nothing billable can bypass it.
    const rl = await checkRateLimit(request, env);
    if (!rl.ok) {
      const extra = rl.retryAfter ? { 'Retry-After': String(rl.retryAfter) } : {};
      return json({ error: rl.error }, rl.status, extra);
    }

    const context = buildGradingContext(case_id, answer);

    let rawFeedback;
    try {
      rawFeedback = await adapter(context, env);
    } catch (err) {
      if (err instanceof GraderError) return json({ error: err.userMessage }, err.status);
      console.error('adapter_unexpected_error', err?.name ?? 'unknown');
      return json({ error: 'Grading service error' }, 502);
    }

    const result = validateAndEnrichResponse(rawFeedback, case_id, answer, attempt, assisted);
    if (!result.ok) {
      return json({ error: 'Grading service error' }, 502);
    }

    // Record the success for the consent-independent Worker aggregate. Independent of the
    // reservation count: a successful grade that reaches the user's browser cannot be proved
    // Worker-side (delivery failures, blocked analytics, client crashes); this counts the
    // Worker-confirmed delivery of a validated response, nothing stronger.
    await recordSuccessfulGrade(env, attempt);

    return json(result.data);
  },
};
