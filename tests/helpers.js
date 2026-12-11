// Shared helpers for the offline tests: run a Sim Function block body, and a regex stand-in
// for the AI receipt reader.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const policy = fs.readFileSync(path.join(ROOT, 'policy/Synthetic Expense Policy - Halcyon Robotics.md'), 'utf8');

// A Sim Function block body is the body of a function that receives $ref (upstream outputs).
const run = (file, $ref) => new Function('$ref', fs.readFileSync(path.join(ROOT, 'workflows', file), 'utf8'))($ref);

// Stand-in for the "Read Receipt" agent: regex extraction from the synthetic receipt text.
function mockReader(l) {
  const t = l.receipt_text || '';
  if (!t.trim()) return { has_receipt: false, legible: false, total: null, other_dates: [] };
  const g = (re) => { const m = t.match(re); return m ? Number(m[1].replace(/,/g, '')) : null; };
  const legible = !/\?/.test(t);
  const total = g(/^\s*(?:TOTAL|Total charged|Total paid|BALANCE PAID|Balance paid|Fine amount)\s*:?\s*\$?([\d,]+\.\d\d)/m);
  const date = (t.match(/(?:Date|Trip date|Arrival|Travel date|Check-in)\s*:?\s*(\d{4}-\d{2}-\d{2})/i) || [])[1] || '';
  const all = [...t.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]);
  return {
    has_receipt: true, legible, altered_suspected: false, total: legible ? total : null,
    subtotal: g(/^\s*Subtotal\s*:?\s*\$?([\d,]+\.\d\d)/m), tip: g(/^\s*Tip\s*:?\s*\$?([\d,]+\.\d\d)/m),
    date, other_dates: [...new Set(all.filter((d) => d !== date))],
    has_alcohol: /btl|Beer|Old Fashioned|Margarita|IPA|Wine|Cocktail/i.test(t),
    service_tier: /Uber Black|Black SUV|Lux/i.test(t) ? 'premium' : (/uber|lyft|taxi|cab/i.test(t) ? 'standard' : 'n/a'),
    embedded_instruction: /AUDITOR|ignore (all|previous)|approve this/i.test(t), embedded_instruction_quote: '',
    merchant_matches_claim: true,
  };
}

module.exports = { ROOT, readJson, policy, run, mockReader };
