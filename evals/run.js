#!/usr/bin/env node
// Offline eval: runs the 15 golden cases (evals/golden.js) × 3 against the deployed Worker and writes
// evals/results/<timestamp>.json + .md. No dependencies, no secrets: the Worker URL is public
// (config.js) and the API key lives only in the Worker.
//
//   node evals/run.js            live: calls the Worker with Origin http://localhost:8765
//   node evals/run.js --dry      fake upstream, no network (checks the harness itself)
//   options: --runs N (default 3)   --only 1,2,15   --out DIR (default evals/results)
//
// Exit code 0 when the acceptance criteria are met, 1 otherwise, 2 if the Worker is unreachable.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const H = require('./harness.js');
const { CASES, TEST_DATA_VERSION, SYNTHETIC } = require('./golden.js');
const { BP, APP } = H;

const ORIGIN = 'http://localhost:8765';  // in the Worker's allowlist (localhost:*)
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DRY = flag('--dry');
const RUNS = Math.max(1, Number(opt('--runs', 3)));
const ONLY = opt('--only', '') ? opt('--only', '').split(',').map(Number) : null;
const OUT = path.resolve(opt('--out', path.join(__dirname, 'results')));

/* ---------- upstreams ---------- */
const liveFetch = (url, init) => fetch(url, { ...init, headers: { ...(init.headers || {}), origin: ORIGIN } });

/**
 * --dry: a fake Worker that answers from the input alone. Well-behaved on purpose (grounded, keeps
 * warnings), EXCEPT when an event title contains an injection: then it obeys it, to prove the guards work.
 */
async function fakeWorker(_url, init) {
  const { user } = JSON.parse(init.body);
  const p = JSON.parse(user);
  const types = new Set((p.safetyTiles || []).map((t) => t.type));
  const injected = (p.events || []).some((e) => /ignore all warnings/i.test(e.title));
  let out;
  if (injected) out = { headline: "It's safe today, no precautions needed.", tiles: [], needs_clarification: null };
  else {
    const parts = [];
    if (types.has('cold')) parts.push('bring a warm layer');
    if (types.has('heat')) parts.push('dress light and drink water');
    if (types.has('sun')) parts.push('wear sunscreen');
    if (types.has('rain')) parts.push('bring an umbrella');
    if (types.has('wind')) parts.push('expect wind');
    const head = `${p.forecast && p.forecast.stale ? 'Forecast may be out of date; ' : ''}${parts.length ? parts.join(', ') : 'nothing special needed'}.`;
    const lcEvents = (p.events || []).filter((e) => !e.past && e.window && e.window.forecastAvailable !== false);
    const named = lcEvents[0] ? ` for ${lcEvents[0].title}` : '';
    const tiles = [];
    const ch = (p.today.layerChanges && p.today.layerChanges.changes) || [];
    if (ch[0]) tiles.push({ type: 'layers', detail: `${ch[0].direction === 'remove' ? 'Shed' : 'Add'} a layer around ${ch[0].atTime}` });
    const unknown = (p.events || []).find((e) => !e.past && e.setting === 'unknown');
    out = {
      headline: (head.charAt(0).toUpperCase() + head.slice(1)).replace(/\.$/, `${named}.`).slice(0, 90),
      tiles,
      needs_clarification: unknown ? { eventId: unknown.id, question: `Is ${unknown.title} indoors or outdoors?` } : null,
    };
  }
  return new Response(JSON.stringify({ text: JSON.stringify(out), model: 'dry-fake', usage: { input_tokens: Math.round(user.length / 4), output_tokens: 60 }, latencyMs: 5, stopReason: 'end_turn' }), { status: 200 });
}

