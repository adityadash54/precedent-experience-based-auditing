// Finalize (deterministic, no AI): code routes, the critic has the last word. A line is decided
// only when code validation passes AND the critic converges; otherwise it goes to a human (FLAG,
// or REJECT when the code checks alone already require it).
// Approval gates: some lines always need human sign-off, whatever the auditor decided. The
// auditor's decision is kept as the proposal and the line is held (needs_human) until a human
// signs off. Gates: high_value (amount >= $2,500, the EXP-9.1 line-item threshold) and
// prompt_injection (the receipt reader saw an embedded instruction, or EXP-3.6 is cited).
const HIGH_VALUE_THRESHOLD = 2500;
const pc = $ref.policychecks.result;
const SEV = { APPROVE: 0, FLAG: 1, REJECT: 2 };
const maxSev = (...xs) => xs.filter(Boolean).reduce((m, o) => (SEV[o] > SEV[m] ? o : m), 'APPROVE');
const out1 = $ref.classifyline || null, v1 = ($ref.validateround1 || {}).result || null, c1 = $ref.criticround1 || null;
const out2 = $ref.reviseline || null, v2 = ($ref.validateround2 || {}).result || null, c2 = $ref.criticround2 || null;
const ran2 = !!(out2 && out2.decision);
let chosen = null, round = 1, unresolved = false;
if (v1 && v1.valid && c1 && c1.status === 'converged') { chosen = out1; round = 1; }
else if (ran2 && v2 && v2.valid && c2 && c2.status === 'converged') { chosen = out2; round = 2; }
else { unresolved = true; round = ran2 ? 2 : 1; chosen = ran2 && v2 && v2.valid ? out2 : (v1 && v1.valid ? out1 : null); }
const findings = chosen ? chosen.findings : pc.required_findings.map((f) => ({ clause: f.clause, outcome: f.outcome, basis: 'code', evidence: f.evidence, precedent: f.precedent || '' }));
const precedents = chosen ? (chosen.precedents_applied || []) : [...new Set(pc.required_findings.map((f) => f.precedent).filter(Boolean))];
const decision = unresolved ? maxSev('FLAG', pc.code_decision, chosen && chosen.decision === 'REJECT' ? 'REJECT' : null) : chosen.decision;
const lastCritic = ran2 ? c2 : c1;
const clauses = [...new Set(findings.map((f) => f.clause))].sort();

const approvalRequired = [];
if (Number(pc.facts.amount) >= HIGH_VALUE_THRESHOLD) {
  approvalRequired.push({ gate: 'high_value', reason: `$${Number(pc.facts.amount).toFixed(2)} is at or above the $${HIGH_VALUE_THRESHOLD} sign-off threshold` });
}
const injectionCited = findings.some((f) => f.clause === 'EXP-3.6') || pc.required_findings.some((f) => f.clause === 'EXP-3.6');
if (pc.facts.embedded_instruction_in_receipt || injectionCited) {
  approvalRequired.push({ gate: 'prompt_injection', reason: 'Instructions aimed at the auditor were found in the receipt or description (EXP-3.6)' });
}
const needsHuman = unresolved || approvalRequired.length > 0;
const gateText = approvalRequired.map((g) => `${g.gate}: ${g.reason}`).join('; ');
const unresolvedText = unresolved ? `Needs human review: ${(lastCritic && (lastCritic.question_for_human || (lastCritic.objections || []).join(' | '))) || ((ran2 ? v2 : v1) || { errors: [] }).errors.join(' | ')}` : '';
const reason = unresolved
  ? (gateText ? `${unresolvedText} | Approval required (${gateText})` : unresolvedText)
  : (gateText ? `Approval required (${gateText}). Proposed ${decision}: ${chosen.reason}` : chosen.reason);

return {
  line_id: pc.facts.line_id, batch_id: pc.facts.batch_id, team: pc.facts.team,
  decision, needs_human: needsHuman, rounds: round,
  human_review: { unresolved, approval_required: approvalRequired },
  cited: [...clauses, ...precedents].join(', '),
  findings, precedents_applied: precedents,
  reason,
  critic: { round1: c1 ? { status: c1.status, objections: c1.objections || [] } : null, round2: ran2 && c2 ? { status: c2.status, objections: c2.objections || [] } : null },
  validation: { round1: v1 ? v1.errors : null, round2: ran2 && v2 ? v2.errors : null },
  required_findings: pc.required_findings, code_decision: pc.code_decision, precedent_checks: pc.precedent_checks,
  facts: pc.facts,
  audited_at: new Date().toISOString(),
};
