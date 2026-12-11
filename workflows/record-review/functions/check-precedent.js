// Code check of the drafted precedent before it is stored (EXP-10). Any failure stops the save.
const p = $ref.prepare.result;
const d = {
  modifies_clause: $ref.draftprecedent.modifies_clause,
  rule_text: $ref.draftprecedent.rule_text,
  conditions: $ref.draftprecedent.conditions,
  outcome: $ref.draftprecedent.outcome,
  scope: $ref.draftprecedent.scope,
};
const errors = [];
const OPS = {
  eq: (a, b) => a === b, neq: (a, b) => a !== b, gt: (a, b) => a > b, gte: (a, b) => a >= b,
  lt: (a, b) => a < b, lte: (a, b) => a <= b, in: (a, b) => Array.isArray(b) && b.includes(a),
};
if (!p.clause_ids.includes(d.modifies_clause)) errors.push(`UNKNOWN_CLAUSE: ${d.modifies_clause}`);
if (!p.findings.some((f) => f.clause === d.modifies_clause)) errors.push(`CLAUSE_NOT_ON_LINE: ${d.modifies_clause} did not fire on ${p.line_id}; a precedent must modify a clause the reviewed line triggered`);
if (!['APPROVE', 'FLAG', 'REJECT'].includes(d.outcome)) errors.push(`BAD_OUTCOME: ${d.outcome}`);
const scopeOk = d.scope === 'all' || d.scope === p.team || d.scope === p.batch_id;
if (!scopeOk) errors.push(`BAD_SCOPE: ${d.scope} (use all, ${p.team} or ${p.batch_id})`);
const conds = (d.conditions || []).map((c) => ({ fact: c.fact, op: c.op, value: c.value }));
if (!conds.length) errors.push('NO_CONDITIONS: a precedent needs at least one machine-checkable condition');
const known = Object.prototype.hasOwnProperty;
const checks = conds.map((c) => {
  if (p.banned_facts.includes(c.fact)) errors.push(`IDENTITY_FACT: ${c.fact} would tie the precedent to one line or team; use scope instead`);
  if (!known.call(p.facts, c.fact)) errors.push(`UNKNOWN_FACT: ${c.fact}`);
  if (!OPS[c.op]) errors.push(`UNKNOWN_OP: ${c.op}`);
  if (c.fact === 'amount' && c.op === 'eq') errors.push('TOO_NARROW: amount eq matches one line only');
  const actual = p.facts[c.fact];
  if (c.op !== 'in' && actual !== null && actual !== undefined && typeof c.value !== typeof actual) errors.push(`TYPE_MISMATCH: ${c.fact} is ${typeof actual} on this line but the condition value is ${typeof c.value}`);
  const ok = known.call(p.facts, c.fact) && OPS[c.op] ? OPS[c.op](actual, c.value) : false;
  return { ...c, actual, ok };
});
if (checks.some((c) => !c.ok)) errors.push(`DOES_NOT_COVER_SOURCE: the conditions are not all true on ${p.line_id}: ${JSON.stringify(checks.filter((c) => !c.ok))}`);
// With the precedent applied, the line must come out at the reviewer's decision.
const SEV = { APPROVE: 0, FLAG: 1, REJECT: 2 };
const after = p.findings.map((f) => (f.clause === d.modifies_clause ? d.outcome : f.outcome));
const decisionAfter = ['APPROVE', 'FLAG', 'REJECT'][after.reduce((m, o) => Math.max(m, SEV[o] ?? 0), 0)];
if (decisionAfter !== p.final_decision) errors.push(`DECISION_MISMATCH: with this precedent the line would be ${decisionAfter}, but the reviewer decided ${p.final_decision}`);
if (p.existing_precedents.some((e) => e.modifies_clause === d.modifies_clause && e.rule_text === d.rule_text)) errors.push('DUPLICATE_PRECEDENT');
if (errors.length) throw new Error(`PRECEDENT_REJECTED: ${errors.join(' | ')}`);
return {
  precedent_id: p.next_precedent_id,
  modifies_clause: d.modifies_clause,
  rule_text: d.rule_text,
  conditions: { all: conds },
  outcome: d.outcome,
  scope: d.scope,
  effective_date: p.today,
  status: 'active',
  source_line_id: p.line_id,
  checks,
};
