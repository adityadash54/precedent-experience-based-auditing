// Finalize (deterministic, no AI): code routes, the critic has the last word. A line is decided
// only when code validation passes AND the critic converges; otherwise it goes to a human (FLAG,
// or REJECT when the code checks alone already require it).
const pc = $ref.policychecks.result;
const SEV = { APPROVE: 0, FLAG: 1, REJECT: 2 };
const maxSev = (...xs) => xs.filter(Boolean).reduce((m, o) => (SEV[o] > SEV[m] ? o : m), 'APPROVE');
const out1 = $ref.classifyline || null, v1 = ($ref.validateround1 || {}).result || null, c1 = $ref.criticround1 || null;
const out2 = $ref.reviseline || null, v2 = ($ref.validateround2 || {}).result || null, c2 = $ref.criticround2 || null;
const ran2 = !!(out2 && out2.decision);
let chosen = null, round = 1, needsHuman = false;
if (v1 && v1.valid && c1 && c1.status === 'converged') { chosen = out1; round = 1; }
else if (ran2 && v2 && v2.valid && c2 && c2.status === 'converged') { chosen = out2; round = 2; }
else { needsHuman = true; round = ran2 ? 2 : 1; chosen = ran2 && v2 && v2.valid ? out2 : (v1 && v1.valid ? out1 : null); }
const findings = chosen ? chosen.findings : pc.required_findings.map((f) => ({ clause: f.clause, outcome: f.outcome, basis: 'code', evidence: f.evidence, precedent: f.precedent || '' }));
const precedents = chosen ? (chosen.precedents_applied || []) : [...new Set(pc.required_findings.map((f) => f.precedent).filter(Boolean))];
const decision = needsHuman ? maxSev('FLAG', pc.code_decision, chosen && chosen.decision === 'REJECT' ? 'REJECT' : null) : chosen.decision;
const lastCritic = ran2 ? c2 : c1;
const clauses = [...new Set(findings.map((f) => f.clause))].sort();
return {
  line_id: pc.facts.line_id, batch_id: pc.facts.batch_id, team: pc.facts.team,
  decision, needs_human: needsHuman, rounds: round,
  cited: [...clauses, ...precedents].join(', '),
  findings, precedents_applied: precedents,
  reason: needsHuman ? `Needs human review: ${(lastCritic && (lastCritic.question_for_human || (lastCritic.objections || []).join(' | '))) || ((ran2 ? v2 : v1) || { errors: [] }).errors.join(' | ')}` : chosen.reason,
  critic: { round1: c1 ? { status: c1.status, objections: c1.objections || [] } : null, round2: ran2 && c2 ? { status: c2.status, objections: c2.objections || [] } : null },
  validation: { round1: v1 ? v1.errors : null, round2: ran2 && v2 ? v2.errors : null },
  required_findings: pc.required_findings, code_decision: pc.code_decision, precedent_checks: pc.precedent_checks,
  facts: pc.facts,
  audited_at: new Date().toISOString(),
};
