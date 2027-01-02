// Casual Leave: at most 3 leave days in a row, whether asked for in one request or in several next to each other.
// Weekly offs and holidays in between are not leave days and do not break the run.
export const CL_MAX_RUN = 3;
export const CL_RUN_MESSAGE = `Casual Leave cannot be applied for more than ${CL_MAX_RUN} consecutive days (including casual leave already applied next to these dates).`;

const step = (d, by) => new Date(Date.parse(`${d}T00:00:00Z`) + by * 86400000).toISOString().slice(0, 10);
const day = (v) => String(v || '').slice(0, 10);

/** `leave` and `existing` are Leave records; `existing` is this person's casual leave, `isOff(date)` their weekly off / holiday. */
export function breaksCasualRun({ leave, existing = [], isOff }) {
  const taken = new Map();   // date -> 1, or 0.5 for a half day
  const add = (l) => {
    const from = day(l.start_date), to = day(l.end_date) || from;
    const dates = [];
    for (let d = from, i = 0; d && d <= to && i < 400; d = step(d, 1), i++) if (!isOff(d)) { taken.set(d, Math.min(1, (taken.get(d) || 0) + (l.half_day ? 0.5 : 1))); dates.push(d); }
    return dates;
  };
  existing.filter((l) => !['rejected', 'cancelled', 'withdrawn'].includes(l.status)).forEach(add);
  for (const first of add(leave)) {
    let total = taken.get(first);
    for (const by of [-1, 1]) {
      for (let d = step(first, by), i = 0; i < 60; d = step(d, by), i++) {
        if (taken.has(d)) total += taken.get(d);
        else if (!isOff(d)) break;
      }
    }
    if (total > CL_MAX_RUN) return true;
  }
  return false;
}
