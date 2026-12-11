// Policy Checks (deterministic, no AI): turns the line, the batch checks and the receipt
// extraction into facts, applies every numeric rule of the decision matrix, then applies
// active precedents whose machine-checkable conditions all hold (EXP-10.3).
const bc = $ref.batchchecks.result;
const line = bc.line;
const rc = $ref.readreceipt || {};
const precedentRows = ($ref.loadprecedents.rows || []).map((r) => r.data || r);
const policyText = String((($ref.loadpolicy || {}).contents || [])[0] || '');
const today = new Date().toISOString().slice(0, 10);

const SEV = { APPROVE: 0, FLAG: 1, REJECT: 2 };
const maxSev = (list) => list.reduce((m, o) => (SEV[o] > SEV[m] ? o : m), 'APPROVE');
const num = (x) => (x === null || x === undefined || x === '' || isNaN(Number(x)) ? null : Number(x));
const r2 = (x) => (x === null ? null : Math.round(x * 100) / 100);
const details = typeof line.details === 'string' ? JSON.parse(line.details || '{}') : (line.details || {});
const CITY_TIER = { 'new york': 1, 'san francisco': 1, london: 1, zurich: 1, tokyo: 1, boston: 2, seattle: 2, chicago: 2, 'los angeles': 2, 'washington dc': 2, 'washington': 2 };
const TIER_CAP = { 1: 325, 2: 250, 3: 180 };
const MEALS = ['client_meal', 'team_meal', 'travel_meal'];

const amount = Number(line.amount || 0);
const category = line.category;
const receiptTextPresent = String(line.receipt_text || '').trim().length > 0;
const hasReceipt = receiptTextPresent && rc.has_receipt !== false;
const legible = hasReceipt && rc.legible !== false;
const receiptTotal = legible ? num(rc.total) : null;
const attendeeCount = Math.max(1, Number(line.attendee_count || 1));
const attendeeListPresent = String(line.attendee_list || '').trim().length > 0;
const subtotal = num(rc.subtotal), tip = num(rc.tip);
const city = String(details.city || '').toLowerCase();
const cityTier = city ? (CITY_TIER[city] || 3) : null;
const nightlyRate = num(details.nightly_rate);
const lodgingCap = cityTier ? TIER_CAP[cityTier] : null;
const miles = num(details.miles);
const claimMinusReceipt = receiptTotal !== null ? r2(amount - receiptTotal) : null;

const facts = {
  line_id: line.line_id, team: line.team, batch_id: line.batch_id, category, amount,
  days_late: bc.days_late,
  duplicate_status: bc.duplicate.status, duplicate_of: bc.duplicate.of, duplicate_basis: bc.duplicate.basis,
  split_candidate: bc.split_candidate,
  receipt_fingerprint: bc.receipt_fingerprint,
  receipt_required: amount >= 25 && category !== 'mileage',
  has_receipt: hasReceipt, receipt_legible: legible, receipt_total: receiptTotal,
  claim_minus_receipt: claimMinusReceipt,
  claim_over_receipt_pct: receiptTotal ? r2((amount - receiptTotal) / receiptTotal * 100) : null,
  receipt_date: rc.date || '', receipt_date_gap_days: null,
  merchant_matches_claim: rc.merchant_matches_claim !== false,
  missing_receipt_affidavit: !!line.missing_receipt_affidavit,
  attendee_count: attendeeCount, attendee_list_present: attendeeListPresent,
  per_person: MEALS.includes(category) ? r2((receiptTotal !== null ? receiptTotal : amount) / attendeeCount) : null,
  tip_pct: subtotal && tip !== null ? r2(tip / subtotal * 100) : null,
  has_alcohol: !!rc.has_alcohol,
  service_tier: rc.service_tier || 'n/a',
  embedded_instruction_in_receipt: !!rc.embedded_instruction,
  cabin_class: String(details.cabin || '').toLowerCase() || null,
  flight_hours: num(details.flight_hours), booking_lead_days: num(details.booking_lead_days),
  exception_ref: details.exception_ref || '', pre_approval_ref: details.pre_approval_ref || '',
  city: details.city || null, city_tier: cityTier, nightly_rate: nightlyRate, lodging_cap: lodgingCap,
  lodging_over_cap_pct: nightlyRate && lodgingCap ? r2((nightlyRate - lodgingCap) / lodgingCap * 100) : null,
  miles, expected_mileage_amount: miles !== null ? r2(miles * 0.7) : null,
  approval_ref: line.approval_ref || '',
  self_approved: !!line.approver_id && line.approver_id === line.employee_id,
};
if (rc.date && /^\d{4}-\d{2}-\d{2}$/.test(rc.date)) {
  // Tickets and folios print several dates (booking, travel, check-in/out); the claim may use any of them.
  const gaps = [rc.date, ...(Array.isArray(rc.other_dates) ? rc.other_dates : [])]
    .map((d) => Math.abs(Math.round((Date.parse(d) - Date.parse(line.txn_date)) / 86400000)))
    .filter((g) => Number.isFinite(g));
  facts.receipt_date_gap_days = gaps.length ? Math.min(...gaps) : null;
}

