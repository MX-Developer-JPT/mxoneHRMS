// Search, filters and spreadsheet-import reading for Asset Tracking. No app imports, so it can be tested with plain node.

export const ASSIGNED = ['assigned', 'signed'];
export const STATUS_OPTIONS = [
  ['available', 'Available'], ['assigned', 'Assigned'], ['under_repair', 'Under repair'], ['discarded', 'Discarded'], ['lost', 'Lost / missing'],
];
export const statusText = (s) => String(s || 'available').replace('_', ' ');

const low = (v) => String(v ?? '').toLowerCase();

/** Free-text search over everything written on an asset: IDs, names, every specification, vendor, invoice and the holder. */
export function matchesSearch(asset, query, holderText = '') {
  const q = low(query).trim();
  if (!q) return true;
  const hay = [asset.asset_name, asset.asset_id, asset.serial_number, asset.model_number, asset.specification, asset.accessories, asset.vendor_name,
    asset.invoice_number, asset.common_location, asset.notes, holderText, ...Object.values(asset.specs || {})];
  return hay.some((v) => low(v).includes(q));
}

export const isOverdue = (a, today) => ASSIGNED.includes(a.status) && !!a.return_date && String(a.return_date).slice(0, 10) < today;

/** 'assigned' includes assets whose letter has been signed. */
export function matchesFilters(a, { status = 'all', condition = 'all', typeId = '', department = 'all' } = {}, holderDepartment = '', today = '') {
  if (status === 'assigned' && !ASSIGNED.includes(a.status)) return false;
  if (status === 'overdue' && !isOverdue(a, today)) return false;
  if (!['all', 'assigned', 'overdue'].includes(status) && (a.status || 'available') !== status) return false;
  if (condition !== 'all' && a.condition !== condition) return false;
  if (typeId && a.asset_type_id !== typeId) return false;
  if (department !== 'all' && holderDepartment !== department) return false;
  return true;
}

// ── spreadsheet import ──
export const IMPORT_ALIASES = {
  personName: ['name', 'employee name'],
  designation: ['designation'],
  department: ['department'],
  category: ['system', 'assest', 'asset', 'asset type', 'asset_type_name', 'asset type name', 'category'],
  usageState: ['used/sphare', 'used/spare'],
  location: ['location', 'address'],
  quantity: ['quantity', 'count'],
  serial: ['serial number', 'serial no', 'serial_number', 'serialno'],
  spec: ['specification', 'model', 'model number', 'model_number', 'spec', 'lan port', 'port/gb'],
  productId: ['product id', 'product_id'],
  ownership: ['ownership'],
  letterIssued: ['letter issued'],
  putToDate: ['put to date', 'put to use', 'purchase_date', 'purchase date'],
  handoverDate: ['handover date', 'assignment_date', 'assignment date'],
  assetNameLegacy: ['asset_name', 'asset name'],
  purchaseCost: ['purchase_cost', 'purchase cost'],
  vendor: ['vendor', 'vendor_name', 'vendor name', 'supplier'],
  invoice: ['invoice', 'invoice_number', 'invoice no', 'invoice number'],
  warrantyExpiry: ['warranty_expiry', 'warranty expiry'],
  notesCol: ['notes', 'remarks', 'remark'],
  condition: ['condition'],
};
// Short words that appear inside other headings ("asset_name" contains "asset" and "name"): only a whole heading counts.
const EXACT_ONLY = new Set(['name', 'asset', 'assest', 'system', 'model', 'spec', 'count', 'address', 'location', 'vendor', 'invoice']);

export const normHeader = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.+$/g, '');

/** The header row among the first 10, with a field → column map. Exact headings are matched first, then partial ones. */
export function detectHeaderRow(rawRows) {
  let best = null;
  for (let r = 0; r < Math.min(10, rawRows.length); r++) {
    const cells = (rawRows[r] || []).map(normHeader);
    const colMap = {}; const used = new Set();
    const take = (test) => cells.forEach((h, c) => {
      if (!h || used.has(c)) return;
      for (const [field, aliases] of Object.entries(IMPORT_ALIASES)) {
        if (colMap[field] === undefined && aliases.some((a) => test(h, a))) { colMap[field] = c; used.add(c); return; }
      }
    });
    take((h, a) => h === a);
    take((h, a) => !EXACT_ONLY.has(a) && h.includes(a));
    const matched = Object.keys(colMap).length;
    if (matched >= 2 && (!best || matched > best.matched)) best = { rowIdx: r, colMap, matched };
  }
  return best;
}

const pad = (n) => String(n).padStart(2, '0');
/** A cell as YYYY-MM-DD: real dates, Excel serial numbers, 2026-01-15, 15/01/2026, 15-Jan-2026. Unreadable → ''. */
export function importDate(v) {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const d = new Date(v.getTime() + 12 * 3600 * 1000);          // spreadsheet dates land a few seconds either side of midnight
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (typeof v === 'number') return v > 20000 && v < 60000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10) : '';
  const s = String(v ?? '').trim();
  const valid = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : '');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);       // day first, as written in India
  if (m) return valid(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ ,-]+(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()) + 1;
    return month ? valid(+m[3] < 100 ? 2000 + +m[3] : +m[3], month, +m[1]) : '';
  }
  return '';
}
