'use strict';
// Hand-derived reference values for debtStack, netReturns and URL state.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('debtStack: two tranches, sweep goes to the senior tranche first', () => {
  const rows = M.debtStack({ tranches: [{ name: 'A', amount: 50, rate: 0.1, amortPct: 0, sweep: true }, { name: 'B', amount: 50, rate: 0.2, amortPct: 0, sweep: true }], preInterestCash: [40, 40], interestBasis: 'beginning' });
  // Y1: interest 5 + 10 = 15, available 25 -> all to A. A 25, B 50.
  close(rows[0].interest, 15); close(rows[0].tranches[0].closing, 25); close(rows[0].tranches[1].closing, 50);
  // Y2: interest 2.5 + 10 = 12.5, available 27.5 -> A repaid (25), B gets 2.5.
  close(rows[1].tranches[0].closing, 0); close(rows[1].tranches[1].closing, 47.5); close(rows[1].closingDebt, 47.5);
});

test('debtStack: non-sweep tranche keeps its balance and spare cash builds', () => {
  const [y] = M.debtStack({ tranches: [{ name: 'Notes', amount: 100, rate: 0.1, amortPct: 0, sweep: false }], preInterestCash: [30], interestBasis: 'beginning' });
  close(y.closingDebt, 100); close(y.cash, 20); close(y.netDebt, 80);
});

test('debtStack: mandatory amortisation on each tranche, shortfall drawn on the first', () => {
  const [y] = M.debtStack({ tranches: [{ amount: 100, rate: 0, amortPct: 0.1, sweep: true }, { amount: 100, rate: 0, amortPct: 0.05, sweep: false }], preInterestCash: [5] });
  // mandatory 10 + 5 = 15, cash 5 -> draw 10 on tranche 1: T1 = 100-10+10 = 100, T2 = 95
  close(y.revolverDraw, 10); close(y.tranches[0].closing, 100); close(y.tranches[1].closing, 95);
});

test('debtStack with one tranche matches debtSchedule (average interest)', () => {
  const pre = [30, 28, 35, 40, 45];
  const a = M.debtSchedule({ openingDebt: 200, rate: 0.09, preInterestCash: pre, amortPct: 0.01 });
  const b = M.debtStack({ tranches: [{ amount: 200, rate: 0.09, amortPct: 0.01, sweep: true }], preInterestCash: pre });
  a.forEach((r, i) => { close(b[i].closingDebt, r.closingDebt, 1e-9); close(b[i].interest, r.interest, 1e-9); close(b[i].cash, r.cash, 1e-9); });
});

test('lbo with a single tranche equal to the default reproduces the default result', () => {
  const base = { ev: 425, ebitda: 52, debtMultiple: 4.5, interest: 0.0825, hold: 5, exitMultiple: 8.2, growth: [0.12, 0.11, 0.1, 0.09, 0.08], margin: [0.21, 0.22, 0.23, 0.24, 0.25] };
  const a = M.lbo(base);
  const b = M.lbo({ ...base, tranches: [{ name: 'TLB', amount: 52 * 4.5, rate: 0.0825, amortPct: 0.01, sweep: true }] });
  close(a.irr, b.irr, 1e-9); close(a.exitEquity, b.exitEquity, 1e-9);
  assert.throws(() => M.lbo({ ...base, tranches: [] }), M.ModelError);
});

test('netReturns: no hurdle, no fees -> GP carry is exactly carry x profit', () => {
  const r = M.netReturns({ equity: 100, exitProceeds: 200, hold: 1, carryPct: 0.2, catchUp: false });
  close(r.carry, 20); close(r.lpNet, 180); close(r.netMoic, 1.8); close(r.netIrr, 0.8, 1e-9);
});

test('netReturns: 8% hurdle with full catch-up still gives GP 20% of profit', () => {
  const r = M.netReturns({ equity: 100, exitProceeds: 200, hold: 1, carryPct: 0.2, hurdle: 0.08, catchUp: true });
  // pref 8, catch-up 0.2*8/0.8 = 2, split 90 -> GP 18; carry 20; LP 180
  close(r.preferredReturn, 8); close(r.gpCatchUp, 2); close(r.carry, 20); close(r.lpNet, 180);
});

test('netReturns: hurdle not cleared -> no carry', () => {
  const r = M.netReturns({ equity: 100, exitProceeds: 105, hold: 1, carryPct: 0.2, hurdle: 0.08 });
  close(r.carry, 0); close(r.lpNet, 105);
});

