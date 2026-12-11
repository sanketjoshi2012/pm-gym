/**
 * v2.7.0 Mixpanel instrumentation tests.
 *
 * Verifies the SIX wired events (grade_feedback_rated is intentionally deferred because no UI
 * exists), each firing in exactly the right place, with the right properties, and never
 * leaking answer text, feedback text, evidence quotes, or model-answer content to mp().
 *
 * Follows the existing project-test idiom (string-based static analysis of js/app.js) because
 * the harness does not boot a JS runtime for app.js.
 */

const fs = require('fs');
const path = require('path');

const APP = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  PASS:', name); passed++; }
  catch (err) { console.log('  FAIL:', name, '—', err.message); failed++; }
}
function eq(a, b, msg)   { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || 'expected equal'}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); }
function truthy(v, msg)  { if (!v) throw new Error(msg || 'expected truthy'); }
function falsy(v, msg)   { if (v) throw new Error(msg || 'expected falsy'); }

// Returns the body (opening brace to the next top-level function) for a function by name.
function funcBody(name) {
  const start = APP.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found`);
  const open = APP.indexOf('{', start);
  // Match braces to the closing one.
  let depth = 0, i = open;
  for (; i < APP.length; i++) {
    const c = APP[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { i++; break; } }
  }
  return APP.slice(start, i);
}

const EVENT_NAMES = [
  'case_answer_saved', 'model_answer_revealed',
  'grade_requested', 'grade_received', 'grade_failed',
  'retry_with_fix_clicked', 'grade_feedback_rated',
  // v2.8.0 — Speak Your Answer
  'voice_input_started', 'voice_input_completed', 'voice_input_failed',
];

// ─── 1. Consent + privacy preserved ─────────────────────────────────────────

console.log('\n--- Consent + privacy (preserved) ---');
test('mp() still consent-gated with the exact pmgym_analytics_consent check', () => {
  truthy(/function mp\(event, props\)\s*\{[\s\S]*?localStorage\.getItem\('pmgym_analytics_consent'\)\s*===\s*'accepted'[\s\S]*?typeof mixpanel !== 'undefined'[\s\S]*?mixpanel\.track\(event, props\)/.test(APP),
    'mp() must gate every track() behind accepted consent AND a defined mixpanel global');
});
test('EU Mixpanel endpoint + ip:false preserved', () => {
  truthy(/api_host:\s*'https:\/\/api-eu\.mixpanel\.com'/.test(APP), 'api_host must be the EU endpoint');
  truthy(/ip:\s*false/.test(APP), 'ip:false must remain');
});
test('Consent withdrawal path unchanged (opt_out + reset + stored-cookie removal)', () => {
  truthy(/mixpanel\.opt_out_tracking\(\)/.test(APP));
  truthy(/mixpanel\.reset\(\)/.test(APP));
  truthy(/localStorage\.removeItem\('mp_/.test(APP));
});

// ─── 2. New helpers and separation of concerns ──────────────────────────────

console.log('\n--- New helpers (word bucket + silent persistence) ---');
test('wordCountBucket helper exists and returns the agreed buckets', () => {
  const body = funcBody('wordCountBucket');
  truthy(/0-119/.test(body),   'bucket "0-119" must be defined');
  truthy(/120-299/.test(body), 'bucket "120-299" must be defined');
  truthy(/300-599/.test(body), 'bucket "300-599" must be defined');
  truthy(/600\+/.test(body),   'bucket "600+" must be defined');
});
test('persistCaseAnswer helper exists and does NOT call mp() or showToast', () => {
  const body = funcBody('persistCaseAnswer');
  falsy(/mp\(/.test(body), 'internal persist must never emit analytics events');
  falsy(/showToast\(/.test(body), 'internal persist must not surface the Save Draft toast');
});

// ─── 3. case_answer_saved — fires only on explicit Save Draft ───────────────

console.log('\n--- case_answer_saved (explicit Save Draft only) ---');
test('fires inside saveCaseAnswer with required properties', () => {
  const body = funcBody('saveCaseAnswer');
  truthy(/mp\('case_answer_saved',\s*\{[\s\S]*?case_id:\s*topicId[\s\S]*?word_count_bucket:\s*wordCountBucket\([\s\S]*?is_pilot_case:\s*isPilotCase\(topicId\)/.test(body),
    'event must carry case_id, word_count_bucket, and is_pilot_case');
});
test('does NOT fire on empty/whitespace draft', () => {
  const body = funcBody('saveCaseAnswer');
  // The mp() call must be guarded by a non-empty-value check.
  truthy(/value\s*&&\s*value\.trim\(\)\.length\s*>\s*0[\s\S]*?mp\('case_answer_saved'/.test(body),
    'event must be gated behind a non-empty trimmed value check');
});
test('toggleModelAnswer uses silent persist (does NOT call saveCaseAnswer)', () => {
  const body = funcBody('toggleModelAnswer');
  truthy(/persistCaseAnswer\(topicId\)/.test(body), 'reveal flow must use persistCaseAnswer');
  falsy(/saveCaseAnswer\(topicId\)/.test(body), 'reveal must NOT call saveCaseAnswer (would double-fire)');
});
test('requestGrade uses direct state write (does NOT call saveCaseAnswer)', () => {
  const body = funcBody('requestGrade');
  falsy(/saveCaseAnswer\(/.test(body),
    'grading flow must persist draft via direct state write, not saveCaseAnswer');
});
test('exactly one mp("case_answer_saved") call site across app.js', () => {
  const n = (APP.match(/mp\('case_answer_saved'/g) || []).length;
  eq(n, 1);
});

// ─── 4. model_answer_revealed — fires only on open transition ───────────────

console.log('\n--- model_answer_revealed (open transition only) ---');
test('fires inside toggleModelAnswer when isHidden was true (opening)', () => {
  const body = funcBody('toggleModelAnswer');
  // mp() must be inside a block gated by isHidden.
  truthy(/if\s*\(isHidden\)\s*\{[\s\S]*?mp\('model_answer_revealed'[\s\S]*?\}/.test(body),
    'event must be gated on isHidden (open transition) — not on hide');
});
test('event carries case_id, had_answer, was_graded_first', () => {
  const body = funcBody('toggleModelAnswer');
  truthy(/mp\('model_answer_revealed',\s*\{[\s\S]*?case_id:\s*topicId[\s\S]*?had_answer:\s*[\s\S]*?was_graded_first:\s*[\s\S]*?\}\)/.test(body),
    'all three properties must be present');
});
test('was_graded_first is derived from grading.lastResult (boolean)', () => {
  const body = funcBody('toggleModelAnswer');
  truthy(/was_graded_first:\s*!!grading\.lastResult/.test(body));
});
test('exactly one mp("model_answer_revealed") call site', () => {
  eq((APP.match(/mp\('model_answer_revealed'/g) || []).length, 1);
});

// ─── 5. grade_requested — after validation, before fetch ────────────────────

console.log('\n--- grade_requested ---');
test('fires only inside requestGrade AFTER btnState check and BEFORE fetch', () => {
  const body = funcBody('requestGrade');
  const btnCheckIdx = body.indexOf('btnState.disabled');
  const mpIdx = body.indexOf("mp('grade_requested'");
  const fetchIdx = body.indexOf('fetch(GRADER_URL');
  truthy(btnCheckIdx >= 0 && mpIdx >= 0 && fetchIdx >= 0, 'all three markers must exist');
  truthy(btnCheckIdx < mpIdx, 'event must come AFTER word-count / character validation');
  truthy(mpIdx < fetchIdx, 'event must come BEFORE the network fetch');
});
test('event carries case_id, attempt, assisted, word_count_bucket', () => {
  const body = funcBody('requestGrade');
  truthy(/mp\('grade_requested',\s*\{[\s\S]*?case_id:\s*topicId[\s\S]*?attempt:\s*nextAttempt[\s\S]*?assisted[\s\S]*?word_count_bucket:\s*wordCountBucket\(answer\)/.test(body),
    'all four properties must be present with correct sources');
});
test('exactly one mp("grade_requested") call site', () => {
  eq((APP.match(/mp\('grade_requested'/g) || []).length, 1);
});
test('isPilotCase (GRADER_ENABLED gate) runs BEFORE any grade_requested could fire', () => {
  const body = funcBody('requestGrade');
  const guardIdx = body.indexOf('if (!isPilotCase(topicId)) return');
  const mpIdx = body.indexOf("mp('grade_requested'");
  truthy(guardIdx >= 0 && mpIdx >= 0 && guardIdx < mpIdx,
    'isPilotCase guard must precede the event');
});

// ─── 6. grade_received — only on validated success, exactly once ────────────

console.log('\n--- grade_received ---');
test('fires AFTER state persistence and BEFORE renderGradeResult', () => {
  const body = funcBody('requestGrade');
  const stateIdx = body.indexOf('state.caseGrading[topicId] = {');
  const mpIdx = body.indexOf("mp('grade_received'");
  const renderIdx = body.indexOf('renderGradeResult(topicId)');
  truthy(stateIdx >= 0 && mpIdx >= 0 && renderIdx >= 0);
  truthy(stateIdx < mpIdx, 'persist before emitting to avoid stale replay on reload');
  truthy(mpIdx < renderIdx, 'event precedes DOM render — rendering never re-emits');
});
test('event carries case_id, attempt, total_score, max_total_score, latency_ms', () => {
  const body = funcBody('requestGrade');
  truthy(/mp\('grade_received',\s*\{[\s\S]*?case_id:\s*topicId[\s\S]*?attempt:\s*nextAttempt[\s\S]*?total_score:[\s\S]*?max_total_score:[\s\S]*?latency_ms,/.test(body),
    'all five properties must be present');
});
test('latency uses performance.now (monotonic), not wall-clock', () => {
  const body = funcBody('requestGrade');
  truthy(/performance\.now\(\)/.test(body), 'performance.now() must be used');
});
test('renderGradeResult, reopenGradeResult, closeGradeResult do NOT emit grade_received', () => {
  for (const fn of ['renderGradeResult', 'reopenGradeResult', 'closeGradeResult', 'updateGraderUI']) {
    const b = funcBody(fn);
    falsy(/mp\('grade_received'/.test(b), `${fn} must not emit grade_received (would duplicate on reopen/reload)`);
  }
});
test('exactly one mp("grade_received") call site', () => {
  eq((APP.match(/mp\('grade_received'/g) || []).length, 1);
});

// ─── 7. grade_failed — precise status classification ───────────────────────

console.log('\n--- grade_failed ---');
test('event fires in the error-returning branch with status classification', () => {
  const body = funcBody('requestGrade');
  truthy(/if\s*\(errorMsg\)\s*\{[\s\S]*?mp\('grade_failed',\s*\{\s*case_id:\s*topicId,\s*status:\s*failureStatus\s*\}\)/.test(body),
    'event must fire inside the errorMsg branch using the captured failureStatus');
});
test('failureStatus distinguishes HTTP status, invalid_response, and network_error', () => {
  const body = funcBody('requestGrade');
  truthy(/failureStatus\s*=\s*response\.ok\s*\?\s*'invalid_response'\s*:\s*response\.status/.test(body),
    'invalid_response vs HTTP status split must live in the response branch');
  truthy(/failureStatus\s*=\s*'network_error'/.test(body),
    'network_error must be used in the fetch-exception branch');
  // "Do not classify all network errors as timeouts" — timeout only if explicit.
  falsy(/failureStatus\s*=\s*'timeout'/.test(body),
    'no implicit timeout classification — timeout must come from an explicit AbortController');
});
test('exactly one mp("grade_failed") call site', () => {
  eq((APP.match(/mp\('grade_failed'/g) || []).length, 1);
});
test('a successful fetch cannot reach grade_failed', () => {
  // Structural: the mp('grade_received') call and mp('grade_failed') call must be in
  // separate branches of the same requestGrade function — the body contains a `return`
  // between the failed branch and the success path.
  const body = funcBody('requestGrade');
  const failedIdx = body.indexOf("mp('grade_failed'");
  const receivedIdx = body.indexOf("mp('grade_received'");
  truthy(failedIdx < receivedIdx, 'error branch precedes success branch in source order');
  const between = body.slice(failedIdx, receivedIdx);
  truthy(/showGraderError\(errorMsg\);\s*return;/.test(between),
    'error branch must return before reaching the success emission');
});

// ─── 8. retry_with_fix_clicked — explicit click only ───────────────────────

console.log('\n--- retry_with_fix_clicked (explicit click only) ---');
test('fires inside improveMyAnswer with case_id + attempt', () => {
  const body = funcBody('improveMyAnswer');
  truthy(/mp\('retry_with_fix_clicked',\s*\{[\s\S]*?case_id:\s*topicId[\s\S]*?attempt:/.test(body),
    'event must carry case_id and the attempt of the grade being acted on');
});
test('does NOT fire inside closeGradeResult, reopenGradeResult, or updateGraderUI', () => {
  for (const fn of ['closeGradeResult', 'reopenGradeResult', 'updateGraderUI']) {
    falsy(/mp\('retry_with_fix_clicked'/.test(funcBody(fn)),
      `${fn} must not emit retry_with_fix_clicked`);
  }
});
test('does NOT trigger a fetch or grade request', () => {
  const body = funcBody('improveMyAnswer');
  falsy(/fetch\(/.test(body));
  falsy(/requestGrade\(/.test(body));
});
test('exactly one mp("retry_with_fix_clicked") call site', () => {
  eq((APP.match(/mp\('retry_with_fix_clicked'/g) || []).length, 1);
});

// ─── 9. Privacy: no payload leakage ─────────────────────────────────────────

console.log('\n--- Privacy: no answer / feedback / evidence text in events ---');
test('no mp() property value directly contains answer or feedback text', () => {
  // Scan every mp(...) call site and inspect each property VALUE expression. Values that
  // reference raw answer text or model-generated fields are forbidden. Function calls like
  // `wordCountBucket(answer)` are fine because they return a non-sensitive bucket string.
  const calls = [...APP.matchAll(/mp\('([^']+)',\s*\{([\s\S]*?)\}\s*\)/g)];
  truthy(calls.length >= 6, `expected at least 6 mp() call sites, found ${calls.length}`);
  for (const [, name, propsLit] of calls) {
    const pairs = [...propsLit.matchAll(/(\w+)\s*:\s*([^,\n}]+)/g)];
    for (const [, key, rawValue] of pairs) {
      const value = rawValue.trim();
      // A value expression that IS literally `answer` (naked variable) would leak the text.
      // A value that is a call like `wordCountBucket(answer)` is safe because the callee
      // returns a controlled summary string.
      falsy(/^answer$/.test(value), `${name}.${key} must not send raw answer text: ${value}`);
      // Feedback / rubric fields are never permitted in any form.
      falsy(/\b(evidence_quote|improvement|reasoning|overall_comment|modelAnswer)\b/.test(value),
        `${name}.${key} must not reference feedback content: ${value}`);
    }
  }
});
test('only non-content metadata is ever sent to mp()', () => {
  // Allow-list for property keys across every mp() emission anywhere in app.js.
  const allowed = new Set([
    // v2.7.0 grader + revision events
    'case_id','attempt','assisted','total_score','max_total_score','latency_ms',
    'word_count_bucket','is_pilot_case','had_answer','was_graded_first','status','rating',
    'lever_dimension',
    // v2.8.0 voice input + input-method tagging on grade events
    'input_method','duration_ms','transcript_length_bucket','error_code',
    // Pre-existing session + practice events (unchanged in v2.7.0)
    'content_type','content_id','completion_status','is_correct','streak_length',
    'device_type','is_authenticated','days_since_first_session','days_since_last_session',
    'return_variant','attempt_source','is_first_attempt_of_content','time_to_complete_seconds',
  ]);
  const calls = [...APP.matchAll(/mp\('[^']+',\s*(\{[^}]*\})\s*\)/g)];
  for (const [full, propsLit] of calls) {
    // Only match keys at property-name position: immediately after `{` or `,` (ignoring
    // whitespace/newlines). This prevents false positives like `biggest.dimension : null`
    // in a ternary from being read as a property named `dimension`.
    for (const keyMatch of propsLit.matchAll(/[\{,]\s*(\w+)\s*:/g)) {
      const k = keyMatch[1];
      truthy(allowed.has(k), `unknown / content-leaking property "${k}" in: ${full}`);
    }
  }
});

// ─── 10. grade_feedback_rated — Yes/No fairness rating (v2.7.0 Priority 2) ──

console.log('\n--- grade_feedback_rated (Yes/No fairness) ---');
test('rateGradeFeedback function exists and only handles yes/no', () => {
  const body = funcBody('rateGradeFeedback');
  truthy(/rating\s*!==\s*'yes'\s*&&\s*rating\s*!==\s*'no'/.test(body),
    'invalid ratings must short-circuit before any state change or mp() call');
});
test('dedup: fires at most once per grading attempt (rated_attempt check)', () => {
  const body = funcBody('rateGradeFeedback');
  truthy(/grading\.rated_attempt\s*===\s*grading\.attempt/.test(body),
    'must early-return when rated_attempt equals the current attempt');
  truthy(/rated_attempt:\s*grading\.attempt/.test(body),
    'must write rated_attempt before emitting the event');
});
test('event carries case_id, attempt, rating, lever_dimension', () => {
  const body = funcBody('rateGradeFeedback');
  truthy(/mp\('grade_feedback_rated',\s*\{[\s\S]*?case_id:[\s\S]*?attempt:[\s\S]*?rating,[\s\S]*?lever_dimension/.test(body),
    'all four properties must appear in the event payload');
});
test('rating UI appears in renderGradeResult markup (Was this feedback fair?)', () => {
  const body = funcBody('renderGradeResult');
  truthy(/Was this feedback fair\?/.test(body), 'question text must be present');
  truthy(/rateGradeFeedback\([^)]+'yes'\)/.test(body) && /rateGradeFeedback\([^)]+'no'\)/.test(body),
    'both Yes and No handlers must be wired');
});
test('exactly one mp("grade_feedback_rated") call site', () => {
  eq((APP.match(/mp\('grade_feedback_rated'/g) || []).length, 1);
});

// ─── 11. ?ref=XYZ attribution (v2.7.0 Priority 4) ───────────────────────────

console.log('\n--- ?ref= attribution ---');
test('captureAttributionRef reads URL, validates, persists first-touch', () => {
  const body = funcBody('captureAttributionRef');
  truthy(/\/\^\[A-Za-z0-9_-\]\{1,32\}\$\//.test(body),
    'ref value must be validated against an alphanumeric + hyphen/underscore regex (<=32)');
  truthy(/localStorage\.getItem\('pmgym_ref'\)/.test(body),
    'first-touch wins — must check existing stored ref before overwriting');
  truthy(/localStorage\.setItem\('pmgym_ref'/.test(body));
  truthy(/history\.replaceState/.test(body),
    'URL param must be stripped after capture so the value does not survive a share');
});
test('ref is registered as a Mixpanel super property ONLY inside loadAnalytics (consent-gated)', () => {
  const loadBody = funcBody('loadAnalytics');
  truthy(/mixpanel\.register\(\{\s*ref\s*\}\)/.test(loadBody),
    'super-property registration must live inside loadAnalytics, which only runs after consent');
  // Guard: register is NOT called anywhere else (e.g. from mp()).
  const siteCount = (APP.match(/mixpanel\.register\(/g) || []).length;
  eq(siteCount, 1, 'exactly one mixpanel.register call site, inside loadAnalytics');
});
test('capture runs during init() before initConsentBanner()', () => {
  const body = funcBody('init');
  const captureIdx = body.indexOf('captureAttributionRef()');
  const consentIdx = body.indexOf('initConsentBanner()');
  truthy(captureIdx > 0 && consentIdx > 0, 'both calls must exist in init()');
  truthy(captureIdx < consentIdx, 'capture must run before the consent banner opens');
});
test('declineAnalytics does NOT clear the ref (first-touch stays on the browser)', () => {
  const body = funcBody('declineAnalytics');
  falsy(/removeItem\(['"]pmgym_ref['"]\)/.test(body),
    'declining analytics should not wipe the attribution marker — the marker is not identity');
});

// ─── 12. Speak Your Answer wiring (v2.8.0) ──────────────────────────────────

console.log('\n--- voice_input_* + input_method (Speak Your Answer) ---');
test('voice_input_started fires inside startDictation with case_id + is_pilot_case', () => {
  const body = funcBody('startDictation');
  truthy(/mp\('voice_input_started',\s*\{[\s\S]*?case_id:\s*topicId[\s\S]*?is_pilot_case:\s*isPilotCase\(topicId\)/.test(body),
    'started event must carry case_id + is_pilot_case, not raw transcript');
});
test('voice_input_completed fires inside finaliseDictation with duration + length bucket (no content)', () => {
  const body = funcBody('finaliseDictation');
  truthy(/mp\('voice_input_completed',\s*\{[\s\S]*?case_id:[\s\S]*?duration_ms[\s\S]*?transcript_length_bucket[\s\S]*?is_pilot_case:/.test(body),
    'completed event must send duration_ms + transcript_length_bucket + is_pilot_case');
  falsy(/transcript:\s*|text:\s*|content:\s*/.test(body),
    'completed event must never include the transcript text itself');
});
test('voice_input_failed emits only a short error_code, never the error message', () => {
  const src = APP;
  const failCalls = [...src.matchAll(/mp\('voice_input_failed',\s*\{([^}]*)\}\s*\)/g)];
  truthy(failCalls.length >= 1, 'voice_input_failed must have at least one call site');
  for (const [, props] of failCalls) {
    truthy(/error_code:/.test(props), 'each voice_input_failed must carry error_code');
    falsy(/message:|error:(?!_code)|stack:/.test(props),
      'voice_input_failed must not include error.message, raw error, or stack traces');
  }
});
test('no voice event payload contains the transcript, audio, or user text', () => {
  const src = APP;
  const voiceCalls = [...src.matchAll(/mp\('voice_input_[a-z]+',\s*\{([^}]*)\}\s*\)/g)];
  for (const [full, props] of voiceCalls) {
    falsy(/\btranscript\b|\btext\b|\baudio\b|\banswer\b/.test(props),
      `voice event must not contain transcript/text/audio/answer: ${full}`);
  }
});
test('input_method is included in grade_requested and grade_received', () => {
  const rg = funcBody('requestGrade');
  const reqCall = rg.match(/mp\('grade_requested',\s*\{[^}]*\}\)/);
  const recvCall = rg.match(/mp\('grade_received',\s*\{[^}]*\}\)/);
  truthy(reqCall && /input_method:\s*inputMethodFor\(topicId\)/.test(reqCall[0]),
    'grade_requested must carry input_method');
  truthy(recvCall && /input_method:\s*inputMethodFor\(topicId\)/.test(recvCall[0]),
    'grade_received must carry input_method');
});
test('inputMethodFor returns one of typed/voice/mixed', () => {
  // The three state transitions are set only by noteUserTyped + noteVoiceInput.
  const typed = funcBody('noteUserTyped');
  const voice = funcBody('noteVoiceInput');
  truthy(/'typed'/.test(typed) && /'mixed'/.test(typed), 'noteUserTyped must set typed/mixed states');
  truthy(/'voice'/.test(voice) && /'mixed'/.test(voice), 'noteVoiceInput must set voice/mixed states');
});
test('dictation feature-detects SpeechRecognition / webkitSpeechRecognition', () => {
  const body = funcBody('hasSpeechRecognition');
  truthy(/SpeechRecognition/.test(body) && /webkitSpeechRecognition/.test(body),
    'both the standard and webkit-prefixed constructors must be checked');
});
test('mic button is hidden when SpeechRecognition is not available', () => {
  const body = funcBody('initDictationForTopic');
  truthy(/hasSpeechRecognition\(\)/.test(body) && /btn\.classList\.add\('hidden'\)/.test(body),
    'unsupported browsers must keep the dictate button hidden');
});
test('dictation stops cleanly on navigation (beforeunload + popstate)', () => {
  truthy(/addEventListener\('beforeunload'[\s\S]*?stopDictation/.test(APP),
    'beforeunload must stop dictation');
  truthy(/addEventListener\('popstate'[\s\S]*?stopDictation/.test(APP),
    'popstate must stop dictation');
});

// ─── Summary ─────────────────────────────────────────────────────────────────

console.log(`\n--- Summary ---`);
console.log(`  Passed: ${passed}  Failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
