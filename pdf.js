/*
 * Tiny dependency-free PDF writer for the Rivet memo (text only, Helvetica, US Letter).
 * Works in the browser (window.RivetPdf) and in Node (require('./pdf.js')).
 * lines: [{text, size?, bold?, gap?}]  -> returns the PDF as a binary string (latin-1).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RivetPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const W = 612, H = 792, MARGIN = 54;
  const esc = (s) => String(s).replace(/[^\x20-\x7e]/g, (c) => ({ '—': '-', '–': '-', '’': "'", '·': '-', '→': '->' }[c] || '?')).replace(/([\\()])/g, '\\$1');

  /** Wrap text to a width using an average Helvetica glyph width (0.5em) - conservative. */
  function wrap(text, size, width) {
    const max = Math.max(10, Math.floor(width / (size * 0.5)));
    const out = [];
    String(text).split('\n').forEach((para) => {
      let line = '';
      para.split(' ').forEach((w) => {
        if ((line + ' ' + w).trim().length > max) { if (line) out.push(line); line = w; } else line = (line + ' ' + w).trim();
      });
      out.push(line);
    });
    return out;
  }

  function build(lines) {
    const pages = [[]];
    let y = H - MARGIN;
    lines.forEach((l) => {
      const size = l.size || 10, lead = size * 1.35;
      y -= l.gap || 0;
      wrap(l.text, size, W - 2 * MARGIN).forEach((t) => {
        if (y - lead < MARGIN) { pages.push([]); y = H - MARGIN; }
        y -= lead;
        pages[pages.length - 1].push(`BT /${l.bold ? 'F2' : 'F1'} ${size} Tf ${MARGIN} ${y.toFixed(2)} Td (${esc(t)}) Tj ET`);
      });
    });
    const objs = [];
    objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    const kids = [];
    pages.forEach((ops, i) => {
      const pageNo = 5 + i * 2, contentNo = pageNo + 1;
      const stream = ops.concat(`BT /F1 8 Tf ${MARGIN} 30 Td (Rivet - illustrative model output, not investment advice - page ${i + 1} of ${pages.length}) Tj ET`).join('\n');
      objs[pageNo] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNo} 0 R >>`;
      objs[contentNo] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
      kids.push(`${pageNo} 0 R`);
    });
    objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
    let out = '%PDF-1.4\n';
    const offsets = [];
    for (let n = 1; n < objs.length; n += 1) { offsets[n] = out.length; out += `${n} 0 obj\n${objs[n]}\nendobj\n`; }
    const xref = out.length;
    out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
    for (let n = 1; n < objs.length; n += 1) out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return out;
  }

  return { build, wrap, esc };
});
