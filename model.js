/*
 * Rivet calculation core.
 *
 * Pure functions only: no DOM, no globals, no I/O. Works as a browser <script>
 * (exposes window.RivetModel) and as a Node CommonJS module (require('./model.js')).
 * All rates are DECIMALS here (0.10 = 10%). All money is USD millions.
 * Hand-derived reference values for every function live in test/model.test.js
 * and the formulas are written out in docs/formulas.md.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RivetModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class ModelError extends Error {
    constructor(message, code) { super(message); this.name = 'ModelError'; this.code = code || 'invalid'; }
  }

  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  function need(value, name) {
    if (!finite(value)) throw new ModelError(`${name} must be a finite number.`, 'not_finite');
    return value;
  }

  // ---------- Time value of money ----------

  /** NPV with cashflows[0] at t=0 (undiscounted), cashflows[t] at end of year t. */
  function npv(rate, cashflows) {
    if (!Array.isArray(cashflows) || !cashflows.length) throw new ModelError('NPV needs at least one cash flow.', 'empty');
    need(rate, 'Discount rate');
    if (rate <= -1) throw new ModelError('Discount rate must be greater than -100%.', 'bad_rate');
    return cashflows.reduce((s, cf, t) => s + need(cf, 'Cash flow') / Math.pow(1 + rate, t), 0);
  }

  /**
   * IRR of periodic cash flows (cashflows[0] at t=0). Root of NPV(r)=0, r > -1.
   * Requires at least one negative and one positive flow, otherwise no IRR exists
   * and a ModelError('no_sign_change') is thrown (never a made-up number).
   * Scans from -99.9% upward for the first sign change, then bisects.
   * With several sign changes an IRR is not unique; the lowest root is returned.
   */
  function irr(cashflows) {
    if (!Array.isArray(cashflows) || cashflows.length < 2) throw new ModelError('IRR needs at least two cash flows.', 'too_few');
    cashflows.forEach((c) => need(c, 'Cash flow'));
    const hasNeg = cashflows.some((c) => c < 0), hasPos = cashflows.some((c) => c > 0);
    if (!hasNeg || !hasPos) throw new ModelError('IRR is undefined: cash flows need at least one outflow and one inflow.', 'no_sign_change');
    const f = (r) => npv(r, cashflows);
    // grid in log-space of (1+r): from 0.001 to 1000
    let lo = -0.999, flo = f(lo);
    if (flo === 0) return lo;
    for (let i = 1; i <= 4000; i += 1) {
      const hi = Math.exp(Math.log(0.001) + (Math.log(1000) - Math.log(0.001)) * i / 4000) - 1;
      const fhi = f(hi);
      if (fhi === 0) return hi;
      if (Math.sign(fhi) !== Math.sign(flo)) {
        let a = lo, b = hi, fa = flo;
        for (let k = 0; k < 200; k += 1) {
          const m = (a + b) / 2, fm = f(m);
          if (fm === 0) return m;
          if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else b = m;
        }
        return (a + b) / 2;
      }
      lo = hi; flo = fhi;
    }
    throw new ModelError('IRR did not converge within -99.9% to +99,900%.', 'no_convergence');
  }

  /** Multiple on invested capital = total proceeds / total invested. */
  function moic(invested, proceeds) {
    need(invested, 'Invested equity'); need(proceeds, 'Proceeds');
    if (invested <= 0) throw new ModelError('Invested equity must be greater than zero.', 'bad_equity');
    if (proceeds < 0) throw new ModelError('Proceeds cannot be negative.', 'bad_proceeds');
    return proceeds / invested;
  }

  // ---------- Cost of capital ----------

  /** CAPM: Ke = rf + beta * ERP. */
  function capm(rf, beta, erp) { return need(rf, 'Risk-free rate') + need(beta, 'Beta') * need(erp, 'Equity risk premium'); }

  /** WACC = E/(D+E)*Ke + D/(D+E)*Kd*(1-t). Values are market values. */
  function wacc({ equityValue, debtValue, costOfEquity, costOfDebt, taxRate = 0 }) {
    need(equityValue, 'Equity value'); need(debtValue, 'Debt value'); need(costOfEquity, 'Cost of equity');
    need(costOfDebt, 'Cost of debt'); need(taxRate, 'Tax rate');
    if (equityValue < 0 || debtValue < 0 || equityValue + debtValue <= 0) throw new ModelError('Capital structure values must be non-negative and sum to more than zero.', 'bad_capital');
    if (taxRate < 0 || taxRate >= 1) throw new ModelError('Tax rate must be in [0, 100%).', 'bad_tax');
    const v = equityValue + debtValue;
    return equityValue / v * costOfEquity + debtValue / v * costOfDebt * (1 - taxRate);
  }

  // ---------- DCF ----------

  /** Gordon growth terminal value at end of final forecast year: TV = FCF_n (1+g) / (r - g). */
  function gordonTerminalValue(finalFcf, rate, growth) {
    need(finalFcf, 'Final-year FCF'); need(rate, 'Discount rate'); need(growth, 'Terminal growth');
    if (growth >= rate) throw new ModelError(`Terminal growth (${(growth * 100).toFixed(2)}%) must be below the discount rate (${(rate * 100).toFixed(2)}%); the Gordon formula is meaningless otherwise.`, 'growth_ge_rate');
    if (rate <= 0) throw new ModelError('Discount rate must be positive.', 'bad_rate');
    return finalFcf * (1 + growth) / (rate - growth);
  }

  /** Exit-multiple terminal value: TV = metric_n * multiple. */
  function exitMultipleTerminalValue(metric, multiple) {
    need(metric, 'Terminal metric'); need(multiple, 'Exit multiple');
    if (multiple < 0) throw new ModelError('Exit multiple cannot be negative.', 'bad_multiple');
    return metric * multiple;
  }

  /**
   * Enterprise value = sum FCF_t/(1+r)^t + TV/(1+r)^n, end-of-year discounting.
   * terminal: {method:'gordon', growth} | {method:'multiple', metric, multiple}
   */
  function dcf({ fcfs, rate, terminal }) {
    if (!Array.isArray(fcfs) || !fcfs.length) throw new ModelError('DCF needs at least one forecast cash flow.', 'empty');
    need(rate, 'Discount rate');
    if (rate <= -1) throw new ModelError('Discount rate must be greater than -100%.', 'bad_rate');
    const n = fcfs.length;
    const pvFcf = fcfs.reduce((s, f, i) => s + need(f, 'FCF') / Math.pow(1 + rate, i + 1), 0);
    let tv;
    if (!terminal) throw new ModelError('A terminal value method is required.', 'no_terminal');
    if (terminal.method === 'gordon') tv = gordonTerminalValue(fcfs[n - 1], rate, terminal.growth);
    else if (terminal.method === 'multiple') tv = exitMultipleTerminalValue(terminal.metric, terminal.multiple);
    else throw new ModelError('Unknown terminal value method.', 'bad_terminal');
    const pvTv = tv / Math.pow(1 + rate, n);
    const ev = pvFcf + pvTv;
    return { pvFcf, terminalValue: tv, pvTerminalValue: pvTv, enterpriseValue: ev, terminalShare: ev !== 0 ? pvTv / ev : null };
  }

  // ---------- Sources & uses ----------

  /**
   * Uses = purchase EV + refinanced debt + fees + cash to balance sheet.
   * Sources = debt + rollover equity + sponsor equity (plug).  Sources == Uses by construction.
   * (Purchase EV already includes the target's existing net debt; refinance is an
   * ADDITIONAL use only if the caller treats EV as equity purchase price.)
   */
  function sourcesAndUses({ purchaseEv, refinance = 0, fees = 0, cashToBalanceSheet = 0, debt, rolloverEquity = 0 }) {
    [['Purchase price', purchaseEv], ['Refinanced debt', refinance], ['Fees', fees], ['Cash to balance sheet', cashToBalanceSheet], ['Debt', debt], ['Rollover equity', rolloverEquity]]
      .forEach(([n, v]) => { need(v, n); if (v < 0) throw new ModelError(`${n} cannot be negative.`, 'negative'); });
    if (purchaseEv <= 0) throw new ModelError('Purchase price must be greater than zero.', 'bad_ev');
    const totalUses = purchaseEv + refinance + fees + cashToBalanceSheet;
    const sponsorEquity = totalUses - debt - rolloverEquity;
    if (sponsorEquity <= 0) throw new ModelError('Debt plus rollover equity would fund the entire purchase; sponsor equity must be positive.', 'no_equity');
    return { uses: { purchaseEv, refinance, fees, cashToBalanceSheet, total: totalUses }, sources: { debt, rolloverEquity, sponsorEquity, total: debt + rolloverEquity + sponsorEquity }, sponsorEquity };
  }

  // ---------- Operating forecast ----------

  /**
   * EBITDA_t. LTM revenue is not an input, so LTM margin is taken to equal the
   * year-1 margin m_1; then Rev_t = Rev_0 * prod(1+g_i), EBITDA_t = Rev_t * m_t
   * = EBITDA_0 * prod(1+g_i) * m_t / m_1.
   */
  function operatingForecast({ ebitda, growth, margin }) {
    need(ebitda, 'EBITDA');
    if (ebitda <= 0) throw new ModelError('Current EBITDA must be greater than zero.', 'bad_ebitda');
    if (!Array.isArray(growth) || !Array.isArray(margin) || growth.length !== margin.length || !growth.length) throw new ModelError('Growth and margin need the same number of years.', 'bad_forecast');
    growth.forEach((g) => { need(g, 'Revenue growth'); if (g <= -1) throw new ModelError('Revenue growth cannot be -100% or lower.', 'bad_growth'); });
    margin.forEach((m) => { need(m, 'EBITDA margin'); if (m <= 0 || m > 1) throw new ModelError('EBITDA margin must be above 0% and at most 100%.', 'bad_margin'); });
    const rev0 = ebitda / margin[0];
    let rev = rev0;
    return growth.map((g, i) => { rev *= 1 + g; return { year: i + 1, revenue: rev, ebitda: rev * margin[i] }; });
  }

  // ---------- Debt schedule ----------

  /**
   * One tranche, annual periods.  Per year t:
   *   interest_t   = rate * B_t, with B_t = opening ("beginning") or (opening+closing)/2 ("average")
   *   cashAvail_t  = preInterestCash_t - interest_t
   *   mandatory_t  = min(opening, amortPct * originalPrincipal)
   *   sweep_t      = min(opening - mandatory, sweepPct * max(0, cashAvail - mandatory))
   *   if cashAvail < mandatory the gap is drawn on the facility (debt rises by the shortfall)
   *   closing_t    = opening - (cashAvail >= mandatory ? mandatory + sweep : cashAvail)
   *   surplus cash after debt is fully repaid (or sweepPct<100%) accumulates in cash.
   * Average-balance interest is circular (closing depends on interest). It is solved
   * by fixed-point iteration to 1e-12; contraction factor is rate*sweepPct/2 < 1, so it converges.
   */
  function debtSchedule({ openingDebt, rate, preInterestCash, amortPct = 0, sweepPct = 1, interestBasis = 'average', openingCash = 0 }) {
    need(openingDebt, 'Opening debt'); need(rate, 'Interest rate'); need(amortPct, 'Amortisation'); need(sweepPct, 'Cash sweep'); need(openingCash, 'Opening cash');
    if (openingDebt < 0) throw new ModelError('Debt cannot be negative.', 'negative_debt');
    if (rate < 0 || rate > 1) throw new ModelError('Interest rate must be between 0% and 100%.', 'bad_rate');
    if (amortPct < 0 || amortPct > 1 || sweepPct < 0 || sweepPct > 1) throw new ModelError('Amortisation and sweep percentages must be between 0% and 100%.', 'bad_pct');
    if (interestBasis !== 'average' && interestBasis !== 'beginning') throw new ModelError('interestBasis must be "average" or "beginning".', 'bad_basis');
    if (!Array.isArray(preInterestCash) || !preInterestCash.length) throw new ModelError('Debt schedule needs at least one year.', 'empty');
    const original = openingDebt;
    let debt = openingDebt, cash = openingCash;
    const rows = [];
    preInterestCash.forEach((cfPre, i) => {
      need(cfPre, 'Pre-interest cash flow');
      const opening = debt;
      const mandatoryCap = Math.min(opening, amortPct * original);
      const solve = (closingGuess) => {
        const base = interestBasis === 'average' ? (opening + closingGuess) / 2 : opening;
        const interest = rate * base;
        const avail = cfPre - interest;
        let sweep = 0, draw = 0, repay;
        if (avail >= mandatoryCap) {
          sweep = Math.min(opening - mandatoryCap, sweepPct * (avail - mandatoryCap));
          repay = mandatoryCap + sweep;
        } else { draw = mandatoryCap - avail; repay = avail; } // mandatory still paid; shortfall drawn (net debt change = -avail)
        return { interest, avail, sweep, draw, closing: opening - repay };
      };
      let r = solve(opening);
      for (let k = 0; k < 500 && interestBasis === 'average'; k += 1) {
        const next = solve(r.closing);
        const done = Math.abs(next.closing - r.closing) < 1e-12;
        r = next;
        if (done) break;
      }
      const surplus = r.avail >= mandatoryCap ? r.avail - mandatoryCap - r.sweep : 0;
      cash += surplus;
      rows.push({ year: i + 1, openingDebt: opening, interest: r.interest, cashAvailable: r.avail, mandatory: mandatoryCap, sweep: r.sweep, revolverDraw: r.draw, closingDebt: r.closing, cash, netDebt: r.closing - cash });
      debt = r.closing;
    });
    return rows;
  }

  // ---------- LBO ----------

  /**
   * Full LBO. Inputs: ev, ebitda, debtMultiple (x EBITDA), interest (decimal), hold (integer 1..N),
   * exitMultiple (x), growth[], margin[] (decimals, N years), and optional
   * fcfConversion (default 0.65: pre-interest, pre-debt-service cash flow as a share of EBITDA;
   * absorbs taxes, capex, working capital), fees, amortPct (1%), sweepPct (100%), interestBasis ('average').
   */
  function lbo(input) {
    const { ev, ebitda, debtMultiple, interest, hold, exitMultiple, growth, margin } = input;
    const fcfConversion = input.fcfConversion ?? 0.65, fees = input.fees ?? 0, amortPct = input.amortPct ?? 0.01;
    const sweepPct = input.sweepPct ?? 1, interestBasis = input.interestBasis ?? 'average';
    [['Purchase price', ev], ['EBITDA', ebitda], ['Borrowing level', debtMultiple], ['Interest', interest], ['Years held', hold], ['Exit multiple', exitMultiple], ['Cash conversion', fcfConversion], ['Fees', fees]].forEach(([n, v]) => need(v, n));
    if (ev <= 0) throw new ModelError('Purchase price must be greater than zero.', 'bad_ev');
    if (ebitda <= 0) throw new ModelError('Current EBITDA must be greater than zero.', 'bad_ebitda');
    if (debtMultiple < 0) throw new ModelError('Borrowing level cannot be negative.', 'bad_debt');
    if (interest < 0) throw new ModelError('Interest cannot be negative.', 'bad_rate');
    if (exitMultiple <= 0) throw new ModelError('Exit multiple must be greater than zero.', 'bad_multiple');
    if (fcfConversion < 0 || fcfConversion > 1) throw new ModelError('Cash conversion must be between 0% and 100%.', 'bad_conversion');
    const forecast = operatingForecast({ ebitda, growth, margin });
    if (!Number.isInteger(hold) || hold < 1 || hold > forecast.length) throw new ModelError(`Years held must be a whole number from 1 to ${forecast.length}.`, 'bad_hold');
    if (input.tranches !== undefined && (!Array.isArray(input.tranches) || !input.tranches.length)) throw new ModelError('Add at least one debt tranche.', 'no_tranches');
    const entryDebt = input.tranches ? input.tranches.reduce((s, t) => s + need(t.amount, 'Tranche amount'), 0) : ebitda * debtMultiple;
    if (entryDebt > 0.9 * ev) throw new ModelError('Borrowing is too high: debt should stay below 90% of the purchase price.', 'debt_too_high');
    const su = sourcesAndUses({ purchaseEv: ev, fees, debt: entryDebt });
    const entryEquity = su.sponsorEquity;
    const preCash = forecast.map((f) => f.ebitda * fcfConversion);
    const schedule = input.tranches
      ? debtStack({ tranches: input.tranches, preInterestCash: preCash, sweepPct, interestBasis })
      : debtSchedule({ openingDebt: entryDebt, rate: interest, preInterestCash: preCash, amortPct, sweepPct, interestBasis });
    const rows = schedule.map((s, i) => ({ ...s, revenue: forecast[i].revenue, ebitda: forecast[i].ebitda, netLeverage: s.netDebt / forecast[i].ebitda }));
    const exitRow = rows[hold - 1];
    const entryMultiple = ev / ebitda;
    const exitEbitda = exitRow.ebitda;
    const exitEv = exitEbitda * exitMultiple;
    const exitNetDebt = exitRow.netDebt;
    const rawExitEquity = exitEv - exitNetDebt;            // repays debt at par at exit, so exit before maturity is handled
    const exitEquity = Math.max(0, rawExitEquity);         // limited liability
    const moicValue = exitEquity / entryEquity;
    let irrValue;
    if (exitEquity === 0) irrValue = -1;                   // total loss
    else irrValue = irr([-entryEquity, ...Array(hold - 1).fill(0), exitEquity]);
    const attribution = returnsAttribution({ ebitdaEntry: ebitda, ebitdaExit: exitEbitda, entryMultiple, exitMultiple, netDebtEntry: entryDebt, netDebtExit: exitNetDebt, fees });
    return {
      entryMultiple, entryDebt, entryEquity, sourcesAndUses: su, forecast, schedule: rows, hold,
      exitEbitda, exitMultiple, exitEv, exitDebt: exitRow.closingDebt, exitCash: exitRow.cash, exitNetDebt,
      rawExitEquity, exitEquity, valueCreation: exitEquity - entryEquity, debtPaydown: entryDebt - exitNetDebt,
      moic: moicValue, irr: irrValue, attribution, wipedOut: rawExitEquity < 0,
      shortfall: rows.slice(0, hold).some((r) => r.revolverDraw > 1e-9)
    };
  }

  /**
   * Exact identity (no clamping):  ExitEquity - EntryEquity =
   *   (E1 - E0) * M0        EBITDA growth at the entry multiple
   * + (M1 - M0) * E1        multiple change applied to exit EBITDA (cross term goes here)
   * + (ND0 - ND1)           net-debt reduction (debt paydown + cash build)
   * - fees                  transaction-fee leakage
   */
  function returnsAttribution({ ebitdaEntry, ebitdaExit, entryMultiple, exitMultiple, netDebtEntry, netDebtExit, fees = 0 }) {
    const ebitdaGrowth = (ebitdaExit - ebitdaEntry) * entryMultiple;
    const multiple = (exitMultiple - entryMultiple) * ebitdaExit;
    const debtPaydown = netDebtEntry - netDebtExit;
    const total = ebitdaGrowth + multiple + debtPaydown - fees;
    const share = (x) => (total > 0 ? x / total : null);
    return { ebitdaGrowth, multiple, debtPaydown, fees: -fees, total, shares: { ebitdaGrowth: share(ebitdaGrowth), multiple: share(multiple), debtPaydown: share(debtPaydown) } };
  }

  /**
   * IRR grid. Each cell re-runs the debt schedule with EBITDA_t = EBITDA_0 (1+g)^t
   * (constant EBITDA growth g) and the given exit multiple. Returns decimals.
   */
  function sensitivity(input, multiples, growths) {
    return multiples.map((m) => growths.map((g) => {
      const n = input.growth.length;
      const r = lbo({ ...input, exitMultiple: m, growth: Array(n).fill(g), margin: Array(n).fill(0.2) });
      return r.irr;
    }));
  }


  // ---------- Multi-tranche debt stack ----------

  /**
   * Several tranches, annual periods. tranches: [{name, amount, rate, amortPct, sweep:boolean}]
   * listed in REPAYMENT PRIORITY order (senior first). Per year:
   *   interest_i    = rate_i * B_i  (B = opening, or (opening+closing)/2 for 'average')
   *   cashAvail     = preInterestCash - sum(interest_i)
   *   mandatory_i   = min(opening_i, amortPct_i * original_i), paid in priority order
   *   excess        = max(0, cashAvail - sum(mandatory_i)) * sweepPct
   *   sweep goes to sweep-eligible tranches in priority order until each is repaid
   *   if cashAvail < sum(mandatory) the shortfall is drawn on the first tranche (revolver-style)
   *   cash not swept accumulates on the balance sheet.
   * Average-balance interest is solved by fixed-point iteration (contraction < max rate/2).
   */
  function debtStack({ tranches, preInterestCash, sweepPct = 1, interestBasis = 'average', openingCash = 0 }) {
    if (!Array.isArray(tranches) || !tranches.length) throw new ModelError('Add at least one debt tranche.', 'no_tranches');
    if (tranches.length > 6) throw new ModelError('At most six debt tranches are supported.', 'too_many_tranches');
    tranches.forEach((t, i) => {
      const n = t.name || `Tranche ${i + 1}`;
      need(t.amount, `${n} amount`); need(t.rate, `${n} rate`); need(t.amortPct ?? 0, `${n} amortisation`);
      if (t.amount < 0) throw new ModelError(`${n} amount cannot be negative.`, 'negative_debt');
      if (t.rate < 0 || t.rate > 1) throw new ModelError(`${n} rate must be between 0% and 100%.`, 'bad_rate');
      if ((t.amortPct ?? 0) < 0 || (t.amortPct ?? 0) > 1) throw new ModelError(`${n} amortisation must be between 0% and 100%.`, 'bad_pct');
    });
    need(sweepPct, 'Cash sweep'); need(openingCash, 'Opening cash');
    if (sweepPct < 0 || sweepPct > 1) throw new ModelError('Cash sweep must be between 0% and 100%.', 'bad_pct');
    if (interestBasis !== 'average' && interestBasis !== 'beginning') throw new ModelError('interestBasis must be "average" or "beginning".', 'bad_basis');
    if (!Array.isArray(preInterestCash) || !preInterestCash.length) throw new ModelError('Debt schedule needs at least one year.', 'empty');
    const k = tranches.length;
    const original = tranches.map((t) => t.amount);
    let bal = original.slice(), cash = openingCash;
    const rows = [];
    preInterestCash.forEach((cfPre, y) => {
      need(cfPre, 'Pre-interest cash flow');
      const opening = bal.slice();
      const mand = opening.map((o, i) => Math.min(o, (tranches[i].amortPct ?? 0) * original[i]));
      const mandTotal = mand.reduce((a, b) => a + b, 0);
      const solve = (closingGuess) => {
        const interest = opening.map((o, i) => tranches[i].rate * (interestBasis === 'average' ? (o + closingGuess[i]) / 2 : o));
        const intTotal = interest.reduce((a, b) => a + b, 0);
        const avail = cfPre - intTotal;
        const sweep = Array(k).fill(0);
        let draw = 0, closing;
        if (avail >= mandTotal) {
          let pool = sweepPct * (avail - mandTotal);
          for (let i = 0; i < k; i += 1) {
            if (!tranches[i].sweep) continue;
            const s = Math.min(pool, opening[i] - mand[i]);
            sweep[i] = s; pool -= s;
          }
          closing = opening.map((o, i) => o - mand[i] - sweep[i]);
        } else {
          draw = mandTotal - avail;
          closing = opening.map((o, i) => o - mand[i]);
          closing[0] += draw;
        }
        return { interest, intTotal, avail, sweep, draw, closing };
      };
      let r = solve(opening);
      for (let it = 0; it < 500 && interestBasis === 'average'; it += 1) {
        const next = solve(r.closing);
        const done = next.closing.every((c, i) => Math.abs(c - r.closing[i]) < 1e-12);
        r = next;
        if (done) break;
      }
      const sweptTotal = r.sweep.reduce((a, b) => a + b, 0);
      const surplus = r.avail >= mandTotal ? r.avail - mandTotal - sweptTotal : 0;
      cash += surplus;
      const closingDebt = r.closing.reduce((a, b) => a + b, 0);
      rows.push({
        year: y + 1, openingDebt: opening.reduce((a, b) => a + b, 0), interest: r.intTotal, cashAvailable: r.avail,
        mandatory: mandTotal, sweep: sweptTotal, revolverDraw: r.draw, closingDebt, cash, netDebt: closingDebt - cash,
        tranches: tranches.map((t, i) => ({ name: t.name || `Tranche ${i + 1}`, opening: opening[i], interest: r.interest[i], mandatory: mand[i], sweep: r.sweep[i], closing: r.closing[i] }))
      });
      bal = r.closing;
    });
    return rows;
  }

  // ---------- Gross to net (fund economics and tax) ----------

  /**
   * Turns one deal's gross equity result into a net-to-LP result. ALL inputs are assumptions
   * the user sets; nothing here is a market standard. Single-deal European (whole-fund) waterfall:
   *   LP pays: equity at t=0, plus a management fee each year 1..hold = feePct * equity
   *   Contributed C = equity + sum(fees)
   *   1. Return of capital: LP gets min(P, C)
   *   2. Preferred return: LP gets up to pref = sum over each contribution c_t of c_t*((1+hurdle)^(hold-t) - 1)
   *   3. GP catch-up (if catchUp): GP gets 100% until GP = carry * (pref + catch-up)
   *   4. Remainder split carry to GP, (1-carry) to LP
   *   Tax: taxRate * max(0, LP distributions - C), paid at exit.
   * With hurdle 0 and no catch-up, GP carry = carry * profit exactly.
   */
  function netReturns({ equity, exitProceeds, hold, feePct = 0, carryPct = 0, hurdle = 0, catchUp = true, taxRate = 0 }) {
    [['Equity', equity], ['Exit proceeds', exitProceeds], ['Years held', hold], ['Management fee', feePct], ['Carry', carryPct], ['Hurdle', hurdle], ['Tax rate', taxRate]].forEach(([n, v]) => need(v, n));
    if (equity <= 0) throw new ModelError('Equity must be greater than zero.', 'bad_equity');
    if (exitProceeds < 0) throw new ModelError('Exit proceeds cannot be negative.', 'bad_proceeds');
    if (!Number.isInteger(hold) || hold < 1) throw new ModelError('Years held must be a whole number of at least 1.', 'bad_hold');
    if (feePct < 0 || feePct > 0.1) throw new ModelError('Management fee must be between 0% and 10% a year.', 'bad_fee');
    if (carryPct < 0 || carryPct >= 1) throw new ModelError('Carried interest must be between 0% and 100%.', 'bad_carry');
    if (hurdle < 0 || hurdle > 0.5) throw new ModelError('Hurdle must be between 0% and 50%.', 'bad_hurdle');
    if (taxRate < 0 || taxRate >= 1) throw new ModelError('Tax rate must be between 0% and 100%.', 'bad_tax');
    const fee = feePct * equity;
    const contributions = [equity, ...Array(hold).fill(fee)]; // index = year paid (0..hold); year-hold fee is paid at exit
    const C = contributions.reduce((a, b) => a + b, 0);
    const pref = contributions.reduce((s, c, t) => s + c * (Math.pow(1 + hurdle, hold - t) - 1), 0);
    let left = exitProceeds;
    const roc = Math.min(left, C); left -= roc;
    const prefPaid = Math.min(left, pref); left -= prefPaid;
    let gpCatch = 0;
    if (catchUp && carryPct > 0 && left > 0 && prefPaid > 0) {
      const target = carryPct * prefPaid / (1 - carryPct); // GP = carry*(pref+catch) => catch = c*pref/(1-c)
      gpCatch = Math.min(left, target); left -= gpCatch;
    }
    const gpSplit = carryPct * left, lpSplit = left - gpSplit;
    const carry = gpCatch + gpSplit;
    const lpPreTax = roc + prefPaid + lpSplit;
    const tax = taxRate * Math.max(0, lpPreTax - C);
    const lpNet = lpPreTax - tax;
    const flows = contributions.map((c) => -c);
    flows[hold] += lpNet;
    const grossFlows = [-equity, ...Array(hold - 1).fill(0), exitProceeds];
    const safeIrr = (cf) => (cf.some((c) => c > 0) ? irr(cf) : -1);
    return {
      contributed: C, totalFees: fee * hold, preferredReturn: pref, prefPaid, gpCatchUp: gpCatch, carry, tax,
      lpDistributions: lpPreTax, lpNet, grossMoic: exitProceeds / equity, netMoic: lpNet / C,
      grossIrr: safeIrr(grossFlows), netIrr: safeIrr(flows), lpFlows: flows,
      leakage: { fees: fee * hold, carry, tax, total: fee * hold + carry + tax }
    };
  }

  // ---------- Shareable URL state ----------

  const STATE_KEYS = { ev: 'ev', eb: 'ebitda', dm: 'debtMultiple', ir: 'interest', h: 'hold', x: 'exitMultiple', fee: 'feePct', cy: 'carryPct', hu: 'hurdle', tx: 'taxRate', cu: 'catchUp', c: 'case' };
  const LIST_KEYS = { g: 'growth', m: 'margin' };
  const SAFE = /^-?\d{0,9}(\.\d{0,6})?$/;

  /** Plain object of string/number fields -> URL query string (no '?'). Tranches as t=name~amt~rate~amort~sweep;... */
  function encodeState(s) {
    const p = new URLSearchParams();
    Object.entries(STATE_KEYS).forEach(([k, f]) => { if (s[f] !== undefined && s[f] !== '') p.set(k, String(s[f])); });
    Object.entries(LIST_KEYS).forEach(([k, f]) => { if (Array.isArray(s[f])) p.set(k, s[f].join(',')); });
    if (Array.isArray(s.tranches)) p.set('t', s.tranches.map((t) => [String(t.name).replace(/[~;]/g, ' '), t.amount, t.rate, t.amortPct, t.sweep ? 1 : 0].join('~')).join(';'));
    p.set('v', '1');
    return p.toString();
  }

  /** Inverse of encodeState. Unknown keys are dropped; numbers must match a plain decimal pattern. Values stay strings for the form. */
  function decodeState(query) {
    const p = new URLSearchParams(query);
    const out = {};
    if (p.get('v') !== '1') return out;
    Object.entries(STATE_KEYS).forEach(([k, f]) => {
      const v = p.get(k);
      if (v === null) return;
      if (f === 'case') { if (['base', 'downside', 'upside'].includes(v)) out.case = v; return; }
      if (SAFE.test(v) && v !== '' && v !== '-') out[f] = v;
    });
    Object.entries(LIST_KEYS).forEach(([k, f]) => {
      const v = p.get(k);
      if (v === null) return;
      const parts = v.split(',');
      if (parts.length === 5 && parts.every((x) => SAFE.test(x) && x !== '')) out[f] = parts;
    });
    const t = p.get('t');
    if (t) {
      const tr = t.split(';').slice(0, 6).map((row) => row.split('~')).filter((r) => r.length === 5 && r.slice(1).every((x) => SAFE.test(x) && x !== ''))
        .map(([name, amount, rate, amortPct, sweep]) => ({ name: name.slice(0, 24).replace(/[^\w &.\-/]/g, ''), amount, rate, amortPct, sweep: sweep === '1' }));
      if (tr.length) out.tranches = tr;
    }
    return out;
  }


  // ---------- Scenario compare ----------

  /**
   * Run several named cases through lbo() (and optionally netReturns) side by side.
   * cases: {key: lboInput}; fund: netReturns options without equity/proceeds/hold, or null.
   * A case that fails returns {key, error} instead of throwing, so one bad case never hides the others.
   * Deltas are versus the first case (the reference).
   */
  function compareScenarios(cases, fund = null) {
    const keys = Object.keys(cases || {});
    if (!keys.length) throw new ModelError('Add at least one case to compare.', 'no_cases');
    const rows = keys.map((key) => {
      try {
        const r = lbo(cases[key]);
        const net = fund ? netReturns({ ...fund, equity: r.entryEquity, exitProceeds: r.exitEquity, hold: r.hold }) : null;
        return { key, entryEquity: r.entryEquity, exitEquity: r.exitEquity, exitNetDebt: r.exitNetDebt, entryMultiple: r.entryMultiple, moic: r.moic, irr: r.irr, netMoic: net ? net.netMoic : null, netIrr: net ? net.netIrr : null, wipedOut: r.wipedOut, shortfall: r.shortfall };
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        return { key, error: error.message };
      }
    });
    const ref = rows.find((r) => !r.error);
    rows.forEach((r) => { if (!r.error && ref) { r.irrDelta = r.irr - ref.irr; r.moicDelta = r.moic - ref.moic; } });
    return rows;
  }

  // ---------- Input parsing / validation (UI layer contract) ----------

  const num = (v) => (typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v)) : (typeof v === 'number' ? v : NaN));

  /**
   * raw: {ev, ebitda, debtMultiple, interest(%), hold, exitMultiple, growth:[%], margin:[%]} as strings or numbers.
   * Returns {errors:[{field,index?,message}], input} where input is ready for lbo() (rates as decimals).
   * Blank, non-numeric, Infinity and NaN are all rejected: nothing non-finite reaches the model.
   */
  function validateDeal(raw) {
    const errors = [];
    const bad = (field, message, index) => errors.push(index === undefined ? { field, message } : { field, index, message });
    const v = {};
    ['ev', 'ebitda', 'debtMultiple', 'interest', 'hold', 'exitMultiple'].forEach((k) => { v[k] = num(raw[k]); });
    const label = { ev: 'Purchase price', ebitda: 'Current EBITDA', debtMultiple: 'Borrowing level', interest: 'Annual interest', hold: 'Years held', exitMultiple: 'Exit multiple' };
    Object.keys(label).forEach((k) => { if (!finite(v[k])) bad(k, `${label[k]} must be a number.`); });
    if (finite(v.ev) && v.ev <= 0) bad('ev', 'Purchase price must be greater than zero.');
    if (finite(v.ebitda) && v.ebitda <= 0) bad('ebitda', 'Current annual profit (EBITDA) must be greater than zero.');
    if (finite(v.debtMultiple) && v.debtMultiple < 0) bad('debtMultiple', 'Borrowing level cannot be negative.');
    if (finite(v.interest) && (v.interest < 0 || v.interest > 100)) bad('interest', 'Annual interest must be between 0% and 100%.');
    if (finite(v.hold) && (!Number.isInteger(v.hold) || v.hold < 1 || v.hold > 5)) bad('hold', 'Years held must be a whole number from 1 to 5 because the forecast models five operating years.');
    if (finite(v.exitMultiple) && v.exitMultiple <= 0) bad('exitMultiple', 'Exit multiple must be greater than zero.');
    const growth = (raw.growth || []).map(num), margin = (raw.margin || []).map(num);
    if (growth.length !== 5 || margin.length !== 5) bad('forecast', 'The forecast needs five years of growth and margin.');
    growth.forEach((g, i) => { if (!finite(g) || g < -100 || g > 100) bad('growth', `Revenue growth for year ${i + 1} must be a number from -100% to 100% (and above -100%).`, i); else if (g === -100) bad('growth', `Revenue growth for year ${i + 1} cannot be exactly -100%.`, i); });
    margin.forEach((m, i) => { if (!finite(m) || m <= 0 || m > 100) bad('margin', `EBITDA margin for year ${i + 1} must be above 0% and at most 100%.`, i); });
    if (finite(v.ev) && finite(v.ebitda) && finite(v.debtMultiple) && v.ev > 0 && v.ebitda > 0 && v.debtMultiple >= 0 && v.ebitda * v.debtMultiple > 0.9 * v.ev) bad('debtMultiple', 'Borrowing is too high: debt should stay below 90% of the purchase price.');
    const input = { ev: v.ev, ebitda: v.ebitda, debtMultiple: v.debtMultiple, interest: v.interest / 100, hold: v.hold, exitMultiple: v.exitMultiple, growth: growth.map((g) => g / 100), margin: margin.map((m) => m / 100) };
    return { errors, input };
  }

  /** Validate DCF inputs (percent numbers). */
  function validateDcf({ wacc: w, terminalGrowth: g }) {
    const W = num(w), G = num(g);
    if (!finite(W) || W < 1 || W > 30) return 'WACC must be a number from 1% to 30%.';
    if (!finite(G) || G < -2 || G > 8) return 'Terminal growth must be a number from -2% to 8%.';
    if (G >= W) return `Terminal growth (${G}%) must be below WACC (${W}%); the Gordon growth formula breaks down otherwise.`;
    return '';
  }

  // ---------- Real-company snapshot -> calculator inputs ----------

  const round1 = (x) => Math.round(x * 10) / 10;

  /**
   * Turn one committed SEC snapshot entry (data/companies.js) into calculator inputs.
   * Only EBITDA, last reported growth and last reported margin come from the filing.
   * The purchase price is a PLACEHOLDER (placeholderMultiple x EBITDA) because filings
   * contain no market price; the forecast rows are flat copies of the last reported
   * growth and margin, not forecasts.
   */
  function companyInputs(company, placeholderMultiple = 8.2) {
    need(placeholderMultiple, 'Placeholder multiple');
    const rev = company.revenue.usdMm, ebitda = company.ebitda.usdMm;
    need(rev, 'Revenue'); need(ebitda, 'EBITDA');
    if (rev <= 0) throw new ModelError('Revenue must be greater than zero.', 'bad_revenue');
    if (ebitda <= 0) throw new ModelError('EBITDA must be greater than zero to underwrite an LBO.', 'bad_ebitda');
    const prior = company.priorRevenue && company.priorRevenue.usdMm;
    const growthPct = prior > 0 ? round1((rev / prior - 1) * 100) : null;
    return {
      ebitda,
      ev: round1(ebitda * placeholderMultiple),
      marginPct: round1(ebitda / rev * 100),
      growthPct,
      placeholderMultiple
    };
  }

  /** Market cap = price x shares; EV = market cap + net debt. All USD millions except price (USD per share). */
  function impliedEv({ price, shares, netDebtMm }) {
    need(price, 'Share price'); need(shares, 'Shares'); need(netDebtMm, 'Net debt');
    if (price <= 0) throw new ModelError('Share price must be greater than zero.', 'bad_price');
    if (shares <= 0) throw new ModelError('Shares must be greater than zero.', 'bad_shares');
    const marketCap = price * shares / 1e6;
    return { marketCap, ev: marketCap + netDebtMm };
  }

  return { companyInputs, impliedEv, validateDeal, validateDcf, ModelError, npv, irr, moic, capm, wacc, gordonTerminalValue, exitMultipleTerminalValue, dcf, sourcesAndUses, operatingForecast, debtSchedule, debtStack, netReturns, compareScenarios, encodeState, decodeState, lbo, returnsAttribution, sensitivity };
});
