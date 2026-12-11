/*
 * Dependency-free Excel export: SpreadsheetML 2003 XML (.xls), which Excel, Numbers and
 * LibreOffice open with several sheets, typed numbers and bold headers.
 * sheets: [{name, rows: [[cell, ...], ...]}], cell = string | number | null. First row is bold.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RivetExcel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  // Excel sheet names: max 31 chars, none of : \ / ? * [ ]
  const sheetName = (n, i) => (String(n).replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`);
  // Guard against formula injection when the file is opened: text starting with = + - @ is prefixed.
  const safeText = (s) => (/^[=+\-@]/.test(s) ? `'${s}` : s);

  function cell(v, header) {
    const style = header ? ' ss:StyleID="h"' : '';
    if (typeof v === 'number' && Number.isFinite(v)) return `<Cell${style}><Data ss:Type="Number">${v}</Data></Cell>`;
    if (v === null || v === undefined || (typeof v === 'number')) return `<Cell${style}/>`;
    return `<Cell${style}><Data ss:Type="String">${xml(safeText(String(v)))}</Data></Cell>`;
  }

  function build(sheets) {
    if (!Array.isArray(sheets) || !sheets.length) throw new Error('At least one sheet is required.');
    const used = new Set();
    const body = sheets.map((s, i) => {
      let name = sheetName(s.name, i);
      while (used.has(name)) name = `${name.slice(0, 28)}_${i}`;
      used.add(name);
      const rows = s.rows.map((r, ri) => `<Row>${r.map((v) => cell(v, ri === 0)).join('')}</Row>`).join('');
      return `<Worksheet ss:Name="${xml(name)}"><Table>${rows}</Table></Worksheet>`;
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n'
      + '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'
      + '<Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles>' + body + '</Workbook>\n';
  }
  return { build, sheetName, safeText };
});
