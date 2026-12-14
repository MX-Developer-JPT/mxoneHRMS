/**
 * Maxvolt Energy letterhead — the single official letterhead used by EVERY
 * generated document in the app (letters, offer letters, payslips, Form 16,
 * salary structures, asset handover, job descriptions, exit documents…).
 *
 * The letterhead is the company's own artwork (public/letterhead.jpg, an A4
 * page: header with logo + tagline, footer with registered office / contact /
 * CIN). It is laid down as the page background and the document content is
 * flowed inside the blank area between header and footer. The server-side PDF
 * generators (backend/routes/functions.js makeLetterheadChrome) use the same
 * artwork, so every document looks identical however it is produced.
 */

const BG_URL = (typeof window !== 'undefined' ? window.location.origin : '') + '/letterhead.jpg?v=2';

// Blank band of the artwork (A4 = 210 x 297mm): header ends ~44mm from the top,
// footer rule starts ~265mm. Spacers keep content clear of both on EVERY
// printed page (thead/tfoot repeat per page when printing).
const HEAD_SPACE_MM = 48;
const FOOT_SPACE_MM = 38;
const SIDE_PAD_MM = 15;

export function letterheadStyles() {
  return `
    @page { margin: 0; size: A4; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 11px; color: #1a1a1a; background: #e5e7eb; }

    /* Full-page artwork, repeated behind every printed page. */
    .lh-bg { display: none; }
    .lh-bg img { width: 100%; height: 100%; display: block; }

    /* On screen the sheet is one continuous page: the header artwork at the
       top, the footer artwork at the very end (a repeated page background
       would slice through the middle of a long document). Printing switches
       to the per-page fixed artwork below. */
    .lh-sheet {
      position: relative; width: 210mm; margin: 0 auto; background: #fff;
      box-shadow: 0 2px 12px rgba(0,0,0,.18);
    }
    .lh-sheet::before, .lh-sheet::after {
      content: ''; position: absolute; left: 0; width: 100%; pointer-events: none;
      background-image: url('${BG_URL}'); background-size: 210mm 297mm; background-repeat: no-repeat;
    }
    .lh-sheet::before { top: 0; height: ${HEAD_SPACE_MM}mm; background-position: left top; }
    .lh-sheet::after { bottom: 0; height: ${FOOT_SPACE_MM}mm; background-position: left bottom; }
    .lh-page { width: 100%; border-collapse: collapse; min-height: 297mm; }
    .lh-page td { padding: 0; vertical-align: top; }
    .lh-head-space { height: ${HEAD_SPACE_MM}mm; }
    .lh-foot-space { height: ${FOOT_SPACE_MM}mm; }
    .lh-page td.lh-content { padding: 0 ${SIDE_PAD_MM}mm; }

    @media print {
      html, body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .lh-bg { display: block; position: fixed; top: 0; left: 0; width: 210mm; height: 297mm; z-index: 0; }
      .lh-sheet { width: 100%; margin: 0; box-shadow: none; background: none; position: relative; z-index: 1; }
      .lh-sheet::before, .lh-sheet::after { display: none; }
      .lh-page { min-height: 0; }
      .no-print { display: none !important; }
    }
  `;
}

/**
 * Forces a letter onto ONE A4 page. Wrap the body (not the letterhead) in this: the artwork leaves a fixed blank band between
 * header and footer, so the content is measured against that band and shrunk (CSS zoom, never below 50%) until it fits —
 * whatever the number of assets or the length of the remarks. Re-measures when images (stamp, signature) finish loading and
 * right before printing, so the print preview and the printed page agree.
 */
export function fitOnOnePage(innerHtml) {
  const bandMm = 297 - HEAD_SPACE_MM - FOOT_SPACE_MM - 3;   // 3 mm breathing room above the footer artwork
  return `<div id="lh-fit">${innerHtml}</div>
<script>
(function () {
  var MAX = ${bandMm} * 96 / 25.4;
  function fit() {
    var el = document.getElementById('lh-fit'); if (!el) return;
    el.style.zoom = 1;
    var h = el.getBoundingClientRect().height;
    if (h > MAX) el.style.zoom = Math.max(0.5, MAX / h).toFixed(3);
  }
  fit();
  window.addEventListener('load', fit);
  window.addEventListener('beforeprint', fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  setTimeout(fit, 300); setTimeout(fit, 1200);
})();
</script>`;
}

