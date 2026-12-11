const $ = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const M = window.RivetModel;
const FCF_CONVERSION = 0.65; // documented in docs/formulas.md
const inputs = ['ev','ebitda','debtMultiple','interest','hold','exitIn'];
const state = { defaultValues: Object.fromEntries(inputs.map((id) => [id, $(id).value])) };
const caseLabels = {
  base: { name: 'Base case', description: 'Management plan · current underwriting view' },
  downside: { name: 'Downside', description: 'Revenue haircut · margin compression · conservative deleveraging' },
  upside: { name: 'Upside', description: 'Pricing expansion · accelerated growth and paydown' }
};
const caseState = {
  base: { ev: '425', ebitda: '52', debtMultiple: '4.5', interest: '8.25', hold: '5', exitIn: '8.2', growth: ['12.0', '11.0', '10.0', '9.0', '8.0'], margin: ['21.0', '22.0', '23.0', '24.0', '25.0'] },
  downside: { ev: '400', ebitda: '49', debtMultiple: '4.0', interest: '9.25', hold: '5', exitIn: '8.2', growth: ['7.0', '6.0', '5.0', '4.0', '3.0'], margin: ['19.0', '19.5', '20.0', '20.5', '21.0'] },
  upside: { ev: '450', ebitda: '55', debtMultiple: '5.0', interest: '7.50', hold: '4', exitIn: '8.2', growth: ['16.0', '15.0', '14.0', '13.0', '12.0'], margin: ['22.0', '23.5', '25.0', '26.0', '27.0'] }
};
let activeCase = 'base';
const workspaces = ['Project Atlas'];
let activeWorkspace = 'Project Atlas';
let currentModel = null;
let activeChart = 'total';
const dcfState = { wacc: 9.5, terminalGrowth: 2.5 };
// Fund terms and tax: user assumptions only (no market standard implied). Percent numbers as strings.
const fundState = { feePct: '2', carryPct: '20', hurdle: '8', catchUp: true, taxRate: '0' };
// Multi-tranche debt (off by default: the single-loan model above stays the base case).
const debtState = { enabled: false, tranches: [
  { name: 'Term loan A', amount: '90', rate: '7.5', amortPct: '5', sweep: true },
  { name: 'Term loan B', amount: '100', rate: '8.75', amortPct: '1', sweep: true },
  { name: 'Senior notes', amount: '44', rate: '10', amortPct: '0', sweep: false }
] };
const workspaceData = {
  lbo: {
    title: 'LBO model',
    description: 'Follow the money: what you pay, how much you borrow, and what is left for the investor.',
    html: `<div class="workspace-help"><strong>Start here</strong><span>This page answers one question: how is the purchase funded, and how quickly does the loan get smaller?</span></div><div class="workspace-actions"><button class="button mini" id="refreshLbo">↻ Update from current case</button><button class="button mini" id="exportLbo">Download LBO table ↧</button></div><div class="workspace-grid"><div><h3>Where the money goes</h3><p class="workspace-note">Uses = the cash needed to complete the purchase · USD mm · linked to <span id="lboCaseContext">${escapeHtml(caseLabels[activeCase].name)}</span></p><div class="model-table"><div><span>Purchase enterprise value</span><b id="wsEv">—</b></div><div><span>Refinance existing debt</span><b id="wsRefi">$0.0</b></div><div class="subtotal"><span>Total uses</span><b id="wsUses">—</b></div></div></div><div><h3>Capital structure</h3><p class="workspace-note">Debt sizing = EBITDA × debt / EBITDA</p><div class="model-table"><div><span>Senior secured debt</span><b id="wsDebt">—</b></div><div><span>Sponsor equity</span><b id="wsSponsor">—</b></div><div class="subtotal"><span>Total sources</span><b id="wsSources">—</b></div></div></div></div><div class="workspace-grid lower"><div><h3>Operating leverage</h3><div class="metric-row"><span>Entry debt / EBITDA</span><strong id="wsLev">—</strong></div><div class="metric-row"><span>Exit net debt / EBITDA</span><strong id="wsExitLev">—</strong></div></div><div><h3>Debt paydown</h3><div class="metric-row"><span>Debt repaid</span><strong id="wsPaydown">—</strong></div><div class="metric-row"><span>Exit debt</span><strong id="wsExitDebt">—</strong></div></div></div>`
  },
  dcf: {
    title: 'DCF analysis',
  description: 'Estimate a value from future cash generation, then compare it with the purchase price.',
  html: `<div class="workspace-help"><strong>What is this?</strong><span>A DCF asks: if the business keeps generating cash, what could those future dollars be worth today?</span></div><div class="workspace-grid"><div><h3>Estimated value today</h3><p class="workspace-note">Illustrative · linked to the active case · USD mm</p><div class="model-table"><div><span>PV of forecast cash flows</span><b id="dcfPv">—</b></div><div><span>PV of terminal value</span><b id="dcfTerminal">—</b></div><div class="subtotal"><span>Enterprise value</span><b class="gold" id="dcfEv">—</b></div></div></div><div><h3>Editable valuation inputs</h3><p class="workspace-note">Not market data; change to test methodology</p><label class="inline-field">WACC <input id="dcfWacc" type="number" min="1" max="30" step=".25" value="9.5">%</label><label class="inline-field">Terminal growth <input id="dcfGrowth" type="number" min="-2" max="8" step=".25" value="2.5">%</label><div class="metric-row"><span>Upside / (downside) vs entry EV</span><strong id="dcfUpside">—</strong></div></div></div><div class="model-alert" id="dcfAlert" hidden role="alert"></div><div class="formula-box"><span>EV = Σ FCF<sub>t</sub> / (1 + WACC)<sup>t</sup> + [FCF<sub>n+1</sub> / (WACC − g)] / (1 + WACC)<sup>n</sup></span><b>Illustrative method · no fees, taxes, capex or working capital</b></div>`
  },
  returns: {
    title: 'Returns bridge',
  description: 'See exactly what makes the investor return go up or down.',
  html: `<div class="workspace-help"><strong>How to read this</strong><span>The bars split the modeled value created into business growth, loan paydown, and changes in the selling multiple.</span></div><div class="returns-workspace"><div class="return-hero-large"><small>GROSS IRR · BEFORE FEES</small><strong id="wsIrr">—</strong><span class="workspace-note">Linked to active case; not net investor returns</span></div><div class="return-drivers"><div><span>EBITDA growth</span><b class="positive" id="driverEbitda">—</b><i id="driverEbitdaBar"></i></div><div><span>Debt paydown</span><b class="positive" id="driverDebt">—</b><i id="driverDebtBar"></i></div><div><span>Multiple movement</span><b class="gold" id="driverMultiple">—</b><i class="gold-bar" id="driverMultipleBar"></i></div></div><p class="workspace-note">Drivers are shares of modeled equity value creation; they explain the bridge, not a fee-adjusted attribution.</p></div><div class="formula-box"><span>MOIC = Exit equity / Entry equity · IRR = MOIC<sup>1 / hold</sup> − 1</span><b id="wsMoic">—</b></div>`
  },
  comps: {
    title: 'Comps library',
  description: 'Use a few illustrative peer examples to ask whether the purchase price looks high or low.',
  html: `<div class="workspace-help"><strong>Beginner tip</strong><span>Compare EV / EBITDA first. It tells you how many years of current profit the purchase price represents. These rows are examples, not live market data.</span></div><div class="comps-toolbar"><input id="compsFilter" placeholder="⌕ Filter illustrative companies" aria-label="Filter companies" /><span class="gold mono">ILLUSTRATIVE · NOT MARKET DATA</span></div><div class="comp-table"><div class="comp-head"><span>Company</span><span>EV</span><span>EV / Revenue</span><span>EV / EBITDA</span><span>NTM growth</span></div>${[['Atlas peer A','$1,240','3.1x','11.8x','14.2%'],['Atlas peer B','$860','2.6x','9.4x','11.7%'],['Atlas peer C','$2,410','4.2x','13.1x','18.6%'],['Selected case','$425','2.1x','8.2x','12.0%']].map((r,i)=>`<div class="comp-row ${i===3?'selected-row':''}"><span ${i===3?'data-comp-name':''}>${r[0]}</span><b ${i===3?'data-comp-ev':''}>${r[1]}</b><b>${r[2]}</b><b ${i===3?'data-comp-multiple':''}>${r[3]}</b><b class="${i===3?'gold':''}" ${i===3?'data-comp-growth':''}>${r[4]}</b></div>`).join('')}</div><div class="sanity-card"><strong>Valuation sanity check</strong><span id="compsSanity">—</span><small>Illustrative peer median EV / EBITDA vs active-case entry multiple; not a market conclusion.</small></div>`
  },
  compare: { title: 'Scenario compare', description: 'Base, downside and upside side by side, gross and net of fund terms.', html: '' },
  funddebt: { title: 'Net returns & debt stack', description: 'Turn the gross deal return into what the investor keeps, and model several loans at once.', html: '' },
  sensitivity: {
    title: 'Sensitivity lab',
  description: 'Change two assumptions at once and see where the return becomes stronger or weaker.',
  html: `<div class="workspace-help"><strong>How to use it</strong><span>Pick a row for the selling multiple and a column for annual profit growth. Green means a higher modeled IRR; darker cells mean a lower one.</span></div><div class="workspace-actions"><button class="button mini" id="exportSensitivity">Export sensitivity CSV ↧</button></div><div class="sensitivity-header"><h3>Gross IRR response surface</h3><span class="workspace-note">Exit EV / EBITDA × annual EBITDA growth · active <span id="sensitivityCaseContext">${escapeHtml(caseLabels[activeCase].name)}</span></span></div><div class="large-surface" id="workspaceSurface"></div><div class="legend"><span>Lower return</span><i></i><span>Higher return</span></div>`
  },
  assumptions: {
    title: 'Assumption sets',
  description: 'Keep three simple stories for the same deal: expected, difficult, and optimistic.',
  html: `<div class="workspace-help"><strong>Think of these as three stories</strong><span>Base is your expected plan. Downside shows what happens if the plan disappoints. Upside shows what happens if execution is stronger.</span></div><div class="assumption-list">${Object.entries(caseLabels).map(([key,label]) => `<button type="button" class="assumption-row ${key===activeCase?'active':''}" data-assumption-case="${key}"><span class="status-dot ${key===activeCase?'':'muted-dot'}"></span><div><strong>${escapeHtml(label.name)} / linked case</strong><small>${escapeHtml(label.description)}</small></div><b>${key===activeCase?'ACTIVE':'LOAD'}</b></button>`).join('')}</div><button class="button primary" id="newCaseBtn">＋ Copy active case</button><p class="workspace-note">Cases are stored locally in this page only. Copy creates a browser-session case; there is no backend persistence.</p>`
  }
};

