// Shrinking a pdfmake letter until it fits one page (pure).

/** Number of pages in a PDF produced by pdfkit. */
export const pageCount = (buffer) => (Buffer.from(buffer).toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;

const num = (v, s) => Math.round(v * s * 100) / 100;
// vertical spacing shrinks with the text; the left and right margins stay, so the column does not move
const margin = (m, s) => (Array.isArray(m) ? (m.length === 4 ? [m[0], num(m[1], s), m[2], num(m[3], s)] : m.length === 2 ? [m[0], num(m[1], s)] : m) : m);

/** A copy-free, in-place scaling of font sizes, vertical spacing and pictures of freshly built content. */
export function scaleContent(node, s) {
  if (Array.isArray(node)) { for (const n of node) scaleContent(n, s); return node; }
  if (!node || typeof node !== 'object') return node;
  if (typeof node.fontSize === 'number') node.fontSize = num(node.fontSize, s);
  if (node.margin !== undefined) node.margin = margin(node.margin, s);
  if (node.image) {
    if (typeof node.width === 'number') node.width = num(node.width, s);
    if (Array.isArray(node.fit)) node.fit = node.fit.map((v) => num(v, s));
  }
  for (const k of ['stack', 'columns', 'ul', 'ol', 'text']) if (node[k] && typeof node[k] === 'object') scaleContent(node[k], s);
  if (node.table?.body) scaleContent(node.table.body, s);
  return node;
}

export const FIT_SCALES = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45];

/** The largest scale at which `build(scale)` renders on one page; the smallest scale is the last resort. */
export async function fitScale(build, render) {
  for (const s of FIT_SCALES) if (pageCount(await render(build(s))) <= 1) return s;
  return FIT_SCALES[FIT_SCALES.length - 1];
}

/** Renders `build(scale)` at the largest scale that gives one page; the smallest scale is the last resort. */
export async function renderOnOnePage(build, render) {
  let out;
  for (const s of FIT_SCALES) {
    out = await render(build(s));
    if (pageCount(out) <= 1) break;
  }
  return out;
}

/* ── no more pages than the text needs ── */
// from the letter as designed to progressively tighter line spacing, gaps and finally type size
export const LEVELS = [
  { lh: 1.65, space: 1, scale: 1 }, { lh: 1.45, space: 0.85, scale: 1 }, { lh: 1.32, space: 0.7, scale: 1 }, { lh: 1.22, space: 0.6, scale: 1 },
  { lh: 1.2, space: 0.55, scale: 0.95 },                                   // still comfortably readable
  { lh: 1.15, space: 0.45, scale: 0.9 }, { lh: 1.12, space: 0.4, scale: 0.85 }, { lh: 1.1, space: 0.35, scale: 0.8 }, { lh: 1.08, space: 0.3, scale: 0.75 },
];
const LONG_FLOOR = 5;

/** Applies a level to freshly built content (in place). */
export function compact(node, level) {
  const walk = (n) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== 'object') return;
    if (typeof n.lineHeight === 'number') n.lineHeight = Math.min(n.lineHeight, level.lh);
    if (Array.isArray(n.margin) && n.margin.length === 4) n.margin = [n.margin[0], num(n.margin[1], level.space), n.margin[2], num(n.margin[3], level.space)];
    for (const k of ['stack', 'columns', 'ul', 'ol', 'text']) if (n[k] && typeof n[k] === 'object') walk(n[k]);
    if (n.table?.body) walk(n.table.body);
  };
  walk(node);
  return scaleContent(node, level.scale);
}

/**
 * The most generous level that uses no more pages than necessary. A letter that can go on one page is put on one; a long
 * letter is only tightened as far as LONG_FLOOR. `build(level)` returns a document definition.
 */
export async function fitLevel(build, render) {
  const pages = async (i) => pageCount(await render(build(LEVELS[i])));
  const first = await pages(0);
  if (first <= 1) return LEVELS[0];
  const target = (await pages(LEVELS.length - 1)) <= 1 ? 1 : await pages(LONG_FLOOR);
  for (let i = target === first ? 0 : 1; i < LEVELS.length; i++) if (i === 0 || (await pages(i)) <= target) return LEVELS[i];
  return LEVELS[LONG_FLOOR];
}
