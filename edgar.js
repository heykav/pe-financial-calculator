/*
 * Parse SEC EDGAR XBRL "companyfacts" JSON (https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json)
 * into the few annual figures Rivet uses. Pure function: no network. Used by scripts/fetch-edgar.js.
 * Only values reported in a 10-K for a full fiscal year (~12-month duration, fp = FY) are used.
 * Every figure keeps its source: concept, fiscal year, period end, form, accession number and filed date.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RivetEdgar = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CONCEPTS = {
    revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet'],
    operatingIncome: ['OperatingIncomeLoss'],
    da: ['DepreciationDepletionAndAmortization', 'DepreciationAndAmortization', 'DepreciationAmortizationAndAccretionNet'],
    debt: ['LongTermDebt', 'LongTermDebtNoncurrent'],
    cash: ['CashAndCashEquivalentsAtCarryingValue']
  };
  const INSTANT = new Set(['debt', 'cash']);
  const days = (a, b) => (new Date(b) - new Date(a)) / 86400000;

  /** Latest 10-K annual USD value for the first concept that has one. Returns null if none. */
  function latestAnnual(facts, names, instant) {
    let best = null;
    names.forEach((concept) => {
      const units = facts?.facts?.['us-gaap']?.[concept]?.units?.USD;
      if (!Array.isArray(units)) return;
      units.forEach((u) => {
        if (!/^10-K/.test(u.form || '') || u.fp !== 'FY' || typeof u.val !== 'number') return;
        if (!instant) { if (!u.start || Math.abs(days(u.start, u.end) - 365) > 20) return; }
        const cand = { value: u.val, concept, fy: u.fy, end: u.end, form: u.form, accn: u.accn, filed: u.filed };
        if (!best || u.end > best.end || (u.end === best.end && u.filed > best.filed)) best = cand;
      });
    });
    return best;
  }

  /** companyfacts JSON -> {cik, name, figures:{...}, ebitda (USD mm) or null, ...}. All money in USD millions. */
  function summarize(facts) {
    const f = {};
    Object.entries(CONCEPTS).forEach(([k, names]) => { f[k] = latestAnnual(facts, names, INSTANT.has(k)); });
    const mm = (x) => (x ? x.value / 1e6 : null);
    // EBITDA proxy = operating income + D&A, only when both come from the same period end.
    const ebitda = f.operatingIncome && f.da && f.operatingIncome.end === f.da.end ? mm(f.operatingIncome) + mm(f.da) : null;
    const cik = String(facts.cik).padStart(10, '0');
    return {
      cik, name: facts.entityName,
      revenue: mm(f.revenue), operatingIncome: mm(f.operatingIncome), da: mm(f.da), ebitda, debt: mm(f.debt), cash: mm(f.cash),
      periodEnd: f.operatingIncome?.end || f.revenue?.end || null,
      sources: f,
      sourceUrl: `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`
    };
  }

  return { summarize, latestAnnual, CONCEPTS };
});
