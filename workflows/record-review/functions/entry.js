// Join point: the precedent branch may or may not have run.
const p = $ref.prepare.result;
const s = $ref.start;
const precedent = $ref.checkprecedent.result ?? null;
const precedentId = (precedent && precedent.precedent_id) || '';
const now = new Date().toISOString();
return {
  review_id: `REV-${p.line_id}-${now.replace(/[-:.TZ]/g, '').slice(0, 14)}`,
  line_id: p.line_id,
  batch_id: p.batch_id,
  reviewer: String(s.reviewer || ''),
  auto_decision: p.auto_decision,
  final_decision: p.final_decision,
  note: String(s.note || ''),
  precedent_id: precedentId,
  reviewed_at: now,
  precedent,
};