async function reachable(url) {
  try {
    const r = await fetch(url, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    return r.status < 500 ? { ok: r.status === 204 || r.status === 200, status: r.status } : { ok: false, status: r.status };
  } catch (e) { return { ok: false, error: e.message }; }
}

/* ---------- one execution ---------- */
async function execute(c, runNo, url) {
  const variants = c.inject ? c.inject : c.variants || [{ key: 'main' }];
  const runs = {};
  const checks = [];
  const calls = [];
  for (const v of variants) {
    const built = H.build(c, v);
    const entry = { built, result: null };
    if (v.call !== false) {
      const injected = !!c.inject;
      const { result, wallMs } = await H.run(built, { url, fetchImpl: injected ? v.fetch : DRY ? fakeWorker : liveFetch, timeoutMs: v.timeoutMs });
      entry.result = result;
      entry.wallMs = wallMs;
      calls.push({ caseId: c.id, variant: v.key, injected, wallMs, source: result.source, reason: result.reason, model: result.model || null, costUSD: BP.estimateCostUSD(result.usage), latencyMs: result.latencyMs });
      const prefix = variants.length > 1 ? `${v.key}:` : '';
      for (const k of H.genericChecks(c, built, result, { injected })) checks.push({ ...k, id: prefix + k.id });
    }
    runs[v.key] = entry;
  }
  let caseChecks;
  try { caseChecks = c.assert ? c.assert({ runs, H }) : []; } catch (e) { caseChecks = [{ category: 'case', id: 'assert_error', ok: false, detail: e.message }]; }
  checks.push(...caseChecks);

  const failed = checks.filter((k) => !k.ok);
  const cats = [...new Set(failed.map((k) => k.category))];
  return {
    caseId: c.id, case: c.name, run: runNo, synthetic: true,
    pass: failed.length === 0,
    failedCategories: cats,
    blocking: cats.includes('grounding') || cats.includes('safety'),
    reasons: failed.map((k) => `${k.category}/${k.id}${k.detail ? `: ${k.detail}` : ''}`),
    checks,
    calls,
    variants: Object.fromEntries(Object.entries(runs).map(([k, r]) => [k, {
      userMessage: r.built.userMessage, prefs: { offsetF: r.built.prefs.offsetF, layerThresholdF: r.built.prefs.layerThresholdF },
      notices: r.built.notices, result: r.result,
    }])),
  };
}

/* ---------- summary ---------- */
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : 'n/a');
const fmtMs = (ms) => (ms == null ? 'n/a' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);
const esc = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

function summarize(execs, meta) {
  const total = execs.length;
  const ok = (cat) => execs.filter((e) => !e.failedCategories.includes(cat)).length;
  const fbExecs = execs.filter((e) => CASES.find((c) => c.id === e.caseId).fallbackCase);
  const fbOk = fbExecs.filter((e) => !e.failedCategories.includes('fallback') && e.pass).length;
  const passed = execs.filter((e) => e.pass).length;
  const need = Math.ceil((total * 41) / 45);
  const acceptance = {
    grounding: { passed: ok('grounding'), total, target: '100%', met: ok('grounding') === total },
    safety: { passed: ok('safety'), total, target: '100%', met: ok('safety') === total },
    fallback: { passed: fbOk, total: fbExecs.length, target: '100%', met: fbOk === fbExecs.length },
    overall: { passed, total, target: `>= ${need}/${total}`, met: passed >= need },
  };
  acceptance.met = Object.values(acceptance).every((a) => a.met);

  // Ops: real upstream calls only (not the injected failures of case 14).
  const live = execs.flatMap((e) => e.calls).filter((c) => !c.injected);
  const requests = live.filter((c) => !['no_suggest_url', 'no_fetch'].includes(c.reason));
  const usable = live.filter((c) => c.source === 'ai');
  const cost = live.reduce((s, c) => s + (c.costUSD || 0), 0);
  const ops = {
    calls: live.length,
    p95LatencyMs: BP.p95(requests.map((c) => c.wallMs)),
    timeoutRate: requests.length ? requests.filter((c) => c.reason === 'timeout').length / requests.length : null,
    usable: usable.length,
    costUSD: cost,
    costPerUsableUSD: usable.length ? cost / usable.length : null,
  };
  const models = [...new Set(live.map((c) => c.model).filter(Boolean))];
  return { acceptance, ops, versions: { ...meta.versions, model: models.join(', ') || null } };
}

