// The visitor pass: a finished PNG with everything the gate and the visitor need — who is coming, to meet whom, where and
// when, the QR code to scan, and the rules of the visit. Drawn on an in-memory <canvas>, so it works entirely in the app.
import QRCode from 'qrcode';
import { safeDate, safeTime, serverDate } from './dateUtils';
import { passModel } from './visitorPassModel';

const W = 1080, PAD = 56, INNER = W - PAD * 2;
const INK = '#111827', MUTED = '#6b7280', LINE = '#e5e7eb', SOFT = '#f9fafb', BRAND = '#f47b20', DARK = '#17202e';
const FONT = (size, weight = 400) => `${weight} ${size}px "Segoe UI", Roboto, Arial, sans-serif`;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const box = (ctx, x, y, w, h, r, fill, stroke) => {
  roundRect(ctx, x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
};

/** The text broken into lines no wider than `width`; a very long word is cut, and at most `max` lines are kept. */
function lines(ctx, value, width, max = 3) {
  const out = [];
  let line = '';
  for (let word of String(value ?? '').replace(/\s+/g, ' ').trim().split(' ')) {
    while (word.length > 1 && ctx.measureText(word).width > width) {
      let n = word.length - 1;
      while (n > 1 && ctx.measureText(word.slice(0, n)).width > width) n--;
      if (line) { out.push(line); line = ''; }
      out.push(word.slice(0, n)); word = word.slice(n);
    }
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  if (out.length > max) {
    out.length = max;
    let last = out[max - 1];
    while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
    out[max - 1] = `${last}…`;
  }
  return out;
}
/** Writes wrapped text and returns the height used. */
function text(ctx, value, x, y, { font, color = INK, width = INNER, lineHeight, max = 3, align = 'left' }) {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align;
  const rows = lines(ctx, value, width, max);
  rows.forEach((row, i) => ctx.fillText(row, x, y + i * lineHeight));
  ctx.textAlign = 'left';
  return rows.length * lineHeight;
}

/** A labelled value, with an optional smaller note under it; returns the height used. */
function field(ctx, label, value, x, y, width, { size = 30, max = 3, note = '' } = {}) {
  text(ctx, label.toUpperCase(), x, y + 18, { font: FONT(18, 700), color: MUTED, width, lineHeight: 22, max: 1 });
  let h = 30 + text(ctx, value || '—', x, y + 58, { font: FONT(size, 600), width, lineHeight: size + 10, max });
  if (note) h += 2 + text(ctx, note, x, y + h + 34, { font: FONT(22), color: MUTED, width, lineHeight: 30, max: 3 });
  return h + 14;
}
/** Two fields side by side. */
function pair(ctx, y, left, right) {
  const half = (INNER - 40) / 2;
  const a = field(ctx, left[0], left[1], PAD, y, half, left[2]);
  const b = right ? field(ctx, right[0], right[1], PAD + half + 40, y, half, right[2]) : 0;
  return Math.max(a, b) + 16;
}
/** A shaded panel with a small heading and wrapped text. */
function panel(ctx, y, title, body, { fill, stroke, accent }) {
  ctx.font = FONT(25);
  const rows = lines(ctx, body, INNER - 56, 6);
  const h = 72 + rows.length * 34;
  box(ctx, PAD, y, INNER, h, 16, fill, stroke);
  text(ctx, title.toUpperCase(), PAD + 28, y + 40, { font: FONT(19, 700), color: accent, width: INNER - 56, lineHeight: 24, max: 1 });
  rows.forEach((row, i) => text(ctx, row, PAD + 28, y + 80 + i * 34, { font: FONT(25), width: INNER - 40, lineHeight: 34, max: 1 }));
  return h + 30;
}

// visitor: the Visitor record; location: its AppLocation (for the address); host: the employee being met, if known.
export async function generateVisitorPassImage(visitor, location, host = null) {
  const m = passModel(visitor, { location, host, date: (v) => safeDate(v, 'EEE, dd MMM yyyy'), time: safeTime, stamp: (v) => serverDate(v, true) });
  const [logo, photo, qr] = await Promise.all([
    loadImage('/maxvolt-logo-letterhead.png').catch(() => null),
    visitor.photo_url ? loadImage(visitor.photo_url).catch(() => null) : null,
    m.qr ? QRCode.toDataURL(m.qr, { width: 600, margin: 1, errorCorrectionLevel: 'M' }).then(loadImage) : null,
  ]);

  // drawn on a tall sheet, then cut to the height the content really needs
  const sheet = document.createElement('canvas');
  sheet.width = W; sheet.height = 3200;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, sheet.height);
  ctx.textBaseline = 'alphabetic';

  // ── header: company, title, category ──
  ctx.fillStyle = BRAND; ctx.fillRect(0, 0, W, 14);
  if (logo) {   // the artwork has wide margins: draw only the mark and name
    const sx = logo.width * 0.03, sy = logo.height * 0.12, sw = logo.width * 0.94, sh = logo.height * 0.68, h = 136;
    ctx.drawImage(logo, sx, sy, sw, sh, PAD, 42, h * (sw / sh), h);
  } else text(ctx, 'MaxVolt Energy', PAD, 116, { font: FONT(44, 700), color: BRAND, lineHeight: 50 });
  text(ctx, 'VISITOR PASS', W - PAD, 90, { font: FONT(54, 800), color: DARK, width: 600, lineHeight: 60, align: 'right', max: 1 });
  text(ctx, 'MaxVolt Energy Industries Limited', W - PAD, 126, { font: FONT(22), color: MUTED, width: 600, lineHeight: 28, align: 'right', max: 1 });
  ctx.font = FONT(22, 700);
  const chip = m.category.toUpperCase(), cw = ctx.measureText(chip).width + 44;
  box(ctx, W - PAD - cw, 146, cw, 42, 21, BRAND);
  text(ctx, chip, W - PAD - cw / 2, 175, { font: FONT(22, 700), color: '#ffffff', width: cw, lineHeight: 26, align: 'center', max: 1 });

  // ── status band ──
  let y = 214;
  ctx.fillStyle = m.status.color; ctx.fillRect(0, y, W, 100);
  text(ctx, m.status.title, W / 2, y + 46, { font: FONT(34, 800), color: '#ffffff', lineHeight: 40, align: 'center', max: 1 });
  text(ctx, m.status.note, W / 2, y + 80, { font: FONT(21), color: '#ffffff', lineHeight: 26, align: 'center', max: 1 });
  y += 100 + 40;

  // ── who: photograph (or initials) and identity ──
  const P = 220;
  ctx.save(); roundRect(ctx, PAD, y, P, P, 22); ctx.clip();
  if (photo) {
    const side = Math.min(photo.width, photo.height);
    ctx.drawImage(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side, PAD, y, P, P);
  } else {
    ctx.fillStyle = '#fff1e6'; ctx.fillRect(PAD, y, P, P);
    text(ctx, m.initials, PAD + P / 2, y + P / 2 + 28, { font: FONT(80, 800), color: BRAND, width: P, lineHeight: 84, align: 'center', max: 1 });
  }
  ctx.restore();
  box(ctx, PAD, y, P, P, 22, null, LINE);
  const nx = PAD + P + 36, nw = W - PAD - nx;
  let ny = y + 46;
  ny += text(ctx, m.name, nx, ny, { font: FONT(46, 800), width: nw, lineHeight: 56, max: 2 });
  if (m.company) ny += text(ctx, m.company, nx, ny, { font: FONT(28, 600), color: DARK, width: nw, lineHeight: 40, max: 2 });
  for (const detail of m.contact) ny += text(ctx, detail, nx, ny + 2, { font: FONT(23), color: MUTED, width: nw, lineHeight: 34, max: 1 });
  y = Math.max(y + P, ny - 20) + 34;
  if (m.companions) y += panel(ctx, y, m.companions.title, m.companions.names || 'Names not recorded', { fill: SOFT, stroke: LINE, accent: BRAND });

  // ── the visit ──
  ctx.fillStyle = LINE; ctx.fillRect(PAD, y, INNER, 2); y += 30;
  y += pair(ctx, y, ['Date of visit', m.date, { size: 34, max: 2 }], ['Time', m.timing, { size: 34, max: 2 }]);
  y += pair(ctx, y, ['Person to meet', m.host.name, { note: m.host.details }], ['Purpose of visit', m.purpose, { max: 4 }]);
  y += field(ctx, 'Office location', m.location.name, PAD, y, INNER, { note: m.location.address }) + 16;
  for (let i = 0; i < m.extras.length; i += 2) y += pair(ctx, y, m.extras[i], m.extras[i + 1]);
  if (m.instructions) y += panel(ctx, y, 'Instructions from your host', m.instructions, { fill: '#fff7ed', stroke: '#fdba74', accent: '#c2410c' });

  // ── gate: QR code and Pass ID ──
  const Q = 400, qh = qr ? Q + 170 : 200;
  box(ctx, PAD, y, INNER, qh, 24, SOFT, LINE);
  let qy = y + 34;
  if (qr) {
    box(ctx, (W - Q) / 2 - 12, qy - 12, Q + 24, Q + 24, 18, '#ffffff', LINE);
    ctx.drawImage(qr, (W - Q) / 2, qy, Q, Q);
    qy += Q + 58;
  } else {
    qy += 34;
    text(ctx, m.noQr, W / 2, qy, { font: FONT(28, 700), color: m.status.color, width: INNER - 80, lineHeight: 36, align: 'center', max: 1 });
    qy += 68;
  }
  text(ctx, `PASS ID  ${m.passId}`, W / 2, qy, { font: '700 36px Consolas, "Roboto Mono", monospace', color: DARK, lineHeight: 42, align: 'center', max: 1 });
  if (qr) text(ctx, 'Scan at the gate or kiosk, or give the Pass ID', W / 2, qy + 40, { font: FONT(22), color: MUTED, lineHeight: 28, align: 'center', max: 1 });
  y += qh + 36;

  // ── rules and footer ──
  text(ctx, 'WHILE YOU ARE WITH US', PAD, y + 20, { font: FONT(20, 700), color: BRAND, lineHeight: 24, max: 1 });
  y += 60;
  for (const item of m.rules) {
    ctx.fillStyle = BRAND; ctx.beginPath(); ctx.arc(PAD + 8, y - 8, 5, 0, Math.PI * 2); ctx.fill();
    y += text(ctx, item, PAD + 28, y, { font: FONT(23), color: DARK, width: INNER - 28, lineHeight: 32, max: 3 }) + 8;
  }
  y += 20;
  ctx.fillStyle = DARK; ctx.fillRect(0, y, W, 114);
  text(ctx, 'Valid only for the visit, date and location shown. Not transferable.', W / 2, y + 48, { font: FONT(22, 700), color: '#ffffff', lineHeight: 28, align: 'center', max: 1 });
  text(ctx, m.issued, W / 2, y + 84, { font: FONT(19), color: '#cbd5e1', lineHeight: 24, align: 'center', max: 1 });
  y += 114;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = Math.ceil(y);
  canvas.getContext('2d').drawImage(sheet, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

// ── phones ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// Inside the installed app (a Capacitor WebView) a blob: link with the download attribute does nothing, and the file-sharing
// Web Share API is usually missing. So there the pass image is stored on the server (a plain image link, hard to guess) and
// the link is handed to the phone's own browser to save, or shared as a link (system share sheet, else WhatsApp).
async function isNativeApp() {
  try { const { Capacitor } = await import('@capacitor/core'); return !!Capacitor.isNativePlatform(); } catch { return false; }
}
async function openExternal(url) {
  if (await isNativeApp()) {
    try { const { Browser } = await import('@capacitor/browser'); await Browser.open({ url }); return true; } catch { /* older app build without the plugin */ }
  }
  const w = window.open(url, '_blank');
  if (!w) { window.location.href = url; }
  return true;
}
const hosted = new WeakMap();
async function hostPass(blob, filename) {
  if (hosted.has(blob)) return hosted.get(blob);
  const { base44 } = await import('@/api/base44Client');
  const res = await base44.integrations.Core.UploadFile({ file: new File([blob], filename, { type: blob.type || 'image/png' }) });
  const url = res?.file_url;
  if (!url) throw new Error('The pass could not be prepared. Check your connection and try again.');
  const abs = /^https?:/i.test(url) ? url : `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`;   // the phone browser needs a full address
  hosted.set(blob, abs);
  return abs;
}
const withDownload = (url) => url + (url.includes('?') ? '&' : '?') + 'download=1';

// Save the pass. Desktop / phone browsers download the image directly; the installed app opens a download link in the phone browser.
export async function downloadPass(blob, filename) {
  if (await isNativeApp()) {
    const url = await hostPass(blob, filename);
    await openExternal(withDownload(url));
    return 'opened';
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

// Share the pass: the image itself where the platform allows it, otherwise a link to the image (system share sheet, then WhatsApp).
export async function sharePass(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: title || 'Visitor Pass' }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; /* otherwise fall through to a link */ }
  }
  const url = await hostPass(blob, filename);
  const text = `${title || 'Visitor Pass'} — show this at the gate: ${url}`;
  if (navigator.share) {
    try { await navigator.share({ title: title || 'Visitor Pass', text, url }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  try { await navigator.clipboard?.writeText(url); } catch { /* clipboard not available */ }
  await openExternal(`https://wa.me/?text=${encodeURIComponent(text)}`);
  return 'whatsapp';
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// Uses the Web Share API's file-sharing capability (share the actual
// designed image, not a link) where the platform supports it; falls back to
// a plain download so the user can share manually where it isn't
// (desktop Chrome/Firefox — no navigator.canShare({files}) support there).
export async function shareOrDownloadPass(blob, filename, title) {
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: title || 'Visitor Pass' });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
      // fall through to download on any other share failure
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