test('netReturns: management fees are extra contributions', () => {
  const r = M.netReturns({ equity: 100, exitProceeds: 100, hold: 2, feePct: 0.02 });
  close(r.contributed, 104); close(r.totalFees, 4); close(r.netMoic, 100 / 104);
  assert.deepEqual(r.lpFlows, [-100, -2, 98]);
});

test('netReturns: tax on LP gain only', () => {
  const r = M.netReturns({ equity: 100, exitProceeds: 150, hold: 1, taxRate: 0.2 });
  close(r.tax, 10); close(r.lpNet, 140);
  close(M.netReturns({ equity: 100, exitProceeds: 80, hold: 1, taxRate: 0.2 }).tax, 0);
});

test('netReturns: total loss gives -100% and validation errors', () => {
  assert.equal(M.netReturns({ equity: 100, exitProceeds: 0, hold: 3 }).netIrr, -1);
  assert.throws(() => M.netReturns({ equity: 100, exitProceeds: 1, hold: 1, carryPct: 1 }), M.ModelError);
  assert.throws(() => M.netReturns({ equity: 0, exitProceeds: 1, hold: 1 }), M.ModelError);
});

test('URL state round-trips and rejects junk', () => {
  const s = { ev: '425', ebitda: '52', interest: '8.25', hold: '5', exitMultiple: '8.2', growth: ['12', '11', '10', '9', '8'], margin: ['21', '22', '23', '24', '25'], feePct: '2', carryPct: '20', case: 'upside', tranches: [{ name: 'TLB', amount: '150', rate: '8', amortPct: '1', sweep: true }, { name: 'Notes', amount: '84', rate: '10.5', amortPct: '0', sweep: false }] };
  const d = M.decodeState(M.encodeState(s));
  assert.deepEqual(d, s);
  assert.deepEqual(M.decodeState('v=1&ev=<script>&g=1,2&c=evil&t=x~1e9~1~1~1'), {});
  assert.deepEqual(M.decodeState('ev=10'), {}); // no version -> ignored
});

test('PDF writer: valid header, correct xref offsets, escaping, pagination', () => {
  const P = require('../pdf.js');
  const lines = [{ text: 'Memo (draft) \\ test', bold: true, size: 16 }].concat(Array.from({ length: 120 }, (_, i) => ({ text: `Line ${i}` })));
  const pdf = P.build(lines);
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.includes('(Memo \\(draft\\) \\\\ test)'));
  assert.ok(/\/Count 3 /.test(pdf));
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.ok(pdf.slice(xref).startsWith('xref'));
  const entries = pdf.slice(xref).split('\n').slice(3).filter((l) => / n $/.test(l));
  entries.forEach((e, i) => assert.ok(pdf.slice(Number(e.slice(0, 10))).startsWith(`${i + 1} 0 obj`)));
});

test('EDGAR summarize: picks latest full-year 10-K values and keeps sources', () => {
  const E = require('../edgar.js');
  const row = (val, start, end, fy, form = '10-K', fp = 'FY', accn = 'a', filed = '2025-02-01') => ({ val, start, end, fy, form, fp, accn, filed });
  const facts = { cik: 1234, entityName: 'Example Co', facts: { 'us-gaap': {
    Revenues: { units: { USD: [row(900e6, '2023-01-01', '2023-12-31', 2023), row(1000e6, '2024-01-01', '2024-12-31', 2024), row(260e6, '2024-10-01', '2024-12-31', 2024, '10-Q', 'Q4')] } },
    OperatingIncomeLoss: { units: { USD: [row(150e6, '2024-01-01', '2024-12-31', 2024)] } },
    DepreciationDepletionAndAmortization: { units: { USD: [row(50e6, '2024-01-01', '2024-12-31', 2024)] } },
    LongTermDebt: { units: { USD: [{ val: 300e6, end: '2024-12-31', fy: 2024, form: '10-K', fp: 'FY', accn: 'a', filed: '2025-02-01' }] } }
  } } };
  const s = E.summarize(facts);
  assert.equal(s.cik, '0000001234'); assert.equal(s.revenue, 1000); assert.equal(s.ebitda, 200); assert.equal(s.debt, 300);
  assert.equal(s.cash, null); assert.equal(s.sources.revenue.concept, 'Revenues');
  assert.ok(s.sourceUrl.endsWith('CIK0000001234.json'));
});
