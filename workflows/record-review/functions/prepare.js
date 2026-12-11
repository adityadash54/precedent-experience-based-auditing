// Load the audited line and build what the reviewer step and the precedent drafter need.
const s = $ref.start;
const row = (($ref.loadline.rows || [])[0] || {}).data;
if (!row) throw new Error(`LINE_NOT_FOUND: ${s.line_id}`);
const parse = (v) => { if (v == null || v === '') return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const rec = parse(row.audit_record);
if (!rec || !rec.facts) throw new Error(`NOT_AUDITED: ${s.line_id} has no audit record yet; audit it before recording a review`);
const finalDecision = String(s.final_decision || '').trim().toUpperCase();
if (!['APPROVE', 'FLAG', 'REJECT'].includes(finalDecision)) throw new Error(`BAD_DECISION: final_decision must be APPROVE, FLAG or REJECT (got "${s.final_decision}")`);
const policy = String((($ref.loadpolicy || {}).contents || [])[0] || '');
const clauseIds = [...new Set([...policy.matchAll(/\*\*(EXP-\d+\.\d+)\b/g)].map((m) => m[1]))];
if (!clauseIds.length) throw new Error('POLICY_UNREADABLE: no clause IDs found in the policy text');
// Facts a precedent may test. Identity facts are excluded so a precedent generalises beyond one line.
const BANNED = ['line_id', 'batch_id', 'team', 'receipt_fingerprint', 'duplicate_of', 'receipt_date', 'duplicate_basis', 'split_candidate', 'exception_ref', 'pre_approval_ref', 'approval_ref', 'city'];
const vocabulary = Object.entries(rec.facts)
  .filter(([k, v]) => !BANNED.includes(k) && (v === null || ['string', 'number', 'boolean'].includes(typeof v)))
  .map(([k, v]) => ({ fact: k, type: v === null ? 'null on this line' : typeof v, value_on_this_line: v }));
const precedents = ($ref.loadprecedents.rows || []).map((r) => r.data);
const maxN = precedents.reduce((m, p) => Math.max(m, Number((String(p.precedent_id || '').match(/PREC-(\d+)/) || [])[1] || 0)), 0);
return {
  line_id: row.line_id,
  batch_id: row.batch_id,
  team: row.team,
  auto_decision: row.audit_decision || rec.decision || '',
  final_decision: finalDecision,
  create: s.create_precedent === true || String(s.create_precedent).toLowerCase() === 'true',
  facts: rec.facts,
  findings: (rec.findings || []).map((f) => ({ clause: f.clause, outcome: f.outcome, basis: f.basis, evidence: f.evidence, precedent: f.precedent || '' })),
  vocabulary,
  banned_facts: BANNED,
  clause_ids: clauseIds,
  existing_precedents: precedents.filter((p) => p.status === 'active').map((p) => ({ precedent_id: p.precedent_id, modifies_clause: p.modifies_clause, rule_text: p.rule_text, outcome: p.outcome, scope: p.scope })),
  next_precedent_id: `PREC-${String(maxN + 1).padStart(3, '0')}`,
  today: new Date().toISOString().slice(0, 10),
};