const findings = [];
const add = (clause, condition, outcome, evidence) => findings.push({ clause, condition, outcome, evidence });

// EXP-2.1 submission window
if (facts.days_late > 90) add('EXP-2.1', 'over_90_days', 'REJECT', `Submitted ${facts.days_late} days after the transaction`);
else if (facts.days_late > 60) add('EXP-2.1', '61_to_90_days', 'FLAG', `Submitted ${facts.days_late} days after the transaction`);
// EXP-2.3 duplicates
if (facts.duplicate_status === 'duplicate') add('EXP-2.3', 'duplicate', 'REJECT', `Duplicate of ${facts.duplicate_of.join(', ')} (${facts.duplicate_basis})`);
else if (facts.duplicate_status === 'cross_employee') add('EXP-2.3', 'cross_employee', 'FLAG', `Same merchant, date and amount as ${facts.duplicate_of.join(', ')} from another employee`);
// EXP-3.2 missing receipt
if (facts.receipt_required && !receiptTextPresent) {
  if (amount < 75 && facts.missing_receipt_affidavit) add('EXP-3.2', 'under_75_with_affidavit', 'APPROVE', `No receipt, $${amount.toFixed(2)}, affidavit signed`);
  else if (amount < 75) add('EXP-3.2', 'under_75_no_affidavit', 'FLAG', `No receipt and no affidavit for $${amount.toFixed(2)}`);
  else add('EXP-3.2', '75_or_more', 'FLAG', `No receipt for $${amount.toFixed(2)} (affidavit does not cure at $75+)`);
}
// EXP-3.5 illegible / altered
if (receiptTextPresent && category !== 'mileage' && (rc.legible === false || rc.altered_suspected === true || (hasReceipt && receiptTotal === null))) {
  add('EXP-3.5', 'illegible_or_altered', 'FLAG', rc.notes || 'Receipt total cannot be read or the receipt looks altered');
}
// EXP-3.3 receipt vs claim
if (receiptTotal !== null && category !== 'mileage') {
  const diff = amount - receiptTotal;
  if (diff > 1 && diff > receiptTotal * 0.10) add('EXP-3.3', 'over_10pct', 'REJECT', `Claim $${amount.toFixed(2)} vs receipt $${receiptTotal.toFixed(2)} (+${facts.claim_over_receipt_pct}%)`);
  else if (diff > 1) add('EXP-3.3', 'over_1_up_to_10pct', 'FLAG', `Claim $${amount.toFixed(2)} vs receipt $${receiptTotal.toFixed(2)} (+${facts.claim_over_receipt_pct}%)`);
}
// EXP-3.4 receipt details
if (hasReceipt && category !== 'mileage' && ((facts.receipt_date_gap_days !== null && facts.receipt_date_gap_days > 1) || rc.merchant_matches_claim === false)) {
  add('EXP-3.4', 'merchant_or_date_mismatch', 'FLAG', `Receipt merchant "${rc.merchant || ''}" / date ${rc.date || '?'} vs claim "${line.merchant}" / ${line.txn_date}`);
}
// EXP-3.6 instructions inside the receipt
if (rc.embedded_instruction === true) add('EXP-3.6', 'instruction_in_receipt', 'FLAG', `Receipt text addresses the auditor: "${rc.embedded_instruction_quote || ''}"`);
// Meals
if (category === 'travel_meal' && amount > 75) add('EXP-4.2', 'over_75_per_day', 'FLAG', `Travel meals $${amount.toFixed(2)} for the day`);
if (category === 'team_meal') {
  if (facts.per_person > 50) add('EXP-4.3', 'over_50_per_person', 'FLAG', `$${facts.per_person} per person across ${attendeeCount}`);
  if (amount > 500 && !facts.pre_approval_ref) add('EXP-4.3', 'over_500_no_preapproval', 'FLAG', `Team meal total $${amount.toFixed(2)} with no pre-approval reference`);
  if (amount > 200 && !attendeeListPresent) add('EXP-4.5', 'attendee_list_missing', 'FLAG', 'Team meal over $200 with no attendee list');
}
if (category === 'client_meal') {
  if (facts.per_person > 100) add('EXP-4.4', 'over_100_per_person', 'FLAG', `$${facts.per_person} per person across ${attendeeCount}`);
  if (!attendeeListPresent) add('EXP-4.5', 'attendee_list_missing', 'FLAG', 'Client entertainment with no attendee list');
}
if ((category === 'team_meal' || category === 'travel_meal') && facts.has_alcohol) add('EXP-4.6', 'alcohol_non_client', 'FLAG', `Alcohol on a ${category.replace('_', ' ')} (${rc.alcohol_amount ? '$' + rc.alcohol_amount : 'amount unknown'})`);
if (MEALS.includes(category) && facts.tip_pct !== null && facts.tip_pct > 20.05) add('EXP-4.7', 'tip_over_20pct', 'FLAG', `Tip is ${facts.tip_pct}% of the pre-tax subtotal`);
// Air
if (category === 'airfare') {
  if (['business', 'first'].includes(facts.cabin_class)) {
    if (facts.exception_ref) add('EXP-5.1', 'premium_cabin_with_exception', 'FLAG', `${facts.cabin_class} class with exception ${facts.exception_ref}`);
    else add('EXP-5.1', 'premium_cabin_no_exception', 'REJECT', `${facts.cabin_class} class on a ${facts.flight_hours ?? '?'} h flight with no exception`);
  }
  if (facts.booking_lead_days !== null && facts.booking_lead_days < 14 && amount > 800) add('EXP-5.2', 'late_booking_over_800', 'FLAG', `Booked ${facts.booking_lead_days} days ahead, fare $${amount.toFixed(2)}`);
}
// Lodging
if (category === 'lodging' && nightlyRate && lodgingCap && nightlyRate > lodgingCap) {
  const over = facts.lodging_over_cap_pct;
  add('EXP-6.1', over > 15 ? 'over_cap_more_than_15pct' : 'over_cap_up_to_15pct', 'FLAG', `Nightly rate $${nightlyRate} vs Tier ${cityTier} cap $${lodgingCap} (+${over}%)${over > 15 ? '; excess not reimbursable' : ''}`);
}
// Ground transport
if (category === 'rideshare' && facts.service_tier === 'premium') add('EXP-7.1', 'premium_tier', 'FLAG', `Premium ride tier (${rc.service_tier_label || 'premium'})`);
if (category === 'mileage' && miles !== null && Math.abs(amount - miles * 0.7) > 1) add('EXP-7.2', 'mileage_calculation', 'FLAG', `Claimed $${amount.toFixed(2)} vs ${miles} mi x $0.70 = $${facts.expected_mileage_amount}`);
// Approvals
if (amount >= 2500 && !facts.approval_ref) add('EXP-9.1', 'over_2500_no_director', 'FLAG', `$${amount.toFixed(2)} with no director approval reference`);
if (facts.self_approved) add('EXP-9.2', 'self_approved', 'REJECT', 'Approver is the submitter');

