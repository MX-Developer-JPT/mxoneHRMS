// Item distribution — every `di_*` function (dispatched from functions.js).
//
// The receptionist (front desk admin) hands out items such as jackets, T-shirts and raincoats. Each hand-over is one record
// (employee, item, size, quantity, date, who gave it). No letter is produced. Records are kept, searchable and exportable.
//
//   di_items       the item list with its sizes (seeded on first use)
//   di_item_save   add / change / switch off an item and its sizes
//   di_people      employees to choose from, with what each already has
//   di_issue       record one or more items for one employee
//   di_list        the register (filters: text, item, dates, employee)
//   di_cancel      cancel a wrong entry (kept, marked, not counted)
//   di_mine        what the signed-in employee has received
//   di_import      bring in a paper register (preview first, then commit)
//   di_export      the whole register as Excel
//
// ItemIssue and IssueItem are PRIVATE entity types: only these functions touch them.
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';

const MANAGE = ['front_desk_admin', 'hr', 'admin'];
const VIEW = [...MANAGE, 'management'];
const fail = (res, error, code = 400) => res.status(code).json({ success: false, error });
const jparse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const LETTER = ['S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
const DEFAULT_ITEMS = [
  { name: 'Jacket', sizes: LETTER }, { name: 'T-shirt', sizes: LETTER }, { name: 'Raincoat', sizes: LETTER }, { name: 'Cap', sizes: [] },
  { name: 'Safety shoes', sizes: ['6', '7', '8', '9', '10', '11', '12'] },
];

async function rolesOf(cu) { const u = await one('SELECT role, custom_role, full_name, email FROM users WHERE id=$1', [cu.id]); return { roles: u ? [u.role, u.custom_role].filter(Boolean) : [], name: u?.full_name || u?.email || '' }; }
const can = (roles, list) => roles.some((r) => list.includes(r));
const cleanSizes = (s) => [...new Set((Array.isArray(s) ? s : String(s || '').split(/[,;\n]+/)).map((x) => String(x).trim().slice(0, 12)).filter(Boolean))].slice(0, 30);

async function items() {
  let rows = (await all("SELECT id, data FROM entities WHERE type='IssueItem'")).map((r) => ({ ...jparse(r.data), id: r.id }));
  if (!rows.length) {
    for (const it of DEFAULT_ITEMS) { const id = uuidv4(); await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'IssueItem',NULL,'active',$2)", [id, JSON.stringify({ id, name: it.name, sizes: it.sizes, active: true })]); }
    rows = (await all("SELECT id, data FROM entities WHERE type='IssueItem'")).map((r) => ({ ...jparse(r.data), id: r.id }));
  }
  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
const records = async () => (await all("SELECT id, data FROM entities WHERE type='ItemIssue'")).map((r) => ({ ...jparse(r.data), id: r.id }));
async function employee(userId) {
  const r = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [userId]); const d = r ? jparse(r.data) : null;
  const u = await one('SELECT id, full_name, email FROM users WHERE id=$1 AND disabled_at IS NULL', [userId]);
  if (!u) return null;
  return { user_id: userId, name: d?.display_name || u.full_name || u.email, code: d?.employee_code || '', department: d?.department || '', location: d?.work_location || d?.location || '', designation: d?.designation || '', status: d?.status || 'active' };
}

const HANDLERS = {
  async di_items({ cx, res }) {
    if (!can(cx.roles, VIEW)) return fail(res, 'Not allowed', 403);
    return res.json({ success: true, items: await items() });
  },
  async di_item_save({ p, cx, res }) {
    if (!can(cx.roles, MANAGE)) return fail(res, 'Not allowed', 403);
    const name = String(p.name || '').trim().slice(0, 40);
    if (!name) return fail(res, 'Enter the item name');
    const list = await items();
    if (list.some((i) => i.id !== p.id && i.name.toLowerCase() === name.toLowerCase())) return fail(res, 'That item already exists');
    const data = { name, sizes: cleanSizes(p.sizes), active: p.active !== false };
    if (p.id) {
      const cur = list.find((i) => i.id === p.id); if (!cur) return fail(res, 'Item not found', 404);
      await run('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify({ ...cur, ...data }), p.id]);
    } else { const id = uuidv4(); await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'IssueItem',NULL,'active',$2)", [id, JSON.stringify({ id, ...data })]); }
    return res.json({ success: true, items: await items() });
  },
  async di_people({ cx, res }) {
    if (!can(cx.roles, MANAGE)) return fail(res, 'Not allowed', 403);
    const got = new Map();
    for (const r of await records()) if (r.status !== 'cancelled') { const a = got.get(r.user_id) || []; a.push({ item: r.item_name, size: r.size, quantity: r.quantity, date: r.issued_date }); got.set(r.user_id, a); }
    const users = new Map((await all('SELECT id, full_name, email FROM users WHERE disabled_at IS NULL')).map((u) => [u.id, u]));
    const out = [];
    for (const r of await all("SELECT data FROM entities WHERE type='Employee'")) {
      const d = jparse(r.data); if (!d?.user_id || !users.has(d.user_id) || ['left', 'inactive'].includes(d.status)) continue;
      out.push({ user_id: d.user_id, name: d.display_name || users.get(d.user_id).full_name || '', code: d.employee_code || '', department: d.department || '', location: d.work_location || d.location || '', designation: d.designation || '', received: (got.get(d.user_id) || []).sort((a, b) => String(b.date).localeCompare(String(a.date))) });
    }
    return res.json({ success: true, people: out.sort((a, b) => a.name.localeCompare(b.name)) });
  },
  async di_issue({ p, cx, res }) {
    if (!can(cx.roles, MANAGE)) return fail(res, 'Not allowed', 403);
    // someone without a Maxvolt One account (off-roll / contract workers) is recorded by name
    const ext = p.person && !p.user_id ? { name: String(p.person.name || '').trim().slice(0, 80), contact: String(p.person.contact || '').trim().slice(0, 30), department: String(p.person.department || '').trim().slice(0, 60) } : null;
    if (ext && !ext.name) return fail(res, 'Enter the name');
    const emp = ext ? { user_id: null, name: ext.name, code: '', department: ext.department, location: '', designation: 'Off-roll', contact: ext.contact, external: true } : await employee(String(p.user_id || ''));
    if (!emp) return fail(res, 'Choose the employee');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? p.date : istToday();
    if (date > istToday()) return fail(res, 'The date cannot be in the future');
    const lines = Array.isArray(p.lines) ? p.lines : [];
    if (!lines.length) return fail(res, 'Choose at least one item');
    const catalogue = await items();
    const prior = (await records()).filter((r) => (emp.external ? !r.user_id && String(r.employee_name).toLowerCase() === emp.name.toLowerCase() : r.user_id === emp.user_id) && r.status !== 'cancelled');
    const clean = [], again = [];
    for (const l of lines) {
      const it = catalogue.find((i) => i.id === l.item_id && i.active !== false);
      if (!it) return fail(res, 'One of the items is not available');
      const size = String(l.size || '').trim();
      if (it.sizes.length && !it.sizes.includes(size)) return fail(res, `Choose the size for ${it.name}`);
      const quantity = Math.floor(l.quantity === undefined || l.quantity === '' || l.quantity === null ? 1 : Number(l.quantity));
      if (!(quantity >= 1 && quantity <= 20)) return fail(res, `Quantity for ${it.name} must be between 1 and 20`);
      clean.push({ it, size, quantity });
      const had = prior.filter((r) => r.item_id === it.id);
      if (had.length) again.push(`${it.name}${had[0].size ? ` (${had[0].size})` : ''} on ${had[0].issued_date}`);
    }
    if (again.length && !p.confirm) return res.json({ success: false, needs_confirm: true, error: `${emp.name} already received: ${again.join('; ')}. Give again?` });
    const created = [];
    for (const { it, size, quantity } of clean) {
      const id = uuidv4();
      const rec = { id, user_id: emp.user_id, employee_name: emp.name, employee_code: emp.code, department: emp.department, location: emp.location, designation: emp.designation || '', contact: emp.contact || '', external: !!emp.external, item_id: it.id, item_name: it.name, size, quantity,
        issued_date: date, remarks: String(p.remarks || '').trim().slice(0, 200), issued_by: cx.cu.id, issued_by_name: cx.name, status: 'issued', created_at: new Date().toISOString() };
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'ItemIssue',$2,'issued',$3)", [id, emp.user_id || null, JSON.stringify(rec)]);
      created.push(rec);
    }
    if (!emp.external) try {
      const msg = created.map((r) => `${r.item_name}${r.size ? ` (${r.size})` : ''}${r.quantity > 1 ? ` × ${r.quantity}` : ''}`).join(', ');
      await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [uuidv4(), emp.user_id, 'Items received', `You received: ${msg} on ${date}.`, 'info', '/MyItems']);
    } catch { /* the record is what matters */ }
    return res.json({ success: true, records: created });
  },
  async di_list({ p, cx, res }) {
    if (!can(cx.roles, VIEW)) return fail(res, 'Not allowed', 403);
    let rows = await records();
    const q = String(p.q || '').trim().toLowerCase();
    if (q) rows = rows.filter((r) => `${r.employee_name} ${r.employee_code} ${r.department} ${r.item_name} ${r.size}`.toLowerCase().includes(q));
    if (p.item_id) rows = rows.filter((r) => r.item_id === p.item_id);
    if (p.user_id) rows = rows.filter((r) => r.user_id === p.user_id);
    if (p.from) rows = rows.filter((r) => r.issued_date >= p.from);
    if (p.to) rows = rows.filter((r) => r.issued_date <= p.to);
    rows.sort((a, b) => String(b.issued_date).localeCompare(String(a.issued_date)) || String(b.created_at).localeCompare(String(a.created_at)));
    return res.json({ success: true, total: rows.length, records: rows.slice(0, 500) });
  },
  // Bring in a paper register (the front desk's "Distribution Master Sheet"): every sheet with a Code/Name column and a column
  // headed Jacket / Dis. holding values like "Jacket (L)". The date comes from the heading ("Jacket Dis./ 15-12-2026") or the date given.
  async di_import({ p, cx, res }) {
    if (!can(cx.roles, MANAGE)) return fail(res, 'Not allowed', 403);
    if (!p.base64) return fail(res, 'Choose the Excel file');
    const fallback = /^\d{4}-\d{2}-\d{2}$/.test(String(p.default_date || '')) ? p.default_date : istToday();
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(Buffer.from(String(p.base64), 'base64')); } catch { return fail(res, 'That is not a readable Excel (.xlsx) file'); }
    const cell = (v) => String(v == null ? '' : (v.text ?? v.result ?? v)).trim();
    const catalogue = await items();
    const sizeFix = (s) => { const u = s.toUpperCase().replace(/\s/g, ''); return { '3XL': 'XXXL', '2XL': 'XXL' }[u] || u; };
    const emps = [];
    for (const r of await all("SELECT data FROM entities WHERE type='Employee'")) { const d = jparse(r.data); if (d) emps.push(d); }
    const byCode = new Map(emps.filter((d) => d.employee_code).map((d) => [String(d.employee_code).trim().toLowerCase(), d]));
    const byName = new Map(); for (const d of emps) { const k = String(d.display_name || '').trim().toLowerCase(); byName.set(k, byName.has(k) ? null : d); }
    const existing = await records();
    const seen = new Set(existing.filter((r) => r.status !== 'cancelled').map((r) => `${r.user_id || String(r.employee_name).toLowerCase()}|${r.item_id}|${r.issued_date}`));
    const found = [], problems = [];
    for (const ws of wb.worksheets) {
      const head = []; ws.getRow(1).eachCell({ includeEmpty: true }, (c, n) => { head[n] = cell(c.value); });
      const codeCol = head.findIndex((h) => /code/i.test(h || '')), nameCol = head.findIndex((h) => /name/i.test(h || ''));
      const cols = head.map((h, n) => (h && /jacket|t-?shirt|rain|dis\./i.test(h) ? n : 0)).filter(Boolean);
      if (nameCol < 1 || !cols.length) continue;
      const deptCol = head.findIndex((h) => /functional|department/i.test(h || '')), desigCol = head.findIndex((h) => /designation/i.test(h || ''));
      ws.eachRow((row, i) => {
        if (i === 1) return;
        const name = cell(row.getCell(nameCol).value); if (!name) return;
        const code = codeCol > 0 ? cell(row.getCell(codeCol).value) : '';
        for (const c of cols) {
          const raw = cell(row.getCell(c).value); if (!raw) continue;
          const m = /^([A-Za-z][A-Za-z\- ]*?)\s*\(\s*([A-Za-z0-9]+)\s*\)$/.exec(raw);
          const it = m && catalogue.find((x) => x.name.toLowerCase().replace(/[- ]/g, '') === m[1].trim().toLowerCase().replace(/[- ]/g, ''));
          if (!it) { problems.push(`${ws.name} row ${i}: "${raw}" is not an item (size)`); continue; }
          const size = sizeFix(m[2]); if (it.sizes.length && !it.sizes.includes(size)) { problems.push(`${ws.name} row ${i}: size "${m[2]}" is not a ${it.name} size`); continue; }
          const dm = /(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/.exec(head[c] || ''); const date = dm ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : fallback;
          const emp = (code && byCode.get(code.toLowerCase())) || byName.get(name.toLowerCase()) || null;
          const dup = seen.has(`${emp?.user_id || name.toLowerCase()}|${it.id}|${date}`);
          found.push({ sheet: ws.name, row: i, name, code, emp, it, size, date, dup, department: deptCol > 0 ? cell(row.getCell(deptCol).value) : '', designation: desigCol > 0 ? cell(row.getCell(desigCol).value) : '' });
        }
      });
    }
    const fresh = found.filter((f) => !f.dup);
    const summary = { found: found.length, already_recorded: found.length - fresh.length, matched: fresh.filter((f) => f.emp?.user_id).length, by_name_only: fresh.filter((f) => !f.emp?.user_id).length,
      by_sheet: Object.fromEntries([...new Set(found.map((f) => f.sheet))].map((s) => [s, found.filter((f) => f.sheet === s).length])), problems: problems.slice(0, 30), problem_count: problems.length,
      unmatched_sample: fresh.filter((f) => !f.emp?.user_id).slice(0, 15).map((f) => `${f.name}${f.code ? ` (${f.code})` : ''}`) };
    if (!p.commit) return res.json({ success: true, preview: true, ...summary });
    let added = 0;
    for (const f of fresh) {
      const id = uuidv4(); const e = f.emp;
      const rec = { id, user_id: e?.user_id || null, employee_name: e?.display_name || f.name, employee_code: e?.employee_code || f.code, department: e?.department || f.department, location: e?.work_location || e?.location || '', designation: e?.designation || f.designation || (f.sheet === 'Off-Roll' ? 'Off-roll' : ''),
        contact: '', external: !e?.user_id, item_id: f.it.id, item_name: f.it.name, size: f.size, quantity: 1, issued_date: f.date, remarks: `Imported from "${f.sheet}" sheet`, issued_by: cx.cu.id, issued_by_name: cx.name, status: 'issued', created_at: new Date().toISOString(), imported: true };
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'ItemIssue',$2,'issued',$3)", [id, rec.user_id, JSON.stringify(rec)]); added++;
    }
    return res.json({ success: true, preview: false, added, ...summary });
  },
  async di_cancel({ p, cx, res }) {
    if (!can(cx.roles, MANAGE)) return fail(res, 'Not allowed', 403);
    const reason = String(p.reason || '').trim().slice(0, 200);
    if (reason.length < 3) return fail(res, 'Give a short reason');
    const r = await one("SELECT id, data FROM entities WHERE type='ItemIssue' AND id=$1", [String(p.id || '')]);
    if (!r) return fail(res, 'Entry not found', 404);
    const d = jparse(r.data);
    if (d.status === 'cancelled') return fail(res, 'Already cancelled');
    await run("UPDATE entities SET data=$1, status='cancelled', updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...d, status: 'cancelled', cancel_reason: reason, cancelled_by_name: cx.name, cancelled_at: new Date().toISOString() }), r.id]);
    return res.json({ success: true });
  },
  async di_mine({ cx, res }) {
    const rows = (await records()).filter((r) => r.user_id === cx.cu.id && r.status !== 'cancelled').sort((a, b) => String(b.issued_date).localeCompare(String(a.issued_date)));
    return res.json({ success: true, records: rows.map((r) => ({ id: r.id, item_name: r.item_name, size: r.size, quantity: r.quantity, issued_date: r.issued_date, issued_by_name: r.issued_by_name })) });
  },
  async di_export({ p, cx, res }) {
    if (!can(cx.roles, VIEW)) return fail(res, 'Not allowed', 403);
    const { buildItemWorkbook } = await import('../utils/itemIssueExport.js'); const { default: ExcelJS } = await import('exceljs');
    let rows = await records(); let scope = 'All distributions';
    if (p.from) rows = rows.filter((r) => r.issued_date >= p.from);
    if (p.to) rows = rows.filter((r) => r.issued_date <= p.to);
    if (p.from || p.to) scope = `Given ${p.from || 'from the start'} to ${p.to || 'today'}`;
    const wb = buildItemWorkbook(ExcelJS, { records: rows, generatedBy: cx.name, generatedAt: new Date().toISOString(), scope });
    return res.json({ success: true, count: rows.length, base64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'), filename: `Maxvolt_Item_Distribution_${istToday()}.xlsx` });
  },
};

export async function handleItemIssue(name, p, cu, res) {
  if (!cu) return fail(res, 'Unauthorized', 401);
  const H = HANDLERS[name];
  if (!H) return fail(res, `Unknown function ${name}`, 404);
  try { const who = await rolesOf(cu); return await H({ p: p || {}, cx: { cu, roles: who.roles, name: who.name }, res }); }
  catch (e) { console.error(`[itemIssue/${name}]`, e); if (!res.headersSent) return fail(res, e.message || 'Something went wrong', 500); }
}
