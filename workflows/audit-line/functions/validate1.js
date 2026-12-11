// Validate Round 1 (deterministic, no AI): the proposal must cite every code finding with the
// same outcome, cite only clauses that exist, use outcomes the decision matrix allows, apply only
// active precedents, and take the most severe outcome as the decision (EXP-1.3, EXP-1.4).
const pc = $ref.policychecks.result;
const out = $ref.classifyline || {};
const policy = String(pc.policy_text || '');
const SEV = { APPROVE: 0, FLAG: 1, REJECT: 2 };
const clauseIds = new Set([...policy.matchAll(/\*\*(EXP-\d+\.\d+)\b/g)].map((m) => m[1]));
const allowed = {};
const matrixStart = policy.indexOf('Decision matrix');
for (const m of policy.slice(matrixStart).matchAll(/^\|\s*(EXP-\d+\.\d+)\s*\|[^|\n]*\|\s*(APPROVE|FLAG|REJECT)/gm)) {
  (allowed[m[1]] = allowed[m[1]] || new Set()).add(m[2]);
}
const active = new Set((pc.active_precedents || []).map((p) => p.precedent_id));
const findings = Array.isArray(out.findings) ? out.findings : [];
const applied = Array.isArray(out.precedents_applied) ? out.precedents_applied : [];
const errors = [];

if (!clauseIds.size) errors.push('POLICY_UNREADABLE: no clause IDs found in the policy text');
if (!['APPROVE', 'FLAG', 'REJECT'].includes(out.decision)) errors.push(`BAD_DECISION: "${out.decision}" is not APPROVE, FLAG or REJECT`);
for (const f of findings) {
  if (!clauseIds.has(f.clause)) errors.push(`UNKNOWN_CLAUSE: ${f.clause} does not exist in the policy`);
  else if (!f.precedent && allowed[f.clause] && !allowed[f.clause].has(f.outcome)) errors.push(`OUTCOME_NOT_IN_MATRIX: ${f.clause} cannot be ${f.outcome} (matrix allows ${[...allowed[f.clause]].join('/')})`);
  if (f.precedent && !active.has(f.precedent)) errors.push(`UNKNOWN_PRECEDENT: ${f.precedent} is not an active precedent`);
}
for (const p of applied) if (!active.has(p)) errors.push(`UNKNOWN_PRECEDENT: ${p} is not an active precedent`);
for (const r of pc.required_findings || []) {
  const hit = findings.find((f) => f.clause === r.clause && f.outcome === r.outcome);
  if (!hit) errors.push(`MISSING_REQUIRED: code found ${r.clause} -> ${r.outcome} (${r.evidence}); it must be cited with that outcome`);
  if (r.precedent && !applied.includes(r.precedent)) errors.push(`PRECEDENT_NOT_CITED: ${r.precedent} changed ${r.clause} to ${r.outcome}; cite it in precedents_applied`);
}
const fromFindings = findings.reduce((m, f) => (SEV[f.outcome] > SEV[m] ? f.outcome : m), 'APPROVE');
if (SEV[out.decision] !== undefined && out.decision !== fromFindings) errors.push(`DECISION_NOT_MOST_SEVERE: decision ${out.decision} but the most severe finding is ${fromFindings} (EXP-1.3)`);
if (SEV[out.decision] !== undefined && SEV[out.decision] < SEV[pc.code_decision]) errors.push(`DECISION_BELOW_CODE: code checks require at least ${pc.code_decision}`);

return { valid: errors.length === 0, errors, decision_from_findings: fromFindings, matrix_clauses: Object.keys(allowed).length };
