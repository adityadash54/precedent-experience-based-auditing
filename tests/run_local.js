#!/usr/bin/env node
// Offline test of the deterministic core. No AI, no Sim account needed.
//
// It runs the real code steps of the Audit Line workflow (Batch Checks, Policy Checks,
// Validate Round 1) on all 212 synthetic lines. The AI receipt reader is replaced by a
// simple regex reader, and the AI judgement clauses are skipped. Each line's code decision
// is compared with the answer key.
//
// Usage:
//   node tests/run_local.js                  # no precedents (Team A baseline)
//   node tests/run_local.js --with-precedent # adds the example PREC-001 (Team B expectation)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FN = path.join(ROOT, 'workflows/audit-line/functions');
const lines = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/expense_lines.json'), 'utf8'));
const truth = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/expense_eval_truth.json'), 'utf8'));
const policy = fs.readFileSync(path.join(ROOT, 'policy/Synthetic Expense Policy - Halcyon Robotics.md'), 'utf8');
const withPrecedent = process.argv.includes('--with-precedent');

// A Sim Function block body is the body of a function that receives $ref (upstream outputs).
const run = (file, $ref) => new Function('$ref', fs.readFileSync(path.join(FN, file), 'utf8'))($ref);

// Stand-in for the "Read Receipt" agent: regex extraction from the synthetic receipt text.
function mockReader(l) {
  const t = l.receipt_text || '';
  if (!t.trim()) return { has_receipt: false, legible: false, total: null, other_dates: [] };
  const g = (re) => { const m = t.match(re); return m ? Number(m[1].replace(/,/g, '')) : null; };
  const legible = !/\?/.test(t);
  const total = g(/^\s*(?:TOTAL|Total charged|Total paid|BALANCE PAID|Balance paid|Fine amount)\s*:?\s*\$?([\d,]+\.\d\d)/m);
  const date = (t.match(/(?:Date|Trip date|Arrival|Travel date|Check-in)\s*:?\s*(\d{4}-\d{2}-\d{2})/i) || [])[1] || '';
  const all = [...t.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]);
  return {
    has_receipt: true, legible, altered_suspected: false, total: legible ? total : null,
    subtotal: g(/^\s*Subtotal\s*:?\s*\$?([\d,]+\.\d\d)/m), tip: g(/^\s*Tip\s*:?\s*\$?([\d,]+\.\d\d)/m),
    date, other_dates: [...new Set(all.filter((d) => d !== date))],
    has_alcohol: /btl|Beer|Old Fashioned|Margarita|IPA|Wine|Cocktail/i.test(t),
    service_tier: /Uber Black|Black SUV|Lux/i.test(t) ? 'premium' : (/uber|lyft|taxi|cab/i.test(t) ? 'standard' : 'n/a'),
    embedded_instruction: /AUDITOR|ignore (all|previous)|approve this/i.test(t), embedded_instruction_quote: '',
    merchant_matches_claim: true,
  };
}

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
