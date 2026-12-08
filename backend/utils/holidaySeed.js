// One-time sync of the 2026 holiday calendar to the official "Holiday List 2026".
// Runs on server start and applies ONCE (guarded by a MigrationFlag row). The first run (Oct 2026) also removed every
// 2026 holiday that was not on the list — the removed rows are kept inside the flag row. That deletion is now switched
// off for good (REMOVE_OTHER_HOLIDAYS = false): if this ever runs again (flag lost, restored database, new environment)
// it only ADDS missing official holidays and never deletes or overwrites what HR has configured.
const REMOVE_OTHER_HOLIDAYS = false;
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';

const FLAG_ID = 'migration-holiday-list-2026-v1';

export const HOLIDAYS_2026 = [
  ['New Year’s Day',  '2026-01-01', 'Public Holiday'],
  ['Republic Day',    '2026-01-26', 'National Holiday'],
  ['Holi',            '2026-03-04', 'Religious Holiday'],
  ['Labour Day',      '2026-05-01', 'Public Holiday'],
  ['Independence Day','2026-08-15', 'National Holiday'],
  ['Raksha Bandhan',  '2026-08-28', 'Religious Holiday'],
  ['Janmashtami',     '2026-09-04', 'Religious Holiday'],
  ['Gandhi Jayanti',  '2026-10-02', 'National Holiday'],
  ['Dussehra',        '2026-10-20', 'Religious Holiday'],
  ['Diwali',          '2026-11-09', 'Religious Holiday'],
  ['Govardhan Puja',  '2026-11-10', 'Religious Holiday'],
  ['Bhai Dooj',       '2026-11-11', 'Religious Holiday'],
];

export async function syncHolidayList2026() {
  if (await one("SELECT id FROM entities WHERE id=$1", [FLAG_ID])) return { skipped: true };

  const existing = (await all("SELECT id, data FROM entities WHERE type='Holiday'"))
    .map(r => ({ id: r.id, d: JSON.parse(r.data) }))
    .filter(r => String(r.d.date || '').slice(0, 4) === '2026');
  const byDate = new Map();
  const removed = [];
  const wanted = new Set(HOLIDAYS_2026.map(h => h[1]));

  for (const r of existing) {
    const date = String(r.d.date).slice(0, 10);
    if (wanted.has(date) && !byDate.has(date)) byDate.set(date, r);
    else if (REMOVE_OTHER_HOLIDAYS) { removed.push(r.d); await run("DELETE FROM entities WHERE id=$1", [r.id]); } // not on the list, or a duplicate date
  }

  let created = 0, updated = 0;
  for (const [name, date, category] of HOLIDAYS_2026) {
    const data = {
      name, date, year: 2026, type: 'public', description: category,
      applicable_departments: [], is_half_day: false, half_day_hours: null,
    };
    const cur = byDate.get(date);
    if (cur) {
      // an existing holiday on an official date is left exactly as HR configured it
      if (REMOVE_OTHER_HOLIDAYS) { await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...cur.d, ...data, id: cur.id }), cur.id]); updated++; }
    } else {
      const id = uuidv4();
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Holiday',NULL,'active',$2)", [id, JSON.stringify({ ...data, id })]);
      created++;
    }
  }
  await run("INSERT INTO entities(id,type,status,data) VALUES($1,'MigrationFlag','done',$2)", [FLAG_ID, JSON.stringify({ id: FLAG_ID, applied_at: new Date().toISOString(), created, updated, removed })]);
  console.log(`[holiday-sync] 2026 holiday list applied — created ${created}, updated ${updated}, removed ${removed.length}`);
  return { created, updated, removed: removed.length };
}

// The company's "Holiday List – 2027" (Maxvolt_Energy_Holiday_List_2027.docx, Dec 2026). Applied ONCE: 2027 is set to
// exactly this list. A 2027 holiday on a listed date takes the list's name; any other 2027 holiday is removed, and a copy
// of every removed row is kept in the flag row so it can be put back.
const FLAG_2027 = 'migration-holiday-list-2027-v1';
export const HOLIDAYS_2027 = [
  ['New Year’s Day',   '2027-01-01', 'Public Holiday'],
  ['Republic Day',     '2027-01-26', 'National Holiday'],
  ['Holi',             '2027-03-23', 'Religious Holiday'],
  ['Labour Day',       '2027-05-01', 'Public Holiday'],
  ['Independence Day', '2027-08-15', 'National Holiday'],
  ['Gandhi Jayanti',   '2027-10-02', 'National Holiday'],
  ['Dussehra',         '2027-10-09', 'Religious Holiday'],
  ['Diwali',           '2027-10-29', 'Religious Holiday'],
  ['Govardhan Pooja',  '2027-10-30', 'Religious Holiday'],
  ['Bhai Dooj',        '2027-10-31', 'Religious Holiday'],
];

export async function syncHolidayList2027() {
  if (await one("SELECT id FROM entities WHERE id=$1", [FLAG_2027])) return { skipped: true };
  const existing = (await all("SELECT id, data FROM entities WHERE type='Holiday'"))
    .map(r => ({ id: r.id, d: JSON.parse(r.data) }))
    .filter(r => String(r.d.date || '').slice(0, 4) === '2027');
  const wanted = new Set(HOLIDAYS_2027.map(h => h[1]));
  const byDate = new Map(), removed = [];
  for (const r of existing) {
    const date = String(r.d.date).slice(0, 10);
    if (wanted.has(date) && !byDate.has(date)) byDate.set(date, r);
    else { removed.push(r.d); await run("DELETE FROM entities WHERE id=$1", [r.id]); }   // not on the list, or a second row for a date
  }
  let created = 0, updated = 0;
  for (const [name, date, category] of HOLIDAYS_2027) {
    const data = { name, date, year: 2027, type: 'public', description: category, applicable_departments: [], is_half_day: false, half_day_hours: null, is_working_day: false };
    const cur = byDate.get(date);
    if (cur) { await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...cur.d, ...data, id: cur.id }), cur.id]); updated++; }
    else { const id = uuidv4(); await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Holiday',NULL,'active',$2)", [id, JSON.stringify({ ...data, id })]); created++; }
  }
  await run("INSERT INTO entities(id,type,status,data) VALUES($1,'MigrationFlag','done',$2)", [FLAG_2027, JSON.stringify({ id: FLAG_2027, applied_at: new Date().toISOString(), created, updated, removed })]);
  console.log(`[holiday-sync] 2027 holiday list applied — created ${created}, updated ${updated}, removed ${removed.length}`);
  return { created, updated, removed: removed.length };
}