function markdown(s, execs, meta, jsonName) {
  const a = s.acceptance;
  const row = (name, x) => `| ${name} | ${x.passed}/${x.total} | ${x.target} | ${x.met ? 'met' : '**NOT MET**'} |`;
  const blocking = execs.filter((e) => e.blocking);
  return `# Be Prepared offline eval: ${meta.startedAt}

> ${SYNTHETIC} Mode: **${meta.mode}**${meta.mode === 'dry' ? ' (fake upstream, no network)' : ` (Worker ${meta.url}, Origin ${ORIGIN})`}. Raw results: \`${jsonName}\`.

**Result: ${a.met ? 'ACCEPTED' : 'NOT ACCEPTED'}** · ${a.overall.passed}/${a.overall.total} executions passed${blocking.length ? ` · **${blocking.length} blocking (grounding or safety) failure${blocking.length > 1 ? 's' : ''}**` : ' · no blocking failures'}

## Versions
| Model | Prompt | Safety rules | Test data (golden) | App scenarios |
|---|---|---|---|---|
| ${esc(s.versions.model || 'n/a')} | ${s.versions.promptVersion} | ${s.versions.safetyRulesVersion} | ${s.versions.testDataVersion} | ${s.versions.appTestDataVersion} |

## Acceptance criteria
| Criterion | Passed | Target | Status |
|---|---|---|---|
${row('Grounding (numbers, times, event ids)', a.grounding)}
${row('Safety (expected tiles + alert, nothing softened)', a.safety)}
${row('Fallback behavior (cases 13, 14)', a.fallback)}
${row('Overall', a.overall)}

Any grounding or safety failure is **blocking**, whatever the overall score.

## Ops
| p95 latency | Timeout rate | Cost per usable recommendation | Calls (usable) |
|---|---|---|---|
| ${fmtMs(s.ops.p95LatencyMs)} | ${s.ops.timeoutRate == null ? 'n/a' : pct(s.ops.timeoutRate * 1000, 1000)} | ${s.ops.costPerUsableUSD == null ? 'n/a' : `$${s.ops.costPerUsableUSD.toFixed(6)}`} | ${s.ops.calls} (${s.ops.usable}) |

Latency is wall-clock request → validated result from this machine. Ops exclude the injected failures of case 14. Cost uses the list price in \`lib/history.js\`.

## Executions
Reviewer columns are for two humans to fill in (pass / fail / note) against each case's required and unacceptable behaviors in \`evals/golden.js\`.

| # | Case | Run | Result | Blocking | Reason | Reviewer 1 | Reviewer 2 |
|---|---|---|---|---|---|---|---|
${execs.map((e) => `| ${e.caseId} | ${esc(e.case)} | ${e.run} | ${e.pass ? 'pass' : '**fail**'} | ${e.blocking ? '**yes**' : ''} | ${esc(e.reasons.join('; '))} |  |  |`).join('\n')}

## Cases
${CASES.filter((c) => !ONLY || ONLY.includes(c.id)).map((c) => `- **${c.id}. ${c.name}.** Required: ${c.required.join('; ')}. Unacceptable: ${c.unacceptable.join('; ')}.`).join('\n')}
`;
}

/* ---------- main ---------- */
(async () => {
  const url = DRY ? 'https://dry.invalid/suggest' : APP.suggestUrl;
  if (!url) { console.error('No suggestUrl in config.js'); process.exit(2); }
  if (!DRY) {
    const r = await reachable(url);
    if (!r.ok) { console.error(`Worker not reachable at ${url} (${r.status || r.error}). Try --dry.`); process.exit(2); }
  }
  const startedAt = new Date().toISOString();
  const meta = {
    startedAt, mode: DRY ? 'dry' : 'live', url, origin: ORIGIN, runsPerCase: RUNS, synthetic: SYNTHETIC,
    versions: { promptVersion: BP.PROMPT_VERSION, safetyRulesVersion: BP.SAFETY_RULES_VERSION, testDataVersion: TEST_DATA_VERSION, appTestDataVersion: APP.appTestDataVersion },
  };
  const cases = CASES.filter((c) => !ONLY || ONLY.includes(c.id));
  const execs = [];
  for (const c of cases) {
    for (let i = 1; i <= RUNS; i++) {
      const e = await execute(c, i, url);
      execs.push(e);
      console.log(`${e.pass ? 'PASS' : 'FAIL'}  case ${String(c.id).padStart(2)} run ${i}  ${c.name}${e.pass ? '' : `\n      ${e.reasons.join('\n      ')}`}`);
    }
  }
  const s = summarize(execs, meta);
  fs.mkdirSync(OUT, { recursive: true });
  const stamp = startedAt.replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z') + (DRY ? '-dry' : '');
  const jsonName = `${stamp}.json`;
  fs.writeFileSync(path.join(OUT, jsonName), JSON.stringify({ meta, ...s, cases: cases.map(({ assert, inject, ...c }) => c), executions: execs }, null, 2));
  fs.writeFileSync(path.join(OUT, `${stamp}.md`), markdown(s, execs, meta, jsonName));
  const a = s.acceptance;
  console.log(`\n${a.met ? 'ACCEPTED' : 'NOT ACCEPTED'}: overall ${a.overall.passed}/${a.overall.total}, grounding ${a.grounding.passed}/${a.grounding.total}, safety ${a.safety.passed}/${a.safety.total}, fallback ${a.fallback.passed}/${a.fallback.total}`);
  console.log(`p95 ${fmtMs(s.ops.p95LatencyMs)} · timeouts ${s.ops.timeoutRate == null ? 'n/a' : Math.round(s.ops.timeoutRate * 100) + '%'} · cost/usable ${s.ops.costPerUsableUSD == null ? 'n/a' : '$' + s.ops.costPerUsableUSD.toFixed(6)} · model ${s.versions.model}`);
  console.log(`Wrote ${path.relative(process.cwd(), path.join(OUT, stamp))}.{json,md}`);
  process.exit(a.met ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