/* Closes a letter up until it uses no more printed pages than it needs: line spacing and gaps first, type size only when
   that saves a page. Blocks marked data-one="1" must fit on a single page. */
function printFitter() {
  const bandMm = 297 - HEAD_SPACE_MM - FOOT_SPACE_MM - 4;
  return `<script>
(function () {
  var MAX = ${bandMm} * 96 / 25.4;
  var LEVELS = [[0, 1, 1], [1.55, 0.85, 1], [1.4, 0.7, 1], [1.3, 0.6, 1], [1.25, 0.55, 0.95], [1.2, 0.45, 0.9], [1.18, 0.4, 0.85], [1.15, 0.35, 0.8], [1.12, 0.3, 0.74], [1.1, 0.25, 0.66], [1.1, 0.2, 0.58], [1.1, 0.2, 0.5]];
  var LONG_FLOOR = 5, LAST_READABLE = 8;
  function items(el) {
    if (!el.mxItems) el.mxItems = [].filter.call(el.querySelectorAll('*'), function (n) { return !n.closest('.mx-signatory') || n.classList.contains('mx-signatory'); }).map(function (n) {
      var s = getComputedStyle(n);
      return { n: n, top: parseFloat(s.marginTop) || 0, bottom: parseFloat(s.marginBottom) || 0, line: n.style.lineHeight };
    });
    return el.mxItems;
  }
  function apply(el, l) {
    items(el).forEach(function (x) {
      if (x.n.classList.contains('mx-signatory')) return;
      x.n.style.lineHeight = l[0] ? String(l[0]) : x.line;
      if (l[1] !== 1) { x.n.style.marginTop = (x.top * l[1]) + 'px'; x.n.style.marginBottom = (x.bottom * l[1]) + 'px'; }
      else { x.n.style.marginTop = x.top + 'px'; x.n.style.marginBottom = x.bottom + 'px'; }
    });
    el.style.zoom = l[2];
    var h = el.getBoundingClientRect().height;
    return h <= MAX ? 1 : Math.ceil(h / (MAX * 0.95));
  }
  function fitBlock(el) {
    items(el);
    if (el.firstElementChild) el.firstElementChild.style.maxWidth = 'none';
    var one = el.getAttribute('data-one') === '1';
    if (apply(el, LEVELS[0]) <= 1) return;
    var last = one ? LEVELS.length - 1 : LAST_READABLE;
    var target = one || apply(el, LEVELS[LAST_READABLE]) <= 1 ? 1 : apply(el, LEVELS[LONG_FLOOR]);
    for (var i = 0; i <= last; i++) if (apply(el, LEVELS[i]) <= target) return;
  }
  function fit() { [].forEach.call(document.querySelectorAll('.lh-part'), fitBlock); }
  fit();
  window.addEventListener('load', fit);
  window.addEventListener('beforeprint', fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  setTimeout(fit, 300); setTimeout(fit, 1200);
})();
</script>`;
}

/** Any letter: no printed page more than its text needs. */
export function fitLetter(innerHtml) {
  return `<div class="lh-part" style="display:flow-root">${innerHtml}</div>${printFitter()}`;
}

/**
 * A letter with an annexure (increment, salary revision) prints on exactly TWO pages: the letter up to the annexure box on
 * the first, the box and whatever follows it on the second. A letter without an annexure box is fitted as any other.
 */
export function fitLetterAndAnnexure(innerHtml) {
  const doc = new DOMParser().parseFromString(innerHtml, 'text/html');
  const box = doc.body.querySelector('.mx-annexure-box');
  if (!box) return fitLetter(innerHtml);
  const parent = box.parentElement;
  const second = parent.cloneNode(false);   // keeps the letter's font settings
  while (box.nextSibling) second.appendChild(box.nextSibling);
  second.insertBefore(box, second.firstChild);
  box.style.pageBreakBefore = 'auto';
  return `<div class="lh-part" data-one="1" style="display:flow-root">${doc.body.innerHTML}</div>
<div class="lh-part" data-one="1" style="display:flow-root;break-before:page;page-break-before:always">${second.outerHTML}</div>${printFitter()}`;
}

