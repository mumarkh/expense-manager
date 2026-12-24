'use strict';
/* Draws the statement layout as an A4 PDF, with the statement header on every page.
   Written by hand to keep the app free of outside code. The file is plain ASCII, so it can travel as text.
   English text uses the PDF's built-in Helvetica. Other scripts (Urdu, emoji) are not in that font,
   so the phone draws that text and it is placed as a small picture. */

const PDF_WIDTHS = {
  F1: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
  F2: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584],
}; // Helvetica and Helvetica-Bold, characters 32 to 126, in thousandths of the font size

function statementPdf(l) {
  const W = 595, H = 842, M = 36, PAD = 6, BOTTOM = H - 58; // points; y runs down from the top until drawn
  const pages = [], images = [];
  let out, y;
  const n = v => String(Math.round(v * 100) / 100);
  const rgb = hex => [1, 3, 5].map(i => n(parseInt(hex.substr(i, 2), 16) / 255)).join(' ');
  const color = name => STATEMENT_COLORS[name || 'ink'];
  const plain = t => /^[\x20-\x7e]*$/.test(t);
  const clean = t => String(t ?? '').replace(/\s+/g, ' ').trim();

  const pen = document.createElement('canvas').getContext('2d');
  const font = (size, bold) => `${bold ? 'bold ' : ''}${size}px sans-serif`;
  const width = (t, size, bold) => {
    if (plain(t)) return [...t].reduce((s, c) => s + PDF_WIDTHS[bold ? 'F2' : 'F1'][c.charCodeAt(0) - 32], 0) * size / 1000;
    pen.font = font(size, bold);
    return pen.measureText(t).width;
  };

  /** Splits text into lines that fit `max`, breaking inside a word only if the word alone is too long. */
  function wrap(t, size, bold, max) {
    const lines = [];
    let line = '';
    for (const word of clean(t).split(' ')) {
      const joined = line ? line + ' ' + word : word;
      if (width(joined, size, bold) <= max) { line = joined; continue; }
      if (line) lines.push(line);
      line = '';
      for (const ch of word) {
        if (line && width(line + ch, size, bold) > max) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    return [...lines, line];
  }

  /** Text that Helvetica cannot show, drawn at three times its size on the row's background color. */
  function picture(t, x, base, size, bold, col, back) {
    const w = Math.ceil(width(t, size, bold)) + 2, h = Math.ceil(size * 1.6), k = 3, key = [t, size, bold, col, back].join('|');
    const place = i => out.push(`q ${w} 0 0 ${h} ${n(x - 1)} ${n(H - base - h + size * 1.15)} cm /I${i} Do Q`);
    const same = images.findIndex(im => im.key === key);
    if (same >= 0) return place(same);
    const cv = document.createElement('canvas');
    cv.width = w * k; cv.height = h * k;
    const c = cv.getContext('2d');
    c.scale(k, k);
    c.fillStyle = back; c.fillRect(0, 0, w, h);
    c.fillStyle = col; c.font = font(size, bold); c.fillText(t, 1, size * 1.15);
    const data = atob(cv.toDataURL('image/jpeg', .7).split(',')[1]);
    images.push({ key, w: cv.width, h: cv.height, hex: Array.from(data, ch => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('') + '>' });
    place(images.length - 1);
  }

  function text(t, x, base, { size = 9, bold = false, col = color(), right = false, back = '#ffffff' } = {}) {
    t = clean(t);
    if (!t) return;
    if (right) x -= width(t, size, bold);
    if (!plain(t)) return picture(t, x, base, size, bold, col, back);
    out.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(col)} rg ${n(x)} ${n(H - base)} Td (${t.replace(/[\\()]/g, '\\$&')}) Tj ET`);
  }
  const fill = (x, top, w, h, col) => out.push(`${rgb(col)} rg ${n(x)} ${n(H - top - h)} ${n(w)} ${n(h)} re f`);

  function newPage() {
    out = [];
    pages.push(out);
    text('Expense Manager', M + PAD, 46, { col: color('muted') });
    text(l.heading || 'Account statement', M + PAD, 66, { size: 17, bold: true, col: color('brand') });
    const lines = [...(l.email ? ['Sent to ' + l.email] : []), 'All amounts in PKR'];
    text(l.period, W - M - PAD, 66 - lines.length * 12, { bold: true, right: true });
    lines.forEach((t, i) => text(t.length > 70 ? t.slice(0, 67) + '...' : t, W - M - PAD, 66 - (lines.length - 1 - i) * 12, { size: 8.5, col: color('muted'), right: true }));
    fill(M, 75, W - 2 * M, 2, color('brand'));
    y = 90;
  }

  /** Works out a row's lines and height for the given columns. */
  function measureRow(r, cols) {
    let height = 0;
    const cells = r.cells.map((v, i) => {
      const c = typeof v === 'string' ? { text: v } : v, bold = !!(r.total || r.bold || c.bold);
      const max = cols[i].width - 2 * PAD - (c.indent ? 12 : 0);
      const lines = wrap(c.text, 9, bold, max).map(t => ({ t, size: 9, bold, col: color(c.color) }));
      if (c.sub) lines.push(...wrap(c.sub, 8, false, max).map(t => ({ t, size: 8, col: color('muted') })));
      height = Math.max(height, lines.length * 11 + 8);
      return { lines, indent: c.indent ? 12 : 0 };
    });
    return { r, cells, height };
  }

  function drawRow({ r, cells, height }, cols) {
    const back = r.total ? color('soft') : '#ffffff';
    if (r.total) fill(M, y, W - 2 * M, height, back);
    cells.forEach((c, i) => c.lines.forEach((line, k) => {
      const col = cols[i];
      text(line.t, col.right ? col.x + col.width - PAD : col.x + PAD + c.indent, y + 12.5 + k * 11, { ...line, right: col.right, back });
    }));
    fill(M, y + height - .5, W - 2 * M, .5, color('line'));
    y += height;
  }

  /** A section shown as blocks, four to a row: the name with the amount below it, and the share large at the side. */
  function drawBlocks(x) {
    const gap = 4, w = (W - 2 * M - 3 * gap) / 4, big = 18;
    const room = b => w - 3 * PAD - width(b.sub, big, true); // left of the share
    const rows = blockRows(x.blocks).map(blocks => {
      const names = blocks.map(b => (b ? wrap(b.label, 8.5, false, room(b)) : []));
      return { blocks, names, height: Math.max(...names.map(t => t.length)) * 10 + 24 };
    });
    if (y + 19 + rows[0].height > BOTTOM) newPage();
    sectionHead(x, [], false);
    for (const { blocks, names, height } of rows) {
      if (y + height > BOTTOM) { newPage(); sectionHead(x, [], true); }
      blocks.forEach((b, i) => {
        if (!b) return;
        const left = M + i * (w + gap), back = color(b.dark ? 'brand' : 'soft'), small = color(b.dark ? 'onDark' : 'muted');
        fill(left, y, w, height, back);
        names[i].forEach((t, k) => text(t, left + PAD, y + 12 + k * 10, { size: 8.5, col: small, back }));
        const base = y + 12 + names[i].length * 10;
        const strong = b.dark ? '#ffffff' : color();
        text(b.value, left + PAD, base + 3, { size: Math.min(11.5, Math.floor(room(b) / width(b.value, 1, true) * 10) / 10), bold: true, col: strong });
        text(b.sub, left + w - PAD, y + height / 2 + big * .36, { size: big, bold: true, col: strong, right: true });
      });
      y += height + gap;
    }
    y -= gap;
  }

  function sectionHead(x, cols, continued) {
    const name = wrap(x.title, 12, true, 340)[0];
    text(name + (continued ? ' (continued)' : ''), M + PAD, y + 12, { size: 12, bold: true, col: color('brand') });
    if (!continued) text(x.note, W - M - PAD, y + 12, { size: 8.5, col: color('muted'), right: true });
    y += 19;
    if (!cols.some(c => c.label)) return;
    for (const c of cols) text(c.label, c.right ? c.x + c.width - PAD : c.x + PAD, y + 10, { size: 8.5, bold: true, col: color('muted'), right: c.right });
    fill(M, y + 15, W - 2 * M, 1.5, color('brand'));
    y += 17;
  }

  newPage();
  fill(M, y, W - 2 * M, 42, color('soft'));
  l.summary.forEach((b, i) => {
    const x = M + PAD + i * (W - 2 * M) / 4;
    text(b.label, x, y + 16, { size: 8.5, col: color('muted') });
    text(b.value, x, y + 32, { size: 12, bold: true, col: color(b.color) });
  });
  y += 42;

  for (const x of l.sections) {
    if (x.blocks) { y += 22; drawBlocks(x); continue; }
    let at = M;
    const cols = x.cols.map(c => { const w = c.w * (W - 2 * M), col = { ...c, x: at, width: w }; at += w; return col; });
    const rows = x.rows.map(r => measureRow(r, cols));
    const tall = (from, to) => rows.slice(from, to).reduce((s, r) => s + r.height, 0);
    y += 22;
    if (y + 36 + tall(0, 3) > BOTTOM) newPage(); // a heading stays with its first rows
    sectionHead(x, cols, false);
    rows.forEach((r, i) => {
      // The totals at the end stay together, with the last entry above them.
      const need = i && i === rows.length - 3 ? tall(i) : r.height;
      if (y + need > BOTTOM) { newPage(); sectionHead(x, cols, true); }
      drawRow(r, cols);
    });
  }

  pages.forEach((p, i) => {
    out = p;
    l.footer.forEach((t, k) => text(t, M + PAD, H - 34 + k * 10, { size: 7.5, col: color('muted') }));
    text(`Page ${i + 1} of ${pages.length}`, W - M - PAD, H - 24, { size: 7.5, col: color('muted'), right: true });
  });

  // Objects: 1 catalog, 2 page list, 3 and 4 fonts, 5 title, then pictures, then each page and its drawing.
  const firstPage = 6 + images.length;
  const stream = (dict, data) => `<< ${dict}/Length ${data.length} >>\nstream\n${data}\nendstream`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstPage + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    `<< /Title (${l.title}) >>`,
    ...images.map(im => stream(`/Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] `, im.hex)),
    ...pages.flatMap((p, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${firstPage + 2 * i + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${images.map((_, k) => `/I${k} ${6 + k} 0 R`).join(' ')} >> >> >>`,
      stream('', p.join('\n'))]),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = pdf.length;
  return `${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
