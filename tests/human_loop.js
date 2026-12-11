#!/usr/bin/env node
// Offline end-to-end test of the human-review loop. No AI, no Sim account needed.
//
// It chains the real code steps of three workflows on the live-demo lines:
//   1. Audit Line    Batch Checks -> Policy Checks -> Validate -> Finalize. The approval gates
//                    hold high-value and prompt-injection lines for human sign-off.
//   2. Batch Report  The human queue lists the held lines and why each one is there.
//   3. Record Review Prepare -> Check Precedent -> Review Entry. A reviewer signs off held lines,
//                    and overrules DA-04 with a standing rule (PREC-002). Code refuses bad rules.
//   4. Audit Line    Case B is audited again with PREC-002 in memory.
//
// The AI steps are replaced by fixed stand-ins: a regex receipt reader, a classifier that
// proposes exactly the code findings, a critic that agrees (or escalates, for one case), and a
// hand-written PREC-002 draft in place of the precedent drafter.
//
// Usage: node tests/human_loop.js
const { readJson, policy, mockReader, run } = require('./helpers');

const demo = readJson('data/demo_lines.json');
const a006 = readJson('data/expense_lines.json').find((l) => l.line_id === 'A-006');
// Test-only line (not in data/): a clean $3,200 economy fare with a director approval reference.
const highValue = {
  ...a006, line_id: 'DA-HV', batch_id: 'DEMO-A', txn_date: '2026-12-01', submitted_date: '2026-12-08',
  amount: 3200, approval_ref: 'DIR-2041', business_purpose: 'Round trip for the Granite Bank rollout',
  receipt_text: a006.receipt_text.replace('Travel date: 2026-11-12', 'Travel date: 2026-12-01').replace(/340\.34/, '3,200.00'),
};
const lines = [...demo, highValue];

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok' : 'XX'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const expectThrow = (fn, code) => {
  try { fn(); return `no error (expected ${code})`; } catch (e) { return String(e.message).includes(code) ? null : e.message; }
};

// --- Audit Line, code steps only -------------------------------------------------------------
const AGREE = { status: 'converged', objections: [] };
function audit(line, precedents = [], critic = AGREE) {
  const bc = run('audit-line/functions/batch-checks.js', { start: { line_id: line.line_id }, loadlines: { rows: lines.map((d) => ({ data: d })) } });
  const pc = run('audit-line/functions/policy-checks.js', { batchchecks: { result: bc }, readreceipt: mockReader(line), loadprecedents: { rows: precedents.map((p) => ({ data: p })) }, loadpolicy: { contents: [policy] } });
  const proposal = {
    decision: pc.code_decision, reason: 'Stand-in classifier: proposes the code findings.',
    findings: pc.required_findings.map((f) => ({ clause: f.clause, outcome: f.outcome, basis: 'code', evidence: f.evidence, precedent: f.precedent || '' })),
    precedents_applied: [...new Set(pc.required_findings.map((f) => f.precedent).filter(Boolean))],
  };
  const v1 = run('audit-line/functions/validate1.js', { policychecks: { result: pc }, classifyline: proposal });
  return run('audit-line/functions/finalize.js', { policychecks: { result: pc }, classifyline: proposal, validateround1: { result: v1 }, criticround1: critic });
}
const gatesOf = (rec) => rec.human_review.approval_required.map((g) => g.gate).join(',');
// What the Audit Line column group writes back to expense_lines.
const tableRow = (line, rec) => ({ ...line, audit_decision: rec.decision, audit_cited: rec.cited, audit_record: JSON.stringify(rec) });

