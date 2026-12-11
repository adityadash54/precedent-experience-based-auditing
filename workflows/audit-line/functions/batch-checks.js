// Batch Checks (deterministic, no AI): finds this line, fingerprints every receipt in the table,
// and checks duplicates, shared bills, split purchases and submission lateness across all lines.
const lineId = String($ref.start.line_id || '').trim();
const rows = ($ref.loadlines.rows || []).map((r) => r.data || r);
const line = rows.find((r) => r.line_id === lineId);
if (!line) throw new Error('Expense line not found: ' + lineId);

function sha256(ascii) {
  function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
  const maxWord = Math.pow(2, 32); let result = ''; const words = []; const bitLen = ascii.length * 8;
  const hash = []; const k = []; let primeCounter = 0; const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    if (j >> 8) return '';
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (bitLen / maxWord) | 0;
  words[words.length] = bitLen;
  let h = hash.slice(0, 8);
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, (j += 16)); const old = h;
    h = h.slice(0, 8);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2]; const a = h[0], e = h[4];
      const temp1 = h[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & h[5]) ^ (~e & h[6])) + k[i] +
        (w[i] = i < 16 ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
      const temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & h[1]) ^ (a & h[2]) ^ (h[1] & h[2]));
      h = [(temp1 + temp2) | 0].concat(h); h[4] = (h[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) h[i] = (h[i] + old[i]) | 0;
  }
  for (let i = 0; i < 8; i++) for (let j = 3; j + 1; j--) { const b = (h[i] >> (j * 8)) & 255; result += (b < 16 ? '0' : '') + b.toString(16); }
  return result;
}
const toAscii = (s) => unescape(encodeURIComponent(s));
const normText = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const normMerchant = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const fingerprint = (r) => (r.category !== 'mileage' && normText(r.receipt_text)) ? sha256(toAscii(normText(r.receipt_text))) : '';
const money = (x) => Number(x || 0).toFixed(2);
const order = (a, b) => String(a.submitted_date || '').localeCompare(String(b.submitted_date || '')) || String(a.line_id).localeCompare(String(b.line_id));
const fieldKey = (r) => [r.employee_id, normMerchant(r.merchant), r.txn_date, money(r.amount)].join('|');
const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

const myPrint = fingerprint(line);
const others = rows.filter((r) => r.line_id !== lineId);
const earlier = others.filter((r) => order(r, line) < 0);

const sameFields = earlier.filter((r) => fieldKey(r) === fieldKey(line)).map((r) => r.line_id);
const sameReceipt = myPrint ? earlier.filter((r) => fingerprint(r) === myPrint).map((r) => r.line_id) : [];
const laterCopies = others.filter((r) => order(r, line) > 0 && (fieldKey(r) === fieldKey(line) || (myPrint && fingerprint(r) === myPrint))).map((r) => r.line_id);
const sharedBill = others.filter((r) => r.employee_id !== line.employee_id && normMerchant(r.merchant) === normMerchant(line.merchant) &&
  r.txn_date === line.txn_date && money(r.amount) === money(line.amount) && !(myPrint && fingerprint(r) === myPrint)).map((r) => r.line_id);

let duplicate = { status: 'none', of: [], basis: '' };
if (sameFields.length || sameReceipt.length) {
  duplicate = { status: 'duplicate', of: [...new Set([...sameFields, ...sameReceipt])], basis: sameReceipt.length && !sameFields.length ? 'receipt_fingerprint' : (sameReceipt.length ? 'fields_and_receipt_fingerprint' : 'fields') };
} else if (sharedBill.length) {
  duplicate = { status: 'cross_employee', of: sharedBill, basis: 'same merchant, date and amount from a different employee' };
}

// Split purchases: same employee, merchant and day; every line under a limit, together over it.
const THRESHOLDS = [{ limit: 2500, clause: 'EXP-9.1' }, { limit: 500, clause: 'EXP-4.3', category: 'team_meal' }];
const sameDay = others.filter((r) => r.employee_id === line.employee_id && normMerchant(r.merchant) === normMerchant(line.merchant) && r.txn_date === line.txn_date && fieldKey(r) !== fieldKey(line));
let split_candidate = null;
for (const t of THRESHOLDS) {
  if (t.category && line.category !== t.category) continue;
  const group = [line, ...sameDay].filter((r) => Number(r.amount) < t.limit);
  const combined = group.reduce((s, r) => s + Number(r.amount || 0), 0);
  if (group.length >= 2 && Number(line.amount) < t.limit && combined >= t.limit) {
    split_candidate = { lines: group.map((r) => ({ line_id: r.line_id, employee_id: r.employee_id, merchant: r.merchant, txn_date: r.txn_date, amount: r.amount, business_purpose: r.business_purpose })), combined: Number(combined.toFixed(2)), limit: t.limit, limit_clause: t.clause, note: 'Same employee, same merchant, same day; each line is under the limit, together they exceed it.' };
    break;
  }
}

return {
  line,
  receipt_fingerprint: myPrint ? myPrint.slice(0, 16) : '',
  duplicate,
  later_copies: laterCopies,
  split_candidate,
  days_late: days(line.txn_date, line.submitted_date),
};