export function letterheadHeader() {
  return `<div class="lh-bg"><img src="${BG_URL}" alt="" /></div>`;
}

export function letterheadFooter() {
  return '';
}

/**
 * Returns the full letterhead HTML string without opening any window.
 */
export function buildLetterheadHtml(title, contentHtml, extraStyles = '', opts = {}) {
  // opts.letterhead === false -> the SAME page geometry (so the text sits exactly where it would on the letterhead) but no
  // artwork: for printing on the company's pre-printed letterhead paper. opts.toolbar === false hides the Print bar.
  const plain = opts.letterhead === false;
  const noArt = plain ? '.lh-bg { display: none !important; } .lh-sheet::before, .lh-sheet::after { display: none !important; }' : '';
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    ${letterheadStyles()}
    ${noArt}
    ${extraStyles}
  </style>
</head>
<body>
${plain ? '' : letterheadHeader()}
<div class="lh-sheet">
  <table class="lh-page">
    <thead><tr><td><div class="lh-head-space"></div></td></tr></thead>
    <tbody><tr><td class="lh-content">${contentHtml}</td></tr></tbody>
    <tfoot><tr><td><div class="lh-foot-space"></div></td></tr></tfoot>
  </table>
</div>
${opts.toolbar === false ? '' : `<div class="no-print" style="text-align:center;padding:14px;background:#f9fafb;border-top:1px solid #e5e7eb;">
  <button onclick="window.print()" style="background:#111;color:#fcd116;padding:9px 28px;border:none;border-radius:6px;font-size:13px;cursor:pointer;font-weight:bold;">🖨️ Print / Save as PDF</button>
</div>`}
</body>
</html>`;
}

/**
 * Opens (or downloads) a base64-encoded PDF via a blob URL + a synthetic
 * <a> click — NOT window.open(). window.open() called after an `await`
 * (as every PDF-generating call here is) is no longer inside the click
 * event's user-gesture window, so most browsers silently block it as a
 * popup with no visible error. An anchor click, by contrast, is reliably
 * allowed even when triggered from an async handler — this is the pattern
 * that actually works for "Preview"/"Download PDF" buttons in this app.
 */
export function openPdfBlob(base64, filename, { download = false, type = 'application/pdf' } = {}) {
  if (!base64) return;
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  if (download) a.download = filename || 'document.pdf';
  else { a.target = '_blank'; a.rel = 'noopener'; }
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Wraps content in a full letterhead page and opens a print window.
 *
 * `existingWin` lets a caller pass an ALREADY-open window (opened
 * synchronously, in direct response to the click, before any async data
 * fetch) instead of this function opening one itself. That matters: most
 * callers here fetch the document's data via an async functions.invoke()
 * first and only call this afterward — by the time that promise resolves,
 * enough browsers no longer treat window.open() as tied to the original
 * user gesture and silently block it (no exception, `win` is just null),
 * which used to throw here (`win.document.write` on null) the instant a
 * user's browser did that — caught by the caller's try/catch and logged to
 * console, with nothing at all shown to the user, who just saw the
 * button's loading state reset with no explanation. Falls back to opening
 * its own window (the original behavior) when no existingWin is passed, and
 * still guards against a null result either way instead of throwing.
 */
export function openLetterheadPrintWindow(title, contentHtml, extraStyles = '', autoPrint = true, existingWin = null) {
  const html = buildLetterheadHtml(title, contentHtml, extraStyles);
  const win = existingWin || window.open('', '_blank', 'width=900,height=720');
  if (!win || win.closed) return null;
  win.document.write(html);
  win.document.close();
  if (autoPrint) setTimeout(() => { try { win.print(); } catch { /* window may have been closed by the user already */ } }, 500);
  return win;
}