function updateWorkspaceMetrics() {
  if (!currentModel) return;
  const { ev, ebitda, entryDebt, entryEquity, debtPaydown, exitDebt, exitNetDebt, exitEbitda, exitEquity, entryMultiple, moic, irr } = currentModel;
  [['wsEv', money(ev)], ['wsUses', money(ev)], ['wsDebt', money(entryDebt)], ['wsSponsor', money(entryEquity)], ['wsSources', money(ev)], ['wsLev', mult(entryDebt / ebitda)], ['wsExitLev', mult(exitNetDebt / exitEbitda)], ['wsPaydown', money(debtPaydown)], ['wsExitDebt', money(exitDebt)], ['wsIrr', pct(irr)], ['wsMoic', `${mult(moic)} gross / ${pct(irr)} IRR`]].forEach(([id, value]) => { if ($(id)) $(id).textContent = value; });
  const dcfWaccRaw = $('dcfWacc')?.value ?? dcfState.wacc;
  const dcfGrowthRaw = $('dcfGrowth')?.value ?? dcfState.terminalGrowth;
  const dcfError = M.validateDcf({ wacc: dcfWaccRaw, terminalGrowth: dcfGrowthRaw });
  const dcfAlert = $('dcfAlert');
  if (dcfError) {
    if (dcfAlert) { dcfAlert.hidden = false; dcfAlert.textContent = `${dcfError} Valuation not updated.`; }
    ['dcfPv', 'dcfTerminal', 'dcfEv', 'dcfUpside'].forEach((id) => { if ($(id)) $(id).textContent = '—'; });
    $('dcfWacc')?.setAttribute('aria-invalid', 'true'); $('dcfGrowth')?.setAttribute('aria-invalid', 'true');
  } else {
    dcfState.wacc = Number(dcfWaccRaw); dcfState.terminalGrowth = Number(dcfGrowthRaw);
    $('dcfWacc')?.removeAttribute('aria-invalid'); $('dcfGrowth')?.removeAttribute('aria-invalid');
    if (dcfAlert) { dcfAlert.hidden = true; dcfAlert.textContent = ''; }
    if ($('dcfEv')) {
      // Full five-year horizon regardless of hold period, so the DCF does not change with hold length.
      const fcfs = currentModel.forecastAll.map((row) => row.ebitda * FCF_CONVERSION);
      const d = M.dcf({ fcfs, rate: dcfState.wacc / 100, terminal: { method: 'gordon', growth: dcfState.terminalGrowth / 100 } });
      [['dcfPv', money(d.pvFcf)], ['dcfTerminal', money(d.pvTerminalValue)], ['dcfEv', money(d.enterpriseValue)], ['dcfUpside', signedPct((d.enterpriseValue / ev - 1) * 100)]].forEach(([id, value]) => { if ($(id)) $(id).textContent = value; });
    }
  }
  if ($('driverEbitda')) {
    const a = currentModel.attribution;
    const shares = { ebitda: a.shares.ebitdaGrowth, debt: a.shares.debtPaydown, multiple: a.shares.multiple };
    [['driverEbitda', shares.ebitda], ['driverDebt', shares.debt], ['driverMultiple', shares.multiple]].forEach(([id, value]) => { if ($(id)) $(id).textContent = value === null ? 'n/a' : `${(value * 100).toFixed(0)}%`; });
    [['driverEbitdaBar', shares.ebitda], ['driverDebtBar', shares.debt], ['driverMultipleBar', shares.multiple]].forEach(([id, value]) => { if ($(id)) $(id).style.width = `${value === null ? 0 : Math.max(0, Math.min(100, value * 100))}%`; });
  }
  const selectedRow = document.querySelector('.selected-row');
  if (selectedRow) {
    selectedRow.querySelector('[data-comp-name]')?.replaceChildren(document.createTextNode(caseLabels[activeCase].name));
    selectedRow.querySelector('[data-comp-ev]')?.replaceChildren(document.createTextNode(money(ev)));
    selectedRow.querySelector('[data-comp-multiple]')?.replaceChildren(document.createTextNode(mult(entryMultiple)));
    selectedRow.querySelector('[data-comp-growth]')?.replaceChildren(document.createTextNode(pct(currentModel.growthRate || 0)));
  }
  if ($('compsSanity')) {
    const median = 11.8;
    $('compsSanity').textContent = `Active entry ${mult(entryMultiple)} vs illustrative median ${median.toFixed(1)}x · ${entryMultiple < median ? 'below' : 'above'} median by ${Math.abs(entryMultiple - median).toFixed(1)}x`;
  }
  updateWorkspaceContextLabels();
  renderCockpitSensitivity();
  renderSurface();
  renderValueChart();
  renderFundDebt();
  renderCompare();
}

