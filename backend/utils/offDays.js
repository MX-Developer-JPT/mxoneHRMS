// Weekly offs (from the employee's shift) and company holidays. offDayLookup() reads them once; then (emp) => (date) => bool.
import { all } from '../db.js';

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export async function offDayLookup(query = all) {
  const shifts = (await query("SELECT id,data FROM entities WHERE type='Shift'")).map((r) => ({ ...JSON.parse(r.data), rowId: r.id }));
  const holidays = new Set((await query("SELECT data FROM entities WHERE type='Holiday'")).map((r) => String(JSON.parse(r.data).date || '').slice(0, 10)).filter(Boolean));
  const fallback = shifts.find((s) => s.is_default === true || s.is_default === 'true');
  return (emp) => {
    const shift = shifts.find((s) => s.rowId === emp?.shift_id || s.id === emp?.shift_id) || fallback;
    const days = new Set(Array.isArray(shift?.days) && shift.days.length ? shift.days : WEEK.slice(1));
    return (ds) => holidays.has(ds) || !days.has(WEEK[new Date(ds + 'T00:00:00Z').getUTCDay()]);
  };
}