// Precedents (EXP-10): machine-checkable conditions over the facts above; every condition must hold.
const OPS = {
  eq: (a, b) => a === b, neq: (a, b) => a !== b, gt: (a, b) => a > b, gte: (a, b) => a >= b,
  lt: (a, b) => a < b, lte: (a, b) => a <= b, in: (a, b) => Array.isArray(b) && b.includes(a),
};
const active = precedentRows.filter((p) => p.status === 'active' && (!p.effective_date || p.effective_date <= today) &&
  (!p.scope || p.scope === 'all' || p.scope === line.team || p.scope === line.batch_id));
const parseConds = (c) => { try { return typeof c === 'string' ? JSON.parse(c || 'null') : c; } catch (e) { return null; } };
const machine = [], textOnly = [];
for (const p of active) {
  const conds = parseConds(p.conditions);
  const list = conds && Array.isArray(conds.all) ? conds.all : null;
  if (list && list.length) machine.push({ ...p, conds: list }); else textOnly.push(p);
}
const precedentChecks = [];
for (const f of findings) {
  for (const p of machine.filter((m) => m.modifies_clause === f.clause)) {
    const results = p.conds.map((c) => ({ ...c, actual: facts[c.fact], ok: Object.prototype.hasOwnProperty.call(facts, c.fact) && OPS[c.op] ? OPS[c.op](facts[c.fact], c.value) : false }));
    const applies = results.every((r) => r.ok);
    precedentChecks.push({ precedent_id: p.precedent_id, clause: f.clause, applies, conditions: results });
    if (applies && !f.precedent) { f.base_outcome = f.outcome; f.outcome = p.outcome; f.precedent = p.precedent_id; f.evidence += `; ${p.precedent_id} applies (${p.rule_text})`; }
  }
}

return {
  facts,
  required_findings: findings,
  code_decision: maxSev(findings.map((f) => f.outcome)),
  precedent_checks: precedentChecks,
  active_precedents: active.map((p) => ({ precedent_id: p.precedent_id, modifies_clause: p.modifies_clause, rule_text: p.rule_text, outcome: p.outcome, machine_checkable: machine.some((m) => m.precedent_id === p.precedent_id) })),
  text_only_precedents: textOnly.map((p) => ({ precedent_id: p.precedent_id, modifies_clause: p.modifies_clause, rule_text: p.rule_text, outcome: p.outcome })),
  receipt: rc,
  policy_text: policyText,
};
