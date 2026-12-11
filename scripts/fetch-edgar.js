#!/usr/bin/env node
/*
 * Refresh data/sec-companies.json from SEC EDGAR (public XBRL API). Run by hand:
 *   SEC_USER_AGENT="Your Name your.email@example.com" node scripts/fetch-edgar.js MSFT ADBE ORCL
 * SEC fair-access rules (https://www.sec.gov/os/accessing-edgar-data): declare who you are in the
 * User-Agent and stay under 10 requests per second. This script refuses to run without SEC_USER_AGENT
 * and waits 250 ms between requests (at most 4 per second).
 * Browsers cannot call data.sec.gov directly (no CORS, and a page cannot set User-Agent), so the
 * app reads the JSON this script writes instead of fetching live.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { summarize } = require('../edgar.js');

const UA = process.env.SEC_USER_AGENT;
if (!UA || !/@/.test(UA)) { console.error('Set SEC_USER_AGENT to "Name email@domain" (SEC requires a contact in the User-Agent).'); process.exit(1); }
const tickers = process.argv.slice(2).map((t) => t.toUpperCase());
if (!tickers.length) { console.error('Usage: node scripts/fetch-edgar.js TICKER [TICKER ...]'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  await sleep(250);
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
(async () => {
  const map = await get('https://www.sec.gov/files/company_tickers.json');
  const byTicker = Object.fromEntries(Object.values(map).map((c) => [c.ticker, c.cik_str]));
  const companies = [];
  for (const t of tickers) {
    if (!byTicker[t]) { console.warn(`skip ${t}: not in SEC ticker list`); continue; }
    const cik = String(byTicker[t]).padStart(10, '0');
    const s = summarize(await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`));
    companies.push({ ticker: t, ...s });
    console.log(`${t}: ${s.name} FY end ${s.periodEnd} revenue ${s.revenue?.toFixed(0)} EBITDA ${s.ebitda?.toFixed(0)} (USD mm)`);
  }
  const out = { retrievedAt: new Date().toISOString(), source: 'SEC EDGAR XBRL companyfacts API (data.sec.gov)', units: 'USD millions', companies };
  fs.writeFileSync(path.join(__dirname, '..', 'data', 'sec-companies.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`wrote data/sec-companies.json (${companies.length} companies)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
