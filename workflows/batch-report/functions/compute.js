// Batch report: counts, eval accuracy (Wilson 95% lower bound), clause recall,
// false alarms, within-run consistency and agreement with the previous run.
const batchId = $ref.start.batch_id;
const lines = ($ref.loadlines.rows || []).map((r) => r.data);
const truthRows = ($ref.loadtruth.rows || []).map((r) => r.data);
const prevRow = (($ref.loadprevious.rows || [])[0] || {}).data || null;

const parse = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return null; }
};
const clausesOf = (s) => Array.from(new Set(String(s || '').match(/EXP-\d+\.\d+|PREC-\d+/g) || [])).sort();
const SEV = { APPROVE: 0, FLAG: 1, REJECT: 2 };
const wilsonLower = (k, n) => {
  if (!n) return null;
  const z = 1.96, p = k / n;
  const lb = (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return Number(lb.toFixed(3));
};

const audited = lines.filter((l) => l.audit_decision);
const counts = { APPROVE: 0, FLAG: 0, REJECT: 0 };
let needsHuman = 0, unresolvedN = 0, round2 = 0, criticObjected = 0, validatorErrors = 0, severityMismatch = 0;
const decisions = {};
const findingIndex = {}; // key -> { outcome -> [line_id] }
const humanQueue = [];
const approvalGates = {}; // gate -> count of lines held for human sign-off

for (const l of audited) {
  const rec = parse(l.audit_record) || {};
  decisions[l.line_id] = l.audit_decision;
  counts[l.audit_decision] = (counts[l.audit_decision] || 0) + 1;
  // Older records have no human_review: any needs_human there meant "unresolved".
  const hr = rec.human_review || { unresolved: !!rec.needs_human, approval_required: [] };
  const gates = (hr.approval_required || []).map((g) => g.gate);
  if (hr.unresolved) unresolvedN++;
  for (const g of gates) approvalGates[g] = (approvalGates[g] || 0) + 1;
  if (rec.needs_human) { needsHuman++; humanQueue.push({ line_id: l.line_id, unresolved: !!hr.unresolved, approval_required: gates, reason: String(rec.reason || '').slice(0, 300) }); }
  if (rec.rounds === 2) round2++;
  const c1 = rec.critic && rec.critic.round1;
  if (c1 && c1.status !== 'converged') criticObjected++;
  const v = rec.validation || {};
  if ((v.round1 || []).length) validatorErrors++;
  const findings = rec.findings || [];
  if (!hr.unresolved) {
    const maxSev = findings.reduce((m, f) => Math.max(m, SEV[f.outcome] ?? 0), 0);
    if (maxSev !== SEV[l.audit_decision]) severityMismatch++;
  }
  const req = rec.required_findings || [];
  for (const f of findings) {
    const codeMatch = req.find((r) => r.clause === f.clause);
    const key = [f.clause, codeMatch ? codeMatch.condition : 'judgement', f.precedent || ''].join('|');
    findingIndex[key] = findingIndex[key] || {};
    (findingIndex[key][f.outcome] = findingIndex[key][f.outcome] || []).push(l.line_id);
  }
}

// Consistency: one rule (clause + condition + precedent) must always lead to one outcome.
const inconsistencies = [];
for (const [key, byOutcome] of Object.entries(findingIndex)) {
  if (Object.keys(byOutcome).length > 1) inconsistencies.push({ rule: key, outcomes: byOutcome });
}

// Eval against truth (truth is never shown to the auditing agents).
const truth = {};
for (const t of truthRows) truth[t.line_id] = t;
const byCase = {};
let correct = 0, scored = 0, expClauses = 0, foundClauses = 0, falseAlarms = 0, cleanN = 0;
const misses = [];
for (const l of audited) {
  const t = truth[l.line_id];
  if (!t) continue;
  scored++;
  const ok = t.expected_decision === l.audit_decision;
  if (ok) correct++;
  const ct = t.case_type || 'unknown';
  byCase[ct] = byCase[ct] || { n: 0, correct: 0 };
  byCase[ct].n++; if (ok) byCase[ct].correct++;
  const exp = clausesOf(t.expected_clauses), got = clausesOf(l.audit_cited);
  const missing = exp.filter((c) => !got.includes(c));
  expClauses += exp.length; foundClauses += exp.length - missing.length;
  if (ct === 'clean') { cleanN++; if (l.audit_decision !== 'APPROVE') falseAlarms++; }
  if (!ok || missing.length) {
    misses.push({ line_id: l.line_id, case_type: ct, expected: t.expected_decision, got: l.audit_decision, expected_clauses: exp, cited: got, missing_clauses: missing, description: t.description });
  }
}
for (const c of Object.values(byCase)) { c.accuracy = Number((c.correct / c.n).toFixed(3)); c.lower_95 = wilsonLower(c.correct, c.n); }

// Stability against the previous report for this batch.
let previous = null;
if (prevRow) {
  const prevDec = parse(prevRow.decisions) || {};
  const common = Object.keys(decisions).filter((id) => prevDec[id]);
  const changed = common.filter((id) => prevDec[id] !== decisions[id]).map((id) => ({ line_id: id, before: prevDec[id], now: decisions[id] }));
  previous = { report_id: prevRow.report_id, compared: common.length, agreement: common.length ? Number(((common.length - changed.length) / common.length).toFixed(3)) : null, agreement_lower_95: wilsonLower(common.length - changed.length, common.length), changed };
}

const metrics = {
  batch_id: batchId,
  lines: lines.length,
  audited: audited.length,
  not_audited: lines.filter((l) => !l.audit_decision).map((l) => l.line_id),
  decisions: counts,
  needs_human: needsHuman,
  needs_human_unresolved: unresolvedN,
  approval_required_by_gate: approvalGates,
  human_queue: humanQueue,
  critic_objected_round1: criticObjected,
  went_to_round2: round2,
  validator_errors_round1: validatorErrors,
  decision_not_most_severe_finding: severityMismatch,
  eval: scored ? {
    scored,
    accuracy: Number((correct / scored).toFixed(3)),
    accuracy_lower_95: wilsonLower(correct, scored),
    by_case_type: byCase,
    clause_recall: expClauses ? Number((foundClauses / expClauses).toFixed(3)) : null,
    false_alarms_on_clean: falseAlarms,
    clean_lines: cleanN,
    misses,
  } : null,
  consistency: { rules_seen: Object.keys(findingIndex).length, inconsistent_rules: inconsistencies.length },
  previous_run: previous,
};
const now = new Date().toISOString();
return {
  report_id: `RPT-${batchId}-${now.replace(/[-:.TZ]/g, '').slice(0, 14)}`,
  batch_id: batchId,
  created_at: now,
  metrics,
  decisions,
  inconsistencies,
};
