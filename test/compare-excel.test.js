'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const X = require('../excel.js');
const base = { ev: 425, ebitda: 52, debtMultiple: 4.5, interest: 0.0825, hold: 5, exitMultiple: 8.2, growth: [0.12, 0.11, 0.1, 0.09, 0.08], margin: [0.21, 0.22, 0.23, 0.24, 0.25] };

test('compareScenarios matches lbo() per case and computes deltas vs the first', () => {
  const rows = M.compareScenarios({ base, high: { ...base, exitMultiple: 10 } });
  const a = M.lbo(base), b = M.lbo({ ...base, exitMultiple: 10 });
  assert.equal(rows[0].irr, a.irr); assert.equal(rows[1].moic, b.moic);
  assert.equal(rows[0].irrDelta, 0); assert.ok(Math.abs(rows[1].irrDelta - (b.irr - a.irr)) < 1e-15);
  assert.equal(rows[0].netIrr, null);
});

test('compareScenarios: net figures equal netReturns on the same deal; a bad case is reported, not thrown', () => {
  const fund = { feePct: 0.02, carryPct: 0.2, hurdle: 0.08 };
  const rows = M.compareScenarios({ base, broken: { ...base, ebitda: -1 } }, fund);
  const a = M.lbo(base);
  const n = M.netReturns({ ...fund, equity: a.entryEquity, exitProceeds: a.exitEquity, hold: 5 });
  assert.equal(rows[0].netIrr, n.netIrr);
  assert.match(rows[1].error, /EBITDA/);
  assert.throws(() => M.compareScenarios({}), M.ModelError);
});

test('Excel writer: typed cells, bold header, escaping, safe sheet names, formula-injection guard', () => {
  const out = X.build([{ name: 'Summary: a/b', rows: [['Case', 'IRR'], ['Base <A&B>', 0.224], ['=cmd()', NaN]] }, { name: 'Summary: a/b', rows: [['x']] }]);
  assert.ok(out.startsWith('<?xml'));
  assert.ok(out.includes('<Data ss:Type="Number">0.224</Data>'));
  assert.ok(out.includes('Base &lt;A&amp;B&gt;'));
  assert.ok(out.includes("'=cmd()"));
  assert.ok(out.includes('ss:Name="Summary  a b"'));
  assert.equal((out.match(/<Worksheet /g) || []).length, 2);
  assert.ok(out.includes('<Cell ss:StyleID="h"><Data ss:Type="String">Case</Data></Cell>'));
  assert.throws(() => X.build([]));
});