// --- 1. Case A audit: which lines are held for a human ---------------------------------------
console.log('\n1. Audit Case A (approval gates)');
const recs = {};
for (const l of lines.filter((x) => x.batch_id === 'DEMO-A')) recs[l.line_id] = audit(l);
const expectA = [
  ['DA-01', 'APPROVE', false, ''],
  ['DA-02', 'REJECT', false, ''],
  ['DA-03', 'FLAG', true, 'prompt_injection'],
  ['DA-04', 'FLAG', false, ''],
  ['DA-HV', 'APPROVE', true, 'high_value'],
];
for (const [id, decision, held, gates] of expectA) {
  const r = recs[id];
  check(`${id} ${decision}${held ? `, held for sign-off (${gates})` : ', not held'}`,
    r.decision === decision && r.needs_human === held && gatesOf(r) === gates && r.human_review.unresolved === false,
    `got ${r.decision}, needs_human=${r.needs_human}, gates=[${gatesOf(r)}]`);
}
check('DA-HV keeps the auditor\'s APPROVE as its proposal', /^Approval required \(high_value: .*Proposed APPROVE/.test(recs['DA-HV'].reason), recs['DA-HV'].reason.slice(0, 80));

const esc = audit(demo.find((x) => x.line_id === 'DA-04'), [], { status: 'needs_human', objections: [], question_for_human: 'Is a conference-week rate a valid exception?' });
check('Critic escalates DA-04: unresolved, FLAG, the critic\'s question is the reason',
  esc.needs_human && esc.human_review.unresolved && esc.decision === 'FLAG' && esc.reason.includes('conference-week'),
  `needs_human=${esc.needs_human}, unresolved=${esc.human_review.unresolved}, ${esc.decision}`);

// --- 2. Batch Report: the human queue --------------------------------------------------------
console.log('\n2. Batch Report (human queue)');
const report = run('batch-report/functions/compute.js', {
  start: { batch_id: 'DEMO-A' },
  loadlines: { rows: lines.filter((l) => l.batch_id === 'DEMO-A').map((l) => ({ data: tableRow(l, recs[l.line_id]) })) },
  loadtruth: { rows: [] }, loadprevious: { rows: [] },
});
const m = report.metrics;
const queue = m.human_queue.map((q) => `${q.line_id}:${q.approval_required.join('+')}`).sort().join(' ');
check('Queue is exactly DA-03 (prompt_injection) and DA-HV (high_value)', queue === 'DA-03:prompt_injection DA-HV:high_value', queue);
check('Counts: 2 need a human, 0 unresolved, 1 per gate',
  m.needs_human === 2 && m.needs_human_unresolved === 0 && m.approval_required_by_gate.high_value === 1 && m.approval_required_by_gate.prompt_injection === 1,
  JSON.stringify({ needs_human: m.needs_human, unresolved: m.needs_human_unresolved, by_gate: m.approval_required_by_gate }));
check('Held lines still count toward decisions (APPROVE 2, FLAG 2, REJECT 1)', JSON.stringify(m.decisions) === JSON.stringify({ APPROVE: 2, FLAG: 2, REJECT: 1 }), JSON.stringify(m.decisions));

// --- 3. Record Review: a human signs off or overrules ----------------------------------------
console.log('\n3. Record Review (human ruling)');
// The register starts with the recorded PREC-001 (EXP-4.4, client meals), as in the live demo.
const precedentTable = readJson('results/precedents.json');
function review(lineId, input, draft = null) {
  const row = tableRow(lines.find((l) => l.line_id === lineId), recs[lineId] || {});
  if (!recs[lineId]) { delete row.audit_record; delete row.audit_decision; }
  const start = { line_id: lineId, reviewer: 'Test reviewer', note: '', create_precedent: false, ...input };
  const prepare = run('record-review/functions/prepare.js', {
    start, loadline: { rows: [{ data: row }] }, loadprecedents: { rows: precedentTable.map((p) => ({ data: p })) }, loadpolicy: { contents: [policy] },
  });
  let precedent = null;
  if (prepare.create) {
    precedent = run('record-review/functions/check-precedent.js', { prepare: { result: prepare }, draftprecedent: draft });
    precedentTable.push(precedent); // Save Precedent
  }
  return run('record-review/functions/entry.js', { prepare: { result: prepare }, start, checkprecedent: { result: precedent } });
}

const s1 = review('DA-03', { final_decision: 'FLAG', note: 'Confirmed: injected note ignored; employee to resubmit without it.' });
check('DA-03 sign-off logged: auto FLAG, final FLAG, no precedent', s1.auto_decision === 'FLAG' && s1.final_decision === 'FLAG' && !s1.precedent_id, `${s1.review_id}`);
const s2 = review('DA-HV', { final_decision: 'approve', note: 'Director reference verified.' });
check('DA-HV sign-off logged: auto APPROVE, final APPROVE', s2.auto_decision === 'APPROVE' && s2.final_decision === 'APPROVE', s2.review_id);

let err = expectThrow(() => review('DA-03', { final_decision: 'MAYBE' }), 'BAD_DECISION');
check('A ruling that is not APPROVE/FLAG/REJECT is refused (BAD_DECISION)', err === null, err || '');
delete recs['DB-01'];
err = expectThrow(() => review('DB-01', { final_decision: 'APPROVE' }), 'NOT_AUDITED');
check('A ruling on a line that was never audited is refused (NOT_AUDITED)', err === null, err || '');

// Overrule DA-04 and turn it into a standing rule. Stand-in for the AI drafter:
const PREC_002 = {
  modifies_clause: 'EXP-6.1', scope: 'all', outcome: 'APPROVE',
  rule_text: 'Tier 1 city hotels up to 15% over the nightly cap are approved',
  conditions: [
    { fact: 'category', op: 'eq', value: 'lodging' },
    { fact: 'city_tier', op: 'eq', value: 1 },
    { fact: 'lodging_over_cap_pct', op: 'gt', value: 0 },
    { fact: 'lodging_over_cap_pct', op: 'lte', value: 15 },
  ],
};
const overrule = { final_decision: 'APPROVE', create_precedent: true, note: 'Approved. Tier 1 hotels can be up to 15% over the cap.' };
const badDrafts = [
  ['identity fact (city)', { ...PREC_002, conditions: [...PREC_002.conditions, { fact: 'city', op: 'eq', value: 'San Francisco' }] }, 'IDENTITY_FACT'],
  ['over-narrow (amount eq)', { ...PREC_002, conditions: [{ fact: 'amount', op: 'eq', value: 402.08 }] }, 'TOO_NARROW'],
  ['does not cover DA-04 (Tier 2)', { ...PREC_002, conditions: [{ fact: 'city_tier', op: 'eq', value: 2 }] }, 'DOES_NOT_COVER_SOURCE'],
  ['outcome differs from the ruling', { ...PREC_002, outcome: 'FLAG' }, 'DECISION_MISMATCH'],
  ['clause not on the line', { ...PREC_002, modifies_clause: 'EXP-4.4' }, 'CLAUSE_NOT_ON_LINE'],
];
for (const [name, draft, code] of badDrafts) {
  err = expectThrow(() => review('DA-04', overrule, draft), code);
  check(`Bad draft refused, nothing saved: ${name} (${code})`, err === null && precedentTable.length === 1, err || '');
}
const s3 = review('DA-04', overrule, PREC_002);
check('Good draft saved as PREC-002, review logged with it', s3.precedent_id === 'PREC-002' && precedentTable.length === 2 && s3.auto_decision === 'FLAG' && s3.final_decision === 'APPROVE', `${s3.precedent_id}, register size ${precedentTable.length}`);
err = expectThrow(() => review('DA-04', overrule, PREC_002), 'DUPLICATE_PRECEDENT');
check('The same rule twice is refused (DUPLICATE_PRECEDENT)', err === null && precedentTable.length === 2, err || '');

// --- 4. Case B, audited again with the rule in memory ----------------------------------------
console.log('\n4. Audit Case B with the new precedent');
console.log('   (register: PREC-001 for client meals, PREC-002 for Tier 1 hotels)');
const expectB = [['DB-01', 'APPROVE', 'EXP-6.1, PREC-002'], ['DB-02', 'FLAG', 'EXP-6.1'], ['DB-03', 'FLAG', 'EXP-6.1']];
for (const [id, decision, cited] of expectB) {
  const before = audit(demo.find((x) => x.line_id === id));
  const after = audit(demo.find((x) => x.line_id === id), precedentTable);
  check(`${id}: before FLAG, after ${decision} citing ${cited}, not held`,
    before.decision === 'FLAG' && after.decision === decision && after.cited === cited && !after.needs_human,
    `before ${before.decision}, after ${after.decision} [${after.cited}]`);
}

console.log(failures ? `\nFAIL (${failures} check${failures > 1 ? 's' : ''} failed)` : '\nPASS');
process.exit(failures ? 1 : 0);