function renderValueChart() {
  if (!currentModel) return;
  const { ev, entryDebt, ebitda, exitMultiple, debtSchedule = [] } = currentModel;
  const forecast = currentModel.forecastEbitda || [];
  const series = {
    total: [ev, ...forecast.map((value) => value * exitMultiple)],
    debt: [entryDebt, ...debtSchedule.slice(0, forecast.length).map((row) => Math.max(row.closingDebt, 0))],
    profit: [ebitda, ...forecast]
  };
  const values = series[activeChart] || series.total;
  const max = Math.max(...values, 1);
  const width = 800;
  const height = 220;
  const points = values.map((value, index) => {
    const x = index * (width / Math.max(values.length - 1, 1));
    const y = height - (Math.max(value, 0) / max) * height;
    return [x, y];
  });
  const line = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${width},${height + 30} L0,${height + 30} Z`;
  $('chartPath')?.setAttribute('d', line);
  $('chartArea')?.setAttribute('d', area);
  if ($('chartPoints')) $('chartPoints').innerHTML = points.map(([x, y], index) => `<circle cx="${x}" cy="${y}" r="${index === points.length - 1 ? 5 : 3}" />`).join('');
  [['chartMax', max], ['chartMidHigh', max * .75], ['chartMid', max * .5], ['chartMidLow', max * .25]].forEach(([id, value]) => { if ($(id)) $(id).textContent = `$${Math.round(value)}`; });
  if ($('debtPaydownMultiple')) {
    const first = entryDebt / ebitda;
    const last = (debtSchedule[forecast.length - 1]?.netDebt ?? entryDebt) / (forecast.at(-1) || ebitda);
    $('debtPaydownMultiple').textContent = `${mult(first)} → ${mult(last)}`;
  }
}

function renderCockpitSensitivity() {
  const surface = $('cockpitSensitivity');
  if (!surface || !currentModel) return;
  const { multiples, growths, values } = generateSensitivity();
  surface.innerHTML = `<div class="heat-label">Exit multiple ↓</div>${growths.map((growth) => `<span>${growth}%</span>`).join('')}${multiples.map((multiple, row) => `<div class="row-label">${multiple.toFixed(1)}x</div>${values[row].map((irr) => `<b class="heat h${Math.max(1, Math.min(7, Math.round(irr / 5)))}">${pct(irr)}</b>`).join('')}`).join('')}`;
}

function updateWorkspaceContextLabels() {
  const name = caseLabels[activeCase]?.name || activeCase;
  const copy = `Linked to active case: ${name}`;
  if ($('lboCaseContext')) $('lboCaseContext').textContent = name;
  if ($('sensitivityCaseContext')) $('sensitivityCaseContext').textContent = name;
  document.querySelectorAll('[data-active-case-copy]').forEach((el) => { el.textContent = copy; });
}

function openWorkspace(view) {
  const data = workspaceData[view];
  if (!data) return;
  $('cockpitWorkspace').hidden = true;
  $('secondaryWorkspace').hidden = false;
  $('workspaceTitle').textContent = data.title;
  $('workspaceDescription').textContent = data.description;
  let workspaceHtml = data.html;
  if (view === 'assumptions') {
    workspaceHtml = `<div class="workspace-help"><strong>Think of these as three stories</strong><span>Base is your expected plan. Downside shows what happens if the plan disappoints. Upside shows what happens if execution is stronger.</span></div><div class="assumption-list">${Object.entries(caseLabels).map(([key, label]) => `<button type="button" class="assumption-row ${key === activeCase ? 'active' : ''}" data-assumption-case="${escapeHtml(key)}"><span class="status-dot ${key === activeCase ? '' : 'muted-dot'}"></span><div><strong>${escapeHtml(label.name)} / linked case</strong><small>${escapeHtml(label.description)}</small></div><b>${key === activeCase ? 'ACTIVE' : 'LOAD'}</b></button>`).join('')}</div><button class="button primary" id="newCaseBtn">＋ Copy active case</button><p class="workspace-note">Cases are stored locally in this page only. Copy creates a browser-session case; there is no backend persistence.</p>`;
  }
  if (view === 'funddebt') workspaceHtml = fundDebtHtml();
  if (view === 'compare') workspaceHtml = '<div class="workspace-help"><strong>Same deal, three stories</strong><span>Each column re-runs the full model for a saved case. Debt tranches and fund terms apply to every case. Deltas are versus the base case.</span></div><div class="workspace-actions"><button class="button mini" id="excelBtn2" type="button">Download Excel workbook</button></div><div id="compareOut"></div>';
  $('workspaceContent').innerHTML = workspaceHtml;
  updateWorkspaceMetrics();
  const filter = $('workspaceContent').querySelector('.comps-toolbar input');
  filter?.addEventListener('input', () => {
    const query = filter.value.toLowerCase();
    $('workspaceContent').querySelectorAll('.comp-row').forEach((row) => {
      row.hidden = !row.textContent.toLowerCase().includes(query);
      row.style.display = row.hidden ? 'none' : '';
    });
  });
  $('workspaceContent').querySelector('#dcfWacc')?.addEventListener('input', () => updateWorkspaceMetrics());
  $('workspaceContent').querySelector('#dcfGrowth')?.addEventListener('input', () => updateWorkspaceMetrics());
  $('workspaceContent').querySelectorAll('[data-assumption-case]').forEach((button) => button.addEventListener('click', () => { selectCase(button.dataset.assumptionCase); openWorkspace('assumptions'); }));
  $('workspaceContent').querySelector('#newCaseBtn')?.addEventListener('click', () => {
    const copyKey = `copy-${Object.keys(caseState).length + 1}`;
    caseState[copyKey] = { ...caseState[activeCase], growth: [...caseState[activeCase].growth], margin: [...caseState[activeCase].margin] };
    caseLabels[copyKey] = { name: `Copy of ${caseLabels[activeCase].name}`, description: 'Local working copy · edit cockpit inputs to diverge' };
    selectCase(copyKey);
    openWorkspace('assumptions');
    showToast(`${caseLabels[copyKey].name} created in this session`);
  });
  $('workspaceContent').querySelector('#refreshLbo')?.addEventListener('click', () => { calculate(); showToast('LBO refreshed from active case'); });
  $('workspaceContent').querySelector('#exportLbo')?.addEventListener('click', () => currentModel ? exportText('lbo-sources-uses.csv', `Line,USD mm\nPurchase enterprise value,${currentModel.ev.toFixed(1)}\nDebt,${currentModel.entryDebt.toFixed(1)}\nSponsor equity,${currentModel.entryEquity.toFixed(1)}\nDebt paydown,${currentModel.debtPaydown.toFixed(1)}\nExit debt,${currentModel.exitDebt.toFixed(1)}`) : showToast('Fix the highlighted inputs before exporting'));
  $('workspaceContent').querySelector('#exportSensitivity')?.addEventListener('click', () => exportText('active-case-sensitivity.csv', surfaceCsv()));
  document.querySelectorAll('.nav-item[data-view]').forEach((item) => item.classList.toggle('active', item.dataset.view === view));
}

function generateSensitivity(model = currentModel, multiples = [7, 8, 9, 10, 11], growths = [-5, 0, 5, 10, 15, 20, 25]) {
  if (!model) return { multiples, growths, values: [] };
  // Each cell re-runs the debt schedule with constant EBITDA growth g and exit multiple m (see docs/formulas.md).
  const grid = M.sensitivity(model.input, multiples, growths.map((g) => g / 100));
  return { multiples, growths, values: grid.map((row) => row.map((v) => v * 100)) };
}

function renderSurface() {
  const surface = $('workspaceSurface');
  const sensitivity = generateSensitivity();
  if (!surface || !currentModel) return;
  const { multiples, growths, values } = sensitivity;
  surface.innerHTML = `<div class="surface-axis"><span>Exit EV / EBITDA ↓</span>${growths.map((g) => `<span>${g}% EBITDA growth →</span>`).join('')}</div>${multiples.map((multiple, row) => `<div class="surface-row"><span class="surface-axis-label">${multiple.toFixed(1)}x</span>${values[row].map((irr) => `<b class="surface-cell s${Math.max(1, Math.min(7, Math.round(irr / 5)))}">${pct(irr)}</b>`).join('')}</div>`).join('')}`;
  surface.dataset.csv = ['Exit multiple,' + growths.join(',')].concat(multiples.map((multiple, row) => `${multiple.toFixed(1)}x,${values[row].map((irr) => pct(irr)).join(',')}`)).join('\n');
  document.querySelectorAll('[data-sensitivity-csv]').forEach((hook) => { hook.textContent = surface.dataset.csv; });
  document.querySelectorAll('[data-sensitivity-surface]').forEach((hook) => {
    hook.innerHTML = surface.innerHTML;
    hook.dataset.csv = surface.dataset.csv;
  });
}

function surfaceCsv() { return $('workspaceSurface')?.dataset.csv || ''; }
function exportText(filename, text) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: filename.endsWith('.csv') ? 'text/csv' : 'text/plain' }));
  link.download = filename; link.click(); URL.revokeObjectURL(link.href); showToast(`${filename} exported`);
}

document.querySelectorAll('.nav-item[data-view]').forEach((item) => item.addEventListener('click', () => {
  if (item.dataset.view === 'cockpit') {
    $('secondaryWorkspace').hidden = true;
    $('cockpitWorkspace').hidden = false;
    document.querySelectorAll('.nav-item[data-view]').forEach((nav) => nav.classList.toggle('active', nav === item));
  } else openWorkspace(item.dataset.view);
}));

function wireUiActions() {
  const utilityModal = $('utilityModal');
  const appShell = document.querySelector('.app-shell');
  let utilityTrigger = null;
  const openUtility = (title, description, content, trigger = null) => {
    utilityTrigger = trigger || document.activeElement;
    $('utilityTitle').textContent = title;
    $('utilityDescription').textContent = description;
    $('utilityContent').innerHTML = content;
    utilityModal.hidden = false;
    appShell?.setAttribute('inert', '');
    $('utilityClose').focus();
  };
  const closeUtility = () => {
    utilityModal.hidden = true;
    appShell?.removeAttribute('inert');
    utilityTrigger?.focus();
    utilityTrigger = null;
  };
  $('utilityClose')?.addEventListener('click', closeUtility);
  utilityModal?.addEventListener('click', (event) => { if (event.target === utilityModal) closeUtility(); });
  $('keyboardButton')?.addEventListener('click', (event) => openUtility('Keyboard guide', 'Use these shortcuts to move around the model faster.', '<div class="shortcut-list"><div><kbd>⌘ / Ctrl + 1</kbd><span>Deal cockpit</span></div><div><kbd>⌘ / Ctrl + 2</kbd><span>LBO model</span></div><div><kbd>⌘ / Ctrl + 3</kbd><span>DCF analysis</span></div><div><kbd>⌘ / Ctrl + 4</kbd><span>Returns bridge</span></div><div><kbd>⌘ K</kbd><span>Open this guide</span></div><div><kbd>Esc</kbd><span>Close any open panel</span></div></div>', event.currentTarget));
  $('settingsButton')?.addEventListener('click', (event) => openUtility('Settings', 'Small preferences that make the model easier to work with.', '<div class="settings-list"><label><span><strong>Reduced motion</strong><small>Use fewer interface transitions.</small></span><input id="reducedMotionToggle" type="checkbox"></label><label><span><strong>Show teaching notes</strong><small>Keep the plain-English guidance visible.</small></span><input id="teachingNotesToggle" type="checkbox" checked></label></div>', event.currentTarget));
  $('modelStatusButton')?.addEventListener('click', (event) => openUtility('Model status', 'A quick health check for the active case.', `<div class="status-summary"><div class="status-summary-head"><span class="status-pill"><i></i> ${escapeHtml($('modelStatus').textContent)}</span><small>ACTIVE CASE</small></div><div><span>Active case</span><strong>${escapeHtml(caseLabels[activeCase].name)}</strong></div><div><span>Last calculation</span><strong>${escapeHtml($('lastRun').textContent)}</strong></div><div><span>Data source</span><strong>Local browser inputs</strong></div><p>No live market data or external data feed is connected. Treat outputs as illustrative until assumptions are verified.</p></div>`, event.currentTarget));
  utilityModal?.addEventListener('change', (event) => {
    if (event.target.id === 'reducedMotionToggle') document.documentElement.classList.toggle('reduced-motion', event.target.checked);
    if (event.target.id === 'teachingNotesToggle') document.body.classList.toggle('hide-teaching-notes', !event.target.checked);
  });
  const workspaceSwitcher = $('workspaceSwitcher');
  const workspaceMenu = $('workspaceMenu');
  const workspaceList = $('workspaceList');
  const renderWorkspaces = () => {
    workspaceList.innerHTML = workspaces.map((name) => `<button type="button" class="workspace-option ${name === activeWorkspace ? 'active' : ''}" data-workspace="${escapeHtml(name)}"><span class="status-dot"></span><span>${escapeHtml(name)}</span>${name === activeWorkspace ? '<b>✓</b>' : ''}</button>`).join('');
  };
  renderWorkspaces();
  workspaceSwitcher?.addEventListener('click', () => {
    workspaceMenu.hidden = !workspaceMenu.hidden;
    workspaceSwitcher.setAttribute('aria-expanded', String(!workspaceMenu.hidden));
  });
  $('newWorkspaceBtn')?.addEventListener('click', () => {
    $('workspaceCreate').hidden = false;
    $('workspaceName').focus();
  });
  $('createWorkspaceBtn')?.addEventListener('click', () => {
    const name = $('workspaceName').value.trim() || `Project ${workspaces.length + 1}`;
    if (workspaces.includes(name)) { showToast('That workspace already exists — choose a different name'); return; }
    workspaces.push(name);
    activeWorkspace = name;
    $('workspaceSwitcher').querySelector('strong').textContent = name;
    $('workspaceName').value = '';
    $('workspaceCreate').hidden = true;
    renderWorkspaces();
    workspaceMenu.hidden = true;
    workspaceSwitcher.setAttribute('aria-expanded', 'false');
    showToast(`${name} workspace created`);
  });
  document.addEventListener('click', (event) => {
    if (workspaceMenu.hidden || event.target.closest('#workspaceMenu, #workspaceSwitcher')) return;
    workspaceMenu.hidden = true;
    workspaceSwitcher.setAttribute('aria-expanded', 'false');
  });
  workspaceList?.addEventListener('click', (event) => {
    const option = event.target.closest('[data-workspace]');
    if (!option) return;
    activeWorkspace = option.dataset.workspace;
    $('workspaceSwitcher').querySelector('strong').textContent = activeWorkspace;
    renderWorkspaces();
    workspaceMenu.hidden = true;
    workspaceSwitcher.setAttribute('aria-expanded', 'false');
    showToast(`${activeWorkspace} workspace selected`);
  });
  document.querySelectorAll('.segmented button:not(.add-case)').forEach((button) => button.addEventListener('click', () => {
    selectCase(button.dataset.case);
    document.querySelectorAll('.segmented button').forEach((item) => item.classList.remove('selected'));
    button.classList.add('selected');
    document.querySelectorAll('.segmented button[data-case]').forEach((item) => item.setAttribute('aria-selected', String(item === button)));
    showToast(`${button.textContent.trim()} loaded`);
  }));
  document.querySelectorAll('.more-button').forEach((button) => button.addEventListener('click', () => showToast('No additional actions for this section yet')));
  document.querySelectorAll('.chart-filter').forEach((button) => button.addEventListener('click', () => {
    activeChart = button.dataset.chart || 'total';
    document.querySelectorAll('.chart-filter').forEach((item) => item.classList.remove('active'));
    document.querySelectorAll('.chart-filter').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    button.classList.add('active');
    renderValueChart();
    showToast(`${button.textContent} view selected`);
  }));
  document.querySelector('.segmented .add-case')?.addEventListener('click', () => showToast('Open Assumption sets to create a named case'));
  document.querySelector('.full-link')?.addEventListener('click', () => showToast('IC prep is a checklist prompt — complete the open items above'));
  document.querySelector('.command-trigger')?.addEventListener('click', () => $('keyboardButton')?.click());
  document.querySelector('[aria-label="Notifications"]')?.addEventListener('click', () => showToast('No new notifications'));
  document.querySelector('[aria-label="Search"]')?.addEventListener('click', () => showToast('Search is not connected yet — use the workspace navigation'));
  document.querySelectorAll('.sidebar-bottom .nav-item').forEach((button) => button.addEventListener('click', () => showToast(button.textContent.includes('Settings') ? 'Settings panel ready' : '⌘1–⌘4 switch workspaces')));
  document.querySelectorAll('.checklist input').forEach((input) => input.addEventListener('change', updateReadiness));
}

function updateReadiness() {
  const checks = [...document.querySelectorAll('.checklist input')];
  const complete = checks.filter((input) => input.checked).length;
  $('readiness').textContent = `${Math.round((complete / Math.max(checks.length, 1)) * 100)}% complete`;
  document.querySelectorAll('.checklist label').forEach((label) => {
    const input = label.querySelector('input');
    const status = label.querySelector('em');
    if (status) {
      status.textContent = input.checked ? 'Done' : 'Open';
      status.classList.toggle('pending', !input.checked);
    }
  });
}

function saveCase(key = activeCase) {
  caseState[key] = {
    ...caseState[key],
    ...Object.fromEntries(inputs.map((id) => [id, $(id).value])),
    growth: [...document.querySelectorAll('[data-key="growth"]')].map((el) => el.value),
    margin: [...document.querySelectorAll('[data-key="margin"]')].map((el) => el.value)
  };
}

function selectCase(key) {
  if (!caseState[key]) return;
  saveCase();
  activeCase = key;
  const selected = caseState[key];
  inputs.forEach((id) => { $(id).value = selected[id]; });
  document.querySelectorAll('[data-key="growth"]').forEach((el, i) => { el.value = selected.growth[i]; });
  document.querySelectorAll('[data-key="margin"]').forEach((el, i) => { el.value = selected.margin[i]; });
  const context = $('caseContext');
  if (context) context.innerHTML = `<strong>${caseLabels[key].name}</strong><span>${caseLabels[key].description}</span>`;
  $('activeCaseStatus').textContent = caseLabels[key].name.toUpperCase();
  calculate();
}

wireUiActions();
document.addEventListener('click', (event) => {
  const target = event.target.closest('button');
  if (!target) return;
  if (target.matches('.segmented button:not(.add-case)')) {
    selectCase(target.dataset.case);
    document.querySelectorAll('.segmented button').forEach((item) => item.classList.remove('selected'));
    target.classList.add('selected');
    showToast(`${target.textContent.trim()} loaded`);
  } else if (target.matches('.segmented .add-case')) {
    showToast('Use Assumption sets to create a named case');
  } else if (target.matches('.more-button')) {
    showToast('No additional actions for this section yet');
  } else if (target.matches('.full-link')) {
    showToast('IC prep is a checklist prompt — complete the open items above');
  }
});
document.addEventListener('keydown', (event) => {
  const modal = $('utilityModal');
  if (!modal.hidden && event.key === 'Tab') {
    const focusable = [...modal.querySelectorAll('button, input, [href], [tabindex]:not([tabindex="-1"])')].filter((element) => !element.disabled);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.key === 'Escape') {
    if (!modal.hidden) {
      modal.querySelector('#utilityClose')?.click();
    }
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    $('keyboardButton')?.click();
    return;
  }
  if (!(event.metaKey || event.ctrlKey)) return;
  const routes = { '1': 'cockpit', '2': 'lbo', '3': 'dcf', '4': 'returns' };
  const view = routes[event.key];
  if (!view) return;
  event.preventDefault();
  const target = document.querySelector(`.nav-item[data-view="${view}"]`);
  target?.click();
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function money(value) { return isNum(value) ? `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(1)}` : '—'; }
function mult(value) { return isNum(value) ? `${value.toFixed(1)}x` : '—'; }
function pct(value) { return isNum(value) ? `${value.toFixed(1)}%` : '—'; }
function signedPct(value) { return isNum(value) ? `${value > 0 ? '+' : ''}${value.toFixed(1)}%` : '—'; }

// Illustrative envelope: fixed offsets around the point estimate. NOT a statistical distribution.
function updateEnvelope(base) {
  const ok = isNum(base);
  $('p10').textContent = ok ? pct(Math.max(-100, base - 6.6)) : '—';
  $('p50').textContent = ok ? pct(base) : '—';
  $('p90').textContent = ok ? pct(base + 9.3) : '—';
}
const outputIds = ['entryMultiple', 'entryEquity', 'exitEquity', 'valueCreation', 'moic', 'irr', 'exitMultiple', 'tapeEntry', 'tapeLeverage', 'tapeIrr', 'tapeMoic', 'tapeExit', 'bridgeEntry', 'bridgeDebt', 'bridgeEbitda', 'bridgeMultiple', 'bridgeExit', 'debtPaydownMultiple'];
function clearOutputs() {
  outputIds.forEach((id) => { if ($(id)) $(id).textContent = '—'; });
  for (let i = 0; i < 5; i += 1) ['debtOpen', 'debtSweep', 'debtClose', 'debtLev'].forEach((k) => { if ($(`${k}${i}`)) $(`${k}${i}`).textContent = '—'; });
  ['wsEv', 'wsUses', 'wsDebt', 'wsSponsor', 'wsSources', 'wsLev', 'wsExitLev', 'wsPaydown', 'wsExitDebt', 'wsIrr', 'wsMoic', 'dcfPv', 'dcfTerminal', 'dcfEv', 'dcfUpside', 'driverEbitda', 'driverDebt', 'driverMultiple', 'compsSanity'].forEach((id) => { if ($(id)) $(id).textContent = '—'; });
  ['chartPath', 'chartArea'].forEach((id) => $(id)?.setAttribute('d', ''));
  if ($('chartPoints')) $('chartPoints').innerHTML = '';
  ['workspaceSurface', 'cockpitSensitivity'].forEach((id) => { if ($(id)) { $(id).innerHTML = '<p class="workspace-note">Fix the highlighted input to see this table.</p>'; if ($(id).dataset) $(id).dataset.csv = ''; } });
}

const fieldIds = { ev: 'ev', ebitda: 'ebitda', debtMultiple: 'debtMultiple', interest: 'interest', hold: 'hold', exitMultiple: 'exitIn' };

function calculate() {
  const alert = $('modelAlert');
  const raw = {
    ev: $('ev').value, ebitda: $('ebitda').value, debtMultiple: $('debtMultiple').value, interest: $('interest').value,
    hold: $('hold').value, exitMultiple: $('exitIn').value,
    growth: [...document.querySelectorAll('[data-key="growth"]')].map((el) => el.value),
    margin: [...document.querySelectorAll('[data-key="margin"]')].map((el) => el.value)
  };
  const { errors, input } = M.validateDeal(raw);
  if (debtState.enabled) {
    const tr = debtState.tranches.map((t) => ({ name: t.name, amount: Number(t.amount), rate: Number(t.rate) / 100, amortPct: Number(t.amortPct) / 100, sweep: !!t.sweep }));
    if (tr.some((t) => !Number.isFinite(t.amount) || !Number.isFinite(t.rate) || !Number.isFinite(t.amortPct) || String(t.name) === '')) errors.push({ field: 'model', message: 'Every debt tranche needs a name, amount, rate and amortisation.' });
    else if (input.ev > 0 && tr.reduce((a, t) => a + t.amount, 0) > 0.9 * input.ev) errors.push({ field: 'model', message: 'Borrowing is too high: total tranche debt should stay below 90% of the purchase price.' });
    else input.tranches = tr;
  }
  inputs.forEach((id) => $(id).removeAttribute('aria-invalid'));
  document.querySelectorAll('.mini-input').forEach((el) => el.removeAttribute('aria-invalid'));
  let result = null;
  if (!errors.length) {
    try { result = M.lbo(input); } catch (error) {
      if (!(error instanceof M.ModelError)) throw error;
      errors.push({ field: 'model', message: error.message });
    }
  }
  if (errors.length) {
    errors.forEach((e) => {
      if (fieldIds[e.field]) $(fieldIds[e.field]).setAttribute('aria-invalid', 'true');
      if (e.index !== undefined) document.querySelectorAll(`[data-key="${e.field}"]`)[e.index]?.setAttribute('aria-invalid', 'true');
    });
    if (alert) { alert.hidden = false; alert.textContent = errors.map((e) => e.message).join(' '); }
    clearOutputs();
    updateEnvelope(NaN);
    currentModel = null;
    $('radial').style.background = 'conic-gradient(#253541 0 100%)';
    if ($('modelStatus')) $('modelStatus').textContent = 'NEEDS ATTENTION';
    return;
  }
  const notes = [];
  if (result.wipedOut) notes.push('At this exit multiple the sale price does not cover net debt: equity is wiped out (0.0x, -100%).');
  if (result.shortfall) notes.push('Cash flow does not cover interest and mandatory repayment in at least one year; the shortfall is assumed drawn on the debt facility.');
  if (alert) { alert.hidden = !notes.length; alert.textContent = notes.join(' '); }
  if ($('modelStatus')) $('modelStatus').textContent = notes.length ? 'CHECK WARNINGS' : 'INPUT CHECKS PASS';
  const { ev, ebitda, hold } = input;
  const irrPct = result.irr * 100;
  result.schedule.forEach((row, year) => {
    const repaid = row.openingDebt - row.closingDebt;
    $(`debtOpen${year}`).textContent = money(row.openingDebt);
    $(`debtSweep${year}`).textContent = repaid >= 0 ? `(${money(repaid)})` : `+${money(-repaid)}`;
    $(`debtClose${year}`).textContent = money(row.closingDebt);
    $(`debtLev${year}`).textContent = mult(row.netLeverage);
  });
  $('entryMultiple').innerHTML = `${mult(result.entryMultiple)} <span>↗</span>`;
  $('entryEquity').textContent = money(result.entryEquity);
  $('exitEquity').textContent = money(result.exitEquity);
  $('valueCreation').textContent = `${result.valueCreation >= 0 ? '+' : ''}${money(result.valueCreation)}`;
  $('moic').textContent = mult(result.moic);
  $('irr').textContent = pct(irrPct);
  $('exitMultiple').textContent = mult(result.exitMultiple);
  const delta = result.exitMultiple - result.entryMultiple;
  if ($('exitExpansion')) $('exitExpansion').textContent = Math.abs(delta) < 0.05 ? 'no multiple expansion' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)}x vs entry`;
  [['tapeEntry', mult(result.entryMultiple)], ['tapeLeverage', mult(input.debtMultiple)], ['tapeIrr', pct(irrPct)], ['tapeMoic', mult(result.moic)], ['tapeExit', mult(result.exitMultiple)]].forEach(([id, value]) => { if ($(id)) $(id).textContent = value; });
  const a = result.attribution;
  const bridge = { entry: result.entryEquity, debt: a.debtPaydown, ebitda: a.ebitdaGrowth, multiple: a.multiple, exit: result.exitEquity };
  const bridgeMax = Math.max(bridge.exit, bridge.entry, 1);
  [['Entry', bridge.entry], ['Debt', bridge.debt], ['Ebitda', bridge.ebitda], ['Multiple', bridge.multiple], ['Exit', bridge.exit]].forEach(([name, value]) => {
    const bar = $(`bar${name}`);
    const label = $(`bridge${name}`);
    if (bar) bar.style.height = `${Math.max(8, (Math.max(value, 0) / bridgeMax) * 100)}%`;
    if (label) label.textContent = money(value);
  });
  currentModel = {
    input, ev, ebitda, entryDebt: result.entryDebt, entryEquity: result.entryEquity, debtPaydown: result.debtPaydown,
    exitDebt: result.exitDebt, exitNetDebt: result.exitNetDebt, exitEbitda: result.exitEbitda, exitEv: result.exitEv, exitEquity: result.exitEquity,
    entryMultiple: result.entryMultiple, exitMultiple: result.exitMultiple, moic: result.moic, irr: irrPct, hold, interest: input.interest * 100,
    growthRate: input.growth[0] * 100, attribution: a, debtSchedule: result.schedule, forecastAll: result.forecast,
    forecastEbitda: result.forecast.slice(0, hold).map((row) => row.ebitda)
  };
  currentModel.net = computeNet(result, hold);
  const fill = Math.max(0, Math.min(irrPct * 3.2, 96));
  $('radial').style.background = `conic-gradient(var(--mint) 0 ${fill}%, #253541 ${fill}% 100%)`;
  $('lastRun').textContent = `Today · ${new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
  updateEnvelope(irrPct);
  updateWorkspaceMetrics();
}

function computeNet(result, hold) {
  try {
    return M.netReturns({ equity: result.entryEquity, exitProceeds: result.exitEquity, hold, feePct: Number(fundState.feePct) / 100, carryPct: Number(fundState.carryPct) / 100, hurdle: Number(fundState.hurdle) / 100, catchUp: !!fundState.catchUp, taxRate: Number(fundState.taxRate) / 100 });
  } catch (error) { if (error instanceof M.ModelError) return { error: error.message }; throw error; }
}

function renderFundDebt() {
  const box = $('fundDebtOut');
  if (!box) return;
  const m = currentModel;
  if (!m) { box.innerHTML = '<p class="workspace-note">Fix the highlighted inputs to see net returns.</p>'; return; }
  const n = m.net;
  const net = n.error ? `<p class="model-alert">${escapeHtml(n.error)}</p>` : `<div class="return-stats"><div><small>GROSS MOIC / IRR</small><strong>${mult(n.grossMoic)} · ${pct(n.grossIrr * 100)}</strong><span>deal level</span></div><div><small>NET MOIC / IRR TO LP</small><strong class="gold">${mult(n.netMoic)} · ${pct(n.netIrr * 100)}</strong><span>after fees, carry, tax</span></div></div>
  <div class="comp-table"><div class="comp-head"><span>Gross to net (USD mm)</span><b>Amount</b></div>${[['LP capital contributed (equity + fees)', n.contributed], ['Management fees', -n.leakage.fees], ['Carried interest to GP', -n.leakage.carry], ['Tax on LP gain', -n.leakage.tax], ['Net to LP at exit', n.lpNet]].map(([k, v]) => `<div class="comp-row"><span>${k}</span><b>${money(v)}</b></div>`).join('')}</div>`;
  const rows = m.debtSchedule;
  const debt = debtState.enabled && rows[0]?.tranches ? `<h3>Tranche balances (closing, USD mm)</h3><div class="comp-table"><div class="comp-head"><span>Tranche</span>${rows.map((r) => `<b>Y${r.year}</b>`).join('')}</div>${rows[0].tranches.map((t, i) => `<div class="comp-row"><span>${escapeHtml(t.name)}</span>${rows.map((r) => `<b>${money(r.tranches[i].closing)}</b>`).join('')}</div>`).join('')}<div class="comp-row"><span>Cash on balance sheet</span>${rows.map((r) => `<b>${money(r.cash)}</b>`).join('')}</div></div>` : '<p class="workspace-note">Multi-tranche debt is off: the cockpit uses one loan sized by the borrowing level.</p>';
  box.innerHTML = net + debt;
}

function fundDebtHtml() {
  const f = fundState;
  const trRows = debtState.tranches.map((t, i) => `<div class="comp-row tranche-row"><input data-tr="${i}" data-f="name" value="${escapeHtml(t.name)}" maxlength="24" aria-label="Tranche ${i + 1} name" /><input data-tr="${i}" data-f="amount" type="number" step="1" value="${escapeHtml(t.amount)}" aria-label="Tranche ${i + 1} amount USD mm" /><input data-tr="${i}" data-f="rate" type="number" step="0.25" value="${escapeHtml(t.rate)}" aria-label="Tranche ${i + 1} interest %" /><input data-tr="${i}" data-f="amortPct" type="number" step="0.5" value="${escapeHtml(t.amortPct)}" aria-label="Tranche ${i + 1} amortisation % a year" /><input data-tr="${i}" data-f="sweep" type="checkbox" ${t.sweep ? 'checked' : ''} aria-label="Tranche ${i + 1} gets cash sweep" /><button type="button" class="button mini" data-tr-del="${i}" aria-label="Remove tranche ${i + 1}">×</button></div>`).join('');
  return `<div class="workspace-help"><strong>Assumptions, clearly labelled</strong><span>Fees, carry, hurdle and tax below are your assumptions, not market data. Defaults (2% fee, 20% carry, 8% hurdle, 0% tax) are a common textbook illustration only. Tax is a flat rate on the LP's gain; real tax depends on investor type and jurisdiction.</span></div>
  <h3>Fund terms (gross to net)</h3><div class="form-grid">
  <label class="field"><span>Management fee <em>% of equity a year</em></span><div class="input-wrap"><input data-fund="feePct" type="number" step="0.25" value="${escapeHtml(f.feePct)}" /><span>%</span></div></label>
  <label class="field"><span>Carried interest <em>GP share of profit</em></span><div class="input-wrap"><input data-fund="carryPct" type="number" step="1" value="${escapeHtml(f.carryPct)}" /><span>%</span></div></label>
  <label class="field"><span>Hurdle <em>preferred return, compounding</em></span><div class="input-wrap"><input data-fund="hurdle" type="number" step="0.5" value="${escapeHtml(f.hurdle)}" /><span>%</span></div></label>
  <label class="field"><span>Tax on LP gain <em>flat assumption</em></span><div class="input-wrap"><input data-fund="taxRate" type="number" step="1" value="${escapeHtml(f.taxRate)}" /><span>%</span></div></label>
  <label class="field"><span>GP catch-up <em>full catch-up after hurdle</em></span><div class="input-wrap"><input data-fund="catchUp" type="checkbox" ${f.catchUp ? 'checked' : ''} /></div></label></div>
  <h3>Debt stack</h3><label class="field"><span><input id="debtEnabled" type="checkbox" ${debtState.enabled ? 'checked' : ''} /> Use multiple tranches instead of one loan <em>listed in repayment priority, senior first; the cash sweep pays down ticked tranches in order</em></span></label>
  <div class="comp-table"><div class="comp-head"><span>Name</span><b>Amount $mm</b><b>Rate %</b><b>Amort %/yr</b><b>Sweep</b><b></b></div>${trRows}</div>
  <button type="button" class="button mini" id="addTranche" ${debtState.tranches.length >= 6 ? 'disabled' : ''}>＋ Add tranche</button>
  <div id="fundDebtOut"></div>`;
}


function shareState() {
  saveCase();
  const c = caseState[activeCase];
  return { ev: c.ev, ebitda: c.ebitda, debtMultiple: c.debtMultiple, interest: c.interest, hold: c.hold, exitMultiple: c.exitIn, growth: c.growth, margin: c.margin, case: activeCase, feePct: fundState.feePct, carryPct: fundState.carryPct, hurdle: fundState.hurdle, taxRate: fundState.taxRate, catchUp: fundState.catchUp ? '1' : '0', tranches: debtState.enabled ? debtState.tranches : undefined };
}

function applyUrlState() {
  const d = M.decodeState(location.search);
  if (!Object.keys(d).length) return;
  if (d.case) activeCase = d.case;
  const map = { ev: 'ev', ebitda: 'ebitda', debtMultiple: 'debtMultiple', interest: 'interest', hold: 'hold', exitMultiple: 'exitIn' };
  Object.entries(map).forEach(([k, id]) => { if (d[k] !== undefined) $(id).value = d[k]; });
  if (d.growth) document.querySelectorAll('[data-key="growth"]').forEach((el, i) => { el.value = d.growth[i]; });
  if (d.margin) document.querySelectorAll('[data-key="margin"]').forEach((el, i) => { el.value = d.margin[i]; });
  ['feePct', 'carryPct', 'hurdle', 'taxRate'].forEach((k) => { if (d[k] !== undefined) fundState[k] = d[k]; });
  if (d.catchUp !== undefined) fundState.catchUp = d.catchUp === '1';
  if (d.tranches) { debtState.enabled = true; debtState.tranches = d.tranches; }
  showToast('Inputs loaded from shared link');
}

function memoLines() {
  const m = currentModel, n = m.net, i = m.input;
  const L = [{ text: 'Rivet - Investment Committee Memo (illustrative)', size: 16, bold: true }, { text: `${caseLabels[activeCase].name} - generated ${new Date().toISOString().slice(0, 10)}`, size: 9 }];
  const sec = (t) => L.push({ text: t, bold: true, size: 11, gap: 10 });
  const kv = (k, v) => L.push({ text: `${k}: ${v}` });
  sec('Transaction'); kv('Purchase enterprise value', `${money(m.ev)} mm`); kv('Entry EBITDA', `${money(m.ebitda)} mm`); kv('Entry multiple', mult(m.entryMultiple)); kv('Entry debt', `${money(m.entryDebt)} mm`); kv('Sponsor equity', `${money(m.entryEquity)} mm`); kv('Hold', `${m.hold} years`); kv('Exit multiple', mult(m.exitMultiple));
  sec('Operating plan'); kv('Revenue growth', i.growth.map((g) => pct(g * 100)).join(', ')); kv('EBITDA margin', i.margin.map((g) => pct(g * 100)).join(', '));
  sec('Debt'); if (debtState.enabled) debtState.tranches.forEach((t) => kv(t.name, `$${t.amount} mm at ${t.rate}%, ${t.amortPct}%/yr amortisation, ${t.sweep ? 'in cash sweep' : 'no sweep'}`)); else kv('Single loan', `${mult(i.debtMultiple)} EBITDA at ${pct(m.interest)}`);
  m.debtSchedule.forEach((r) => kv(`Year ${r.year}`, `opening ${money(r.openingDebt)}, interest ${money(r.interest)}, closing ${money(r.closingDebt)}, cash ${money(r.cash)}`));
  sec('Returns'); kv('Exit equity', `${money(m.exitEquity)} mm`); kv('Gross MOIC / IRR', `${mult(m.moic)} / ${pct(m.irr)}`);
  if (!n.error) { kv('Net MOIC / IRR to LP', `${mult(n.netMoic)} / ${pct(n.netIrr * 100)}`); kv('Fees / carry / tax', `${money(n.leakage.fees)} / ${money(n.leakage.carry)} / ${money(n.leakage.tax)} mm`); }
  sec('Scenarios'); scenarioRows().forEach((r) => kv(caseLabels[r.key].name, r.error ? r.error : `gross ${mult(r.moic)} / ${pct(r.irr * 100)}${r.netIrr === null ? '' : `, net ${mult(r.netMoic)} / ${pct(r.netIrr * 100)}`}`));
  sec('Value creation'); kv('EBITDA growth', money(m.attribution.ebitdaGrowth)); kv('Multiple change', money(m.attribution.multiple)); kv('Net debt reduction', money(m.attribution.debtPaydown)); kv('Fees', money(m.attribution.fees));
  sec('Assumptions and limits');
  L.push({ text: `Pre-interest cash flow = ${FCF_CONVERSION * 100}% of EBITDA. Fund terms: ${fundState.feePct}% fee, ${fundState.carryPct}% carry, ${fundState.hurdle}% hurdle, ${fundState.catchUp ? 'full' : 'no'} catch-up, ${fundState.taxRate}% flat tax on LP gain. All figures are user assumptions and model outputs, not investment advice or market data. Formulas: docs/formulas.md.` });
  return L;
}

function fundOptions() {
  return { feePct: Number(fundState.feePct) / 100, carryPct: Number(fundState.carryPct) / 100, hurdle: Number(fundState.hurdle) / 100, catchUp: !!fundState.catchUp, taxRate: Number(fundState.taxRate) / 100 };
}

function scenarioRows() {
  saveCase();
  const cases = {};
  const bad = {};
  Object.keys(caseLabels).forEach((key) => {
    const c = caseState[key];
    const { errors, input } = M.validateDeal({ ...c, exitMultiple: c.exitIn });
    if (errors.length) { bad[key] = errors[0].message; return; }
    if (currentModel?.input.tranches) input.tranches = currentModel.input.tranches;
    cases[key] = input;
  });
  let rows = [];
  try { rows = Object.keys(cases).length ? M.compareScenarios(cases, fundOptions()) : []; } catch (error) {
    if (!(error instanceof M.ModelError)) throw error;
    rows = M.compareScenarios(cases); // fund terms invalid: show gross only
  }
  Object.entries(bad).forEach(([key, error]) => rows.push({ key, error }));
  return rows;
}

function renderCompare() {
  const box = $('compareOut');
  if (!box) return;
  const rows = scenarioRows();
  const metrics = [['Entry equity', (r) => money(r.entryEquity)], ['Entry multiple', (r) => mult(r.entryMultiple)], ['Exit equity', (r) => money(r.exitEquity)], ['Exit net debt', (r) => money(r.exitNetDebt)], ['Gross MOIC', (r) => mult(r.moic)], ['Gross IRR', (r) => pct(r.irr * 100)], ['IRR vs base', (r) => `${r.irrDelta >= 0 ? '+' : ''}${(r.irrDelta * 100).toFixed(1)} pts`], ['Net MOIC to LP', (r) => mult(r.netMoic)], ['Net IRR to LP', (r) => (r.netIrr === null ? '—' : pct(r.netIrr * 100))], ['Warnings', (r) => [r.wipedOut ? 'equity wiped out' : '', r.shortfall ? 'cash shortfall' : ''].filter(Boolean).join(', ') || 'none']];
  box.innerHTML = `<div class="comp-table"><div class="comp-head"><span>USD mm</span>${rows.map((r) => `<b>${escapeHtml(caseLabels[r.key].name)}</b>`).join('')}</div>${metrics.map(([label, f]) => `<div class="comp-row"><span>${label}</span>${rows.map((r) => `<b>${r.error ? (label === 'Warnings' ? escapeHtml(r.error) : '—') : escapeHtml(f(r))}</b>`).join('')}</div>`).join('')}</div>`;
}

function downloadExcel() {
  if (!currentModel) { showToast('Fix the highlighted inputs before exporting'); return; }
  const m = currentModel;
  const r4 = (x) => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : null);
  const scen = scenarioRows();
  const sheets = [
    { name: 'Scenarios', rows: [['Case', 'Entry equity', 'Exit equity', 'Gross MOIC', 'Gross IRR', 'Net MOIC', 'Net IRR', 'Note']].concat(scen.map((r) => [caseLabels[r.key].name, r4(r.entryEquity), r4(r.exitEquity), r4(r.moic), r4(r.irr), r4(r.netMoic), r4(r.netIrr), r.error || ''])) },
    { name: 'Inputs', rows: [['Input', 'Value'], ['Case', caseLabels[activeCase].name], ['Purchase EV (USD mm)', m.ev], ['EBITDA (USD mm)', m.ebitda], ['Entry debt (USD mm)', r4(m.entryDebt)], ['Interest %', m.interest], ['Hold (years)', m.hold], ['Exit multiple', m.exitMultiple], ['Cash conversion of EBITDA', FCF_CONVERSION], ['Management fee %', Number(fundState.feePct)], ['Carry %', Number(fundState.carryPct)], ['Hurdle %', Number(fundState.hurdle)], ['Tax on LP gain %', Number(fundState.taxRate)]].concat(m.input.growth.map((g, i) => [`Revenue growth Y${i + 1} %`, r4(g * 100)]), m.input.margin.map((g, i) => [`EBITDA margin Y${i + 1} %`, r4(g * 100)])) },
    { name: 'Debt schedule', rows: [['Year', 'Opening debt', 'Interest', 'Cash available', 'Mandatory', 'Sweep', 'Drawn', 'Closing debt', 'Cash', 'Net debt']].concat(m.debtSchedule.map((r) => [r.year, r4(r.openingDebt), r4(r.interest), r4(r.cashAvailable), r4(r.mandatory), r4(r.sweep), r4(r.revolverDraw), r4(r.closingDebt), r4(r.cash), r4(r.netDebt)])) }
  ];
  if (m.debtSchedule[0].tranches) sheets.push({ name: 'Tranches', rows: [['Tranche', 'Year', 'Opening', 'Interest', 'Mandatory', 'Sweep', 'Closing']].concat(m.debtSchedule.flatMap((r) => r.tranches.map((t) => [t.name, r.year, r4(t.opening), r4(t.interest), r4(t.mandatory), r4(t.sweep), r4(t.closing)]))) });
  const sens = generateSensitivity();
  sheets.push({ name: 'Sensitivity IRR', rows: [['Exit multiple \\ EBITDA growth %'].concat(sens.growths)].concat(sens.multiples.map((mu, i) => [mu].concat(sens.values[i].map((v) => r4(v / 100))))) });
  if (m.net && !m.net.error) sheets.push({ name: 'Gross to net', rows: [['Line', 'USD mm'], ['LP contributed', r4(m.net.contributed)], ['Management fees', r4(m.net.leakage.fees)], ['Carried interest', r4(m.net.leakage.carry)], ['Tax', r4(m.net.leakage.tax)], ['Net to LP', r4(m.net.lpNet)], ['Net MOIC', r4(m.net.netMoic)], ['Net IRR', r4(m.net.netIrr)]] });
  sheets.push({ name: 'Notes', rows: [['Rivet export'], ['Illustrative model output, not investment advice. Rates in sheets are decimals (0.1 = 10%) unless the label says %.'], ['Formulas: docs/formulas.md in the Rivet repository.'], [`Generated ${new Date().toISOString().slice(0, 10)}`]] });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([window.RivetExcel.build(sheets)], { type: 'application/vnd.ms-excel' }));
  link.download = 'rivet-model.xls';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast('Excel workbook downloaded');
}

function downloadPdf() {
  if (!currentModel) { showToast('Fix the highlighted inputs before exporting'); return; }
  const bin = window.RivetPdf.build(memoLines());
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k += 1) bytes[k] = bin.charCodeAt(k) & 0xff;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  link.download = 'rivet-ic-memo.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast('PDF memo downloaded');
}

function showToast(message) {
  const toast = $('toast');
  toast.firstChild.textContent = message;
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 2400);
}

inputs.forEach((id) => $(id).addEventListener('input', calculate));
document.querySelectorAll('.mini-input').forEach((input) => input.addEventListener('input', calculate));
$('runBtn').addEventListener('click', () => { calculate(); showToast('Underwriting run complete'); });
$('resetBtn').addEventListener('click', () => {
  selectCase('base');
  document.querySelectorAll('.segmented button').forEach((item) => item.classList.toggle('selected', item.dataset.case === 'base'));
  document.querySelectorAll('.segmented button[data-case]').forEach((item) => item.setAttribute('aria-selected', String(item.dataset.case === 'base')));
  updateReadiness();
  showToast('Base case restored — model recalculated');
});
$('exportBtn').addEventListener('click', downloadPdf);
$('excelBtn')?.addEventListener('click', downloadExcel);
$('shareBtn')?.addEventListener('click', () => {
  const url = `${location.origin}${location.pathname}?${M.encodeState(shareState())}`;
  history.replaceState(null, '', url);
  (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => showToast('Share link copied: it holds all inputs')).catch(() => showToast('Link is in the address bar: copy it to share'));
});
$('workspaceContent').addEventListener('input', (event) => {
  const t = event.target;
  if (t.dataset.fund) { fundState[t.dataset.fund] = t.type === 'checkbox' ? t.checked : t.value; calculate(); }
  else if (t.dataset.tr !== undefined) { debtState.tranches[Number(t.dataset.tr)][t.dataset.f] = t.type === 'checkbox' ? t.checked : t.value; calculate(); }
  else if (t.id === 'debtEnabled') { debtState.enabled = t.checked; calculate(); }
});
$('workspaceContent').addEventListener('change', (event) => { if (event.target.type === 'checkbox') event.target.dispatchEvent(new Event('input', { bubbles: true })); });
$('workspaceContent').addEventListener('click', (event) => {
  const t = event.target;
  if (t.id === 'excelBtn2') downloadExcel();
  if (t.id === 'addTranche' && debtState.tranches.length < 6) { debtState.tranches.push({ name: `Tranche ${debtState.tranches.length + 1}`, amount: '0', rate: '9', amortPct: '0', sweep: true }); openWorkspace('funddebt'); calculate(); }
  if (t.dataset.trDel !== undefined && debtState.tranches.length > 1) { debtState.tranches.splice(Number(t.dataset.trDel), 1); openWorkspace('funddebt'); calculate(); }
});
$('downloadBtn').addEventListener('click', () => {
  if (!currentModel) { showToast('Fix the highlighted inputs before exporting'); return; }
  const sensitivity = generateSensitivity();
  const csv = ['Exit Multiple,' + sensitivity.growths.join(',')].concat(sensitivity.multiples.map((multiple, row) => `${multiple.toFixed(1)}x,${sensitivity.values[row].map((irr) => pct(irr)).join(',')}`)).join('\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], {type:'text/csv'}));
  link.download = 'atlas-irr-sensitivity.csv';
  link.click();
  URL.revokeObjectURL(link.href);
  showToast('Sensitivity CSV downloaded');
});
$('scenarioBtn').addEventListener('click', () => {
  const start = performance.now();
  $('scenarioStatus').textContent = 'building deterministic illustrative return envelope…';
  $('scenarioBtn').disabled = true;
  window.setTimeout(() => {
    const base = Number($('irr').textContent.replace('%', ''));
    if (!Number.isFinite(base) || !currentModel) { $('scenarioStatus').textContent = 'fix the highlighted inputs first'; $('scenarioBtn').disabled = false; return; }
    updateEnvelope(base);
    $('scenarioStatus').textContent = `complete · illustrative range · ${((performance.now() - start) / 1000).toFixed(2)}s`;
    $('scenarioBtn').disabled = false;
    showToast('Scenario envelope refreshed');
  }, 650);
});
// ---------- Load a real company (committed SEC snapshot, not live) ----------
const factoryCases = JSON.parse(JSON.stringify(caseState));
const snapshot = window.RivetCompanies;
const fmtMm = (v) => `$${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
let loadedCompany = null;

function selectedCompany() { return snapshot?.companies.find((c) => c.ticker === $('companySelect').value); }

function renderCompanyDetail() {
  const c = selectedCompany();
  const box = $('companyDetail');
  if (!c) { box.innerHTML = ''; return; }
  const rows = [
    ['Revenue', c.revenue.usdMm, c.revenue.tag, c.revenue.period],
    ['Operating income', c.operatingIncome.usdMm, c.operatingIncome.tag, c.operatingIncome.period],
    ['Depreciation and amortization', c.depreciationAmortization.usdMm, c.depreciationAmortization.tag, c.depreciationAmortization.period],
    ['EBITDA (operating income + D&A)', c.ebitda.usdMm, 'derived', c.revenue.period],
    ...c.debt.items.map((i) => [`Debt: ${i.tag}`, i.usdMm, i.tag, i.period]),
    ...c.cash.items.map((i) => [`Cash: ${i.tag}`, -i.usdMm, i.tag, i.period]),
    ['Net debt (debt minus cash)', c.netDebtUsdMm, 'derived', c.filing.fiscalYearEnd]
  ];
  box.innerHTML = `<div class="company-meta"><b>${escapeHtml(c.name)}</b> · Form ${escapeHtml(c.filing.form)} accession ${escapeHtml(c.filing.accession)} · filed ${escapeHtml(c.filing.filed)} · fiscal year ended ${escapeHtml(c.filing.fiscalYearEnd)} · retrieved ${escapeHtml(c.retrievedOn)} · <a href="${escapeHtml(c.verification.documentUrl)}" target="_blank" rel="noreferrer">filing on sec.gov ↗</a></div>
    <div class="company-table"><div class="company-row head"><span>Item (USD mm)</span><span>Value</span><span>XBRL tag</span><span>Period</span></div>${rows.map((r) => `<div class="company-row"><span>${escapeHtml(r[0])}</span><b>${r[1] < 0 ? '(' + fmtMm(-r[1]) + ')' : fmtMm(r[1])}</b><span>${escapeHtml(r[2])}</span><span>${escapeHtml(r[3])}</span></div>`).join('')}
    <div class="company-row"><span>Shares outstanding (10-K cover)</span><b>${c.shares.count.toLocaleString('en-US')}</b><span>${escapeHtml(c.shares.tag)}</span><span>as of ${escapeHtml(c.shares.asOf)}</span></div></div>
    <div class="company-price"><label class="field"><span>Share price you enter <em>USD · not from filings</em></span><div class="input-wrap"><span>$</span><input id="companyPrice" type="number" min="0" step="0.01" placeholder="price" /></div></label><div class="company-ev" id="companyEv">Enter a price to see market cap and enterprise value. Until then the purchase price is a placeholder.</div><button class="button mini" id="useEvBtn" type="button" disabled>Use as purchase price</button></div>`;
}

function updateImpliedEv() {
  const c = selectedCompany();
  const out = $('companyEv'), btn = $('useEvBtn');
  if (!c || !out) return;
  const raw = $('companyPrice').value;
  btn.disabled = true;
  if (raw === '') { out.textContent = 'Enter a price to see market cap and enterprise value. Until then the purchase price is a placeholder.'; return; }
  try {
    const { marketCap, ev } = M.impliedEv({ price: Number(raw), shares: c.shares.count, netDebtMm: c.netDebtUsdMm });
    out.textContent = `Market cap ${fmtMm(marketCap)} mm + net debt ${fmtMm(c.netDebtUsdMm)} mm = EV ${fmtMm(ev)} mm. Price is yours; shares and net debt are from the filing dates shown, so this mixes dates.`;
    btn.dataset.ev = String(Math.round(ev * 10) / 10);
    btn.disabled = false;
  } catch (error) {
    if (!(error instanceof M.ModelError)) throw error;
    out.textContent = error.message;
  }
}

function applyCompany() {
  const c = selectedCompany();
  if (!c) return;
  let f;
  try { f = M.companyInputs(c); } catch (error) {
    if (!(error instanceof M.ModelError)) throw error;
    showToast(error.message);
    return;
  }
  $('ebitda').value = String(f.ebitda);
  $('ev').value = String(f.ev);
  document.querySelectorAll('[data-key="margin"]').forEach((el) => { el.value = f.marginPct.toFixed(1); });
  if (f.growthPct !== null) document.querySelectorAll('[data-key="growth"]').forEach((el) => { el.value = f.growthPct.toFixed(1); });
  loadedCompany = c;
  const note = $('companyNote');
  note.hidden = false;
  note.innerHTML = `<strong>Real filings: ${escapeHtml(c.ticker)}</strong><span>FY ended ${escapeHtml(c.filing.fiscalYearEnd)} · snapshot dated ${escapeHtml(c.retrievedOn)} · not live. EBITDA, growth and margin are reported figures; the purchase price is a placeholder (${f.placeholderMultiple}x EBITDA) and the forecast rows repeat the last reported growth and margin. Returns stay illustrative.</span>`;
  saveCase();
  calculate();
  showToast(`${c.ticker} filings loaded`);
}

function clearLoadedCompany() {
  loadedCompany = null;
  const note = $('companyNote');
  if (note) { note.hidden = true; note.textContent = ''; }
}

if (snapshot && snapshot.companies?.length) {
  $('companySelect').innerHTML = snapshot.companies.map((c) => `<option value="${escapeHtml(c.ticker)}">${escapeHtml(c.name)} (${escapeHtml(c.ticker)})</option>`).join('');
  $('realCompanyLabel').textContent = snapshot.label;
  $('companyCaveat').innerHTML = `<p>${snapshot.notes.map(escapeHtml).join(' ')}</p><p>Left out because their filings could not be mapped cleanly or checked: ${snapshot.excluded.length ? snapshot.excluded.map((e) => `${escapeHtml(e.ticker)} (${escapeHtml(e.reason)})`).join('; ') : 'none'}.</p><p>Rivet's returns remain illustrative. A real company loaded here is a starting point, not a deal view or advice.</p>`;
  renderCompanyDetail();
  $('companySelect').addEventListener('change', renderCompanyDetail);
  $('applyCompanyBtn').addEventListener('click', applyCompany);
  $('companyDetail').addEventListener('input', (event) => { if (event.target.id === 'companyPrice') updateImpliedEv(); });
  $('companyDetail').addEventListener('click', (event) => {
    if (event.target.id !== 'useEvBtn' || event.target.disabled) return;
    $('ev').value = event.target.dataset.ev;
    saveCase();
    calculate();
    showToast('Purchase price set from your share price');
  });
  const panel = $('realCompany');
  const setOpen = (open) => { panel.hidden = !open; $('loadCompanyBtn').setAttribute('aria-expanded', String(open)); };
  $('loadCompanyBtn').addEventListener('click', () => setOpen(panel.hidden));
  $('closeCompanyBtn').addEventListener('click', () => setOpen(false));
  if (location.hash === '#real-company') setOpen(true);
} else {
  $('loadCompanyBtn').hidden = true;
}
$('resetBtn').addEventListener('click', () => {
  if (!loadedCompany) return;
  Object.keys(caseState).forEach((key) => { caseState[key] = JSON.parse(JSON.stringify(factoryCases[key])); });
  clearLoadedCompany();
  selectCase('base');
});

if (location.search) {
  const d = M.decodeState(location.search);
  if (d.case && d.case !== activeCase) selectCase(d.case);
  applyUrlState();
}
calculate();
