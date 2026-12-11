#!/usr/bin/env node
// Offline test of the deterministic core. No AI, no Sim account needed.
//
// It runs the real code steps of the Audit Line workflow (Batch Checks, Policy Checks,
// Validate Round 1) on all 212 synthetic lines. The AI receipt reader is replaced by a
// simple regex reader, and the AI judgement clauses are skipped. Each line's code decision
// is compared with the answer key.
//
// The human-review loop (approval gates, reviewer sign-off, precedents) is tested in
// tests/human_loop.js.
//
// Usage:
//   node tests/run_local.js                  # no precedents (Team A baseline)
//   node tests/run_local.js --with-precedent # adds the example PREC-001 (Team B expectation)
const { readJson, policy, mockReader, run: runFn } = require('./helpers');
const lines = readJson('data/expense_lines.json');
const truth = readJson('data/expense_eval_truth.json');
const withPrecedent = process.argv.includes('--with-precedent');
const run = (file, $ref) => runFn(`audit-line/functions/${file}`, $ref);

const PREC_001 = {
  precedent_id: 'PREC-001', modifies_clause: 'EXP-4.4',
  rule_text: 'Client dinners over $100 per person are approved when an attendee list is attached',
  conditions: { all: [
    { fact: 'category', op: 'eq', value: 'client_meal' },
    { fact: 'per_person', op: 'gt', value: 100 },
    { fact: 'attendee_list_present', op: 'eq', value: true },
  ] },
  outcome: 'APPROVE', scope: 'all', effective_date: '2026-01-01', status: 'active',
};
const precedents = withPrecedent ? [{ data: PREC_001 }] : [];

// Clauses decided by the AI, not by code; lines whose answer depends on them are skipped here.
const JUDGEMENT = ['EXP-2.2', 'EXP-2.4', 'EXP-3.6', 'EXP-5.3', 'EXP-6.2', 'EXP-7.2', 'EXP-8.1', 'EXP-8.2'];
let checked = 0, skipped = 0, bad = 0;
for (const l of lines) {
  const tr = truth.find((x) => x.line_id === l.line_id);
  // Team B truth assumes PREC-001 exists; Team A truth assumes it does not.
  if ((l.batch_id === 'B-2026-11') !== withPrecedent) continue;
  const bc = run('batch-checks.js', { start: { line_id: l.line_id }, loadlines: { rows: lines.map((d) => ({ data: d })) } });
  const pc = run('policy-checks.js', { batchchecks: { result: bc }, readreceipt: mockReader(l), loadprecedents: { rows: precedents }, loadpolicy: { contents: [policy] } });
  const expected = String(tr.expected_clauses || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (expected.some((c) => JUDGEMENT.includes(c))) { skipped++; continue; }
  checked++;
  const got = pc.required_findings.map((f) => f.clause + ':' + f.outcome + (f.precedent ? '(' + f.precedent + ')' : '')).join(' ');
  const ok = pc.code_decision === tr.expected_decision;
  if (!ok) bad++;
  if (!ok || tr.case_type !== 'clean') console.log(ok ? '  ok ' : '  XX ', l.line_id.padEnd(6), tr.case_type.padEnd(9), 'expected', tr.expected_decision.padEnd(7), (tr.expected_clauses || '-').padEnd(22), '| code', pc.code_decision.padEnd(7), got);
}
console.log(`\n${checked} lines checked, ${skipped} skipped (AI judgement clauses), ${bad} mismatches`);

// Validator self-test on A-078 ($480 client dinner for 3, list attached: code requires FLAG EXP-4.4).
const a078 = lines.find((x) => x.line_id === 'A-078');
const bc = run('batch-checks.js', { start: { line_id: 'A-078' }, loadlines: { rows: lines.map((d) => ({ data: d })) } });
const pc = run('policy-checks.js', { batchchecks: { result: bc }, readreceipt: mockReader(a078), loadprecedents: { rows: [] }, loadpolicy: { contents: [policy] } });
const v = (proposal) => run('validate1.js', { policychecks: { result: pc }, classifyline: proposal });
const bad1 = v({ decision: 'APPROVE', findings: [{ clause: 'EXP-9.9', outcome: 'APPROVE', basis: 'judgement', evidence: '', precedent: '' }], precedents_applied: [] });
const good = v({ decision: 'FLAG', findings: [{ clause: 'EXP-4.4', outcome: 'FLAG', basis: 'code', evidence: '', precedent: '' }], precedents_applied: [] });
console.log('\nValidator, wrong proposal (APPROVE citing a made-up clause):', JSON.stringify(bad1));
console.log('Validator, correct proposal (FLAG EXP-4.4):', JSON.stringify(good));
const pass = bad === 0 && bad1.valid === false && good.valid === true;
console.log(pass ? '\nPASS' : '\nFAIL');
process.exit(pass ? 0 : 1);
