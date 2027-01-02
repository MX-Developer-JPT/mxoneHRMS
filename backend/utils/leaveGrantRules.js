// Automatic CL, SL and EL credits (these three are not part of the monthly total/12 accrual).
//   • CL: +1 day for every 20 working days, at most 7 a year — confirmed employees, not interns
//   • CL for interns: 1 day for every calendar month (no working-day condition)
//   • SL: +1 day for every 20 working days, at most 7 a year — Manager, Senior Manager and above, by job title (sickLeaveEligible)
//   • EL: +1 day for every 20 working days — only after probation is completed
// Counting starts on 1 October 2026 (or the joining date if later). A "working day" is any day the
// employee was on paid status: present / on duty / WFH / leave / holiday / weekly off count; absent,
// LOP and short-attendance days do not; a half-day with no leave behind it counts 0.5 (same rule as payroll).
// Per-employee progress is kept in a LeaveGrantState entity so the job is catch-up safe and idempotent.
// When the rules change (RULES_VERSION), CL and SL are recounted from the start date once and only a shortfall is
// credited: days already given are never taken back.
// The rules themselves (pure, no database); cron/leaveGrantAutomation.js applies them.
export const GRANT_START_DATE = '2026-10-01';
export const RULES_VERSION = 2;
// Sick leave is for Manager, Senior Manager and above only. The job title decides: an Assistant or Deputy Manager and anyone
// below (Senior Executive, Executive, engineers, interns …) is not eligible. The tier is used only when no title is recorded.
export function sickLeaveEligible(emp) {
  const title = String(emp?.designation || '').toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (emp?.employment_type === 'intern' || emp?.designation_tier === 'intern' || /\bintern\b|\btrainee\b/.test(title)) return false;
  if (!title) return ['manager', 'territory_manager', 'general_manager', 'director'].includes(emp?.designation_tier);
  if (/\b(assistant|secretary|ea|pa) to\b|executive assistant/.test(title)) return false;       // "… to the Director" is not a director
  if (/general manager|\b(agm|dgm|gm)\b|director|vice president|\bvp\b|\bhead\b|\bhod\b|\bchief\b|\bc[etfom]o\b|founder|president/.test(title)) return true;
  if (/\b(assistant|asst|deputy|dy)\b( \w+){0,3} manager|manager trainee/.test(title)) return false;
  return /\bmanager\b|\b(asm|rsm|zsm|tsm)\b/.test(title);
}
export const SICK_LEAVE_MESSAGE = 'Sick Leave is available only to Manager, Senior Manager and above.';
export const GRANT_RULES = {
  CL: { every: 20, grant: 1, needsConfirmation: true, noInterns: true, yearCap: 7 },
  SL: { every: 20, grant: 1, onlyIf: sickLeaveEligible, yearCap: 7 },
  EL: { every: 20, grant: 1, needsConfirmation: true },
};
export const isIntern = (emp) => emp?.employment_type === 'intern' || emp?.designation_tier === 'intern' || /\bintern\b/i.test(emp?.designation || '');
export const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);

const NOT_PAID = new Set(['absent', 'lop', 'short_attendance']);
// 1 = full working day, 0.5 = partial, 0 = not counted
export function dayCredit(rec) {
  if (!rec) return 1; // no row = scheduled off-day / holiday (nightly job marks missed working days absent)
  const s = rec.status;
  if (NOT_PAID.has(s)) return 0;
  if (s === 'half_day' && !rec.leave_id) return 0.5;
  return 1;
}

export function isOnProbation(emp, ds) {
  const confDate = emp.employee_confirmation_date || emp.confirmation_date || '';
  const probationNow = emp.employee_status === 'probation' || (!emp.employee_status && !confDate);
  if (probationNow) return true;
  return !!confDate && ds < String(confDate).slice(0, 10);
}

// Stricter than isOnProbation (which also treats a blank status as probation for accrual): applying for EL is
// blocked only for an employee explicitly on probation, or whose confirmation date has not arrived yet.
export function elBlockedByProbation(emp, ds) {
  const confDate = String(emp?.employee_confirmation_date || emp?.confirmation_date || '').slice(0, 10);
  return emp?.employee_status === 'probation' || (!!confDate && ds < confDate);
}

// Walks the days from..to for the given leave codes, moving the counters in `state` and returning what became due.
// `byDate` maps a date to that day's attendance rows. Pure: no database.
export function accrue({ emp, byDate, state, from, to, codes, policies }) {
  const due = [];
  for (let ds = from; ds <= to; ds = addDays(ds, 1)) {
    const rows = byDate[ds] || [];
    const credit = rows.length ? Math.max(...rows.map(dayCredit)) : 1;
    if (credit <= 0) continue;
    for (const code of codes) {
      const rule = GRANT_RULES[code];
      if (!policies[code]) continue;
      if (rule.noInterns && isIntern(emp)) continue;
      if (rule.onlyIf && !rule.onlyIf(emp)) continue;
      if (rule.needsConfirmation && isOnProbation(emp, ds)) continue;
      state.counters[code] = (state.counters[code] || 0) + credit;
      while (state.counters[code] >= rule.every) {
        state.counters[code] -= rule.every;
        const year = Number(ds.slice(0, 4));
        const used = (state.grants_by_year[year] ||= {});
        const cap = rule.yearCap ?? (policies[code].total_days || Infinity);
        if ((used[code] || 0) + rule.grant > cap) continue; // annual cap reached
        used[code] = (used[code] || 0) + rule.grant;
        state.log.push({ date: ds, code, days: rule.grant });
        due.push({ code, year, days: rule.grant, why: `completing ${rule.every} working days` });
      }
    }
  }
  return due;
}

const monthsBetween = (from, to) => {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  while (`${y}-${String(m).padStart(2, '0')}` <= to.slice(0, 7)) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } }
  return out;
};

// One employee's step: mutates `state` and returns the credits to apply. Pure: no database.
export function planGrants({ emp, byDate, state, upTo, today, policies }) {
  const doj = emp.date_of_joining ? String(emp.date_of_joining).slice(0, 10) : '';
  const begin = doj && doj > GRANT_START_DATE ? doj : GRANT_START_DATE;
  const due = [];

  if (state.rules_version !== RULES_VERSION) {
    // recount the changed codes over the days already processed and top up what the new rules owe
    const replay = { counters: {}, grants_by_year: {}, log: [] };
    accrue({ emp, byDate, state: replay, from: begin, to: state.last_processed, codes: ['CL', 'SL'], policies });
    for (const code of ['CL', 'SL']) {
      state.counters[code] = replay.counters[code] || 0;
      for (const [year, g] of Object.entries(replay.grants_by_year)) {
        const used = (state.grants_by_year[year] ||= {});
        const short = (g[code] || 0) - (used[code] || 0);
        if (short <= 0) continue;
        used[code] = g[code];
        state.log.push({ date: today, code, days: short, note: 'rule change top-up' });
        due.push({ code, year: Number(year), days: short, why: 'the updated leave rules (from 1 October 2026)' });
      }
    }
    // CL an intern already received under the old rule counts against their first months
    if (isIntern(emp) && !state.intern_months) {
      const already = Math.floor(state.grants_by_year[GRANT_START_DATE.slice(0, 4)]?.CL || 0);
      state.intern_months = monthsBetween(begin, today).slice(0, already);
    }
    state.rules_version = RULES_VERSION;
  }

  // these rules end on 31 December 2026; from 2027 workGrants() below applies
  if (upTo >= WORK_START) upTo = addDays(WORK_START, -1);
  if (state.last_processed < upTo) {
    const next = addDays(state.last_processed, 1);
    due.push(...accrue({ emp, byDate, state, from: next > begin ? next : begin, to: upTo, codes: Object.keys(GRANT_RULES), policies }));
    state.last_processed = upTo;
  }

  if (isIntern(emp) && policies.CL && begin <= today) {
    const done = (state.intern_months ||= []);
    for (const month of monthsBetween(begin, today)) {
      if (done.includes(month)) continue;
      done.push(month);
      const year = Number(month.slice(0, 4));
      const used = (state.grants_by_year[year] ||= {});
      used.CL = (used.CL || 0) + 1;
      state.log.push({ date: today, code: 'CL', days: 1, month });
      due.push({ code: 'CL', year, days: 1, why: `the intern's monthly leave (${month})` });
    }
  }
  return due;
}

/* ── From 1 January 2027: leave is earned by days actually present ──────────────
   Present = present, late, on duty, work from home or a regularised day (half a day counts 0.5). Weekly offs, holidays,
   leave and absent days never count. EL: 1 day per 20 present days, 15 a year. CL: 1 per 40, 7 a year. SL: 1 per 40,
   7 a year (Manager and above). Counted afresh from the attendance each time, so a regularisation approved late is
   picked up. Days not yet turned into a grant carry into the next year for EL and SL, not for CL. */
export const WORK_START = '2027-01-01';
export const WORK_RULES = {
  EL: { every: 20, yearCap: 15, needsConfirmation: true, carry: true },
  CL: { every: 40, yearCap: 7, noInterns: true, carry: false },   // earned and applied during probation too (appointment letter)
  SL: { every: 40, yearCap: 7, onlyIf: sickLeaveEligible, carry: true },
};
const PRESENT = new Set(['present', 'late', 'on_duty', 'work_from_home']);
export const presentCredit = (rows) => Math.max(0, ...(rows || []).map((r) => (PRESENT.has(r.status) ? 1 : r.status === 'half_day' ? 0.5 : 0)));

/** Why this person does not earn this leave at all right now ('' = they do). */
export function ineligibleReason(code, emp, ds) {
  const rule = WORK_RULES[code];
  if (rule.noInterns && isIntern(emp)) return 'Interns get 1 casual leave every month';
  if (rule.onlyIf && !rule.onlyIf(emp)) return 'For Manager, Senior Manager and above';
  if (rule.needsConfirmation && isOnProbation(emp, ds)) return 'Starts after probation is confirmed';
  return '';
}

/** Per code: days earned in each year and the present days counted towards the next one. Pure. isOff(date) = weekly off or holiday. */
export function workTally({ emp, byDate, isOff, upTo }) {
  const doj = String(emp.date_of_joining || '').slice(0, 10);
  const begin = doj > WORK_START ? doj : WORK_START;
  const lastYear = Number((upTo >= WORK_START ? upTo : WORK_START).slice(0, 4));
  const out = {};
  for (const [code, rule] of Object.entries(WORK_RULES)) {
    const years = {};
    let carry = 0, progress = 0;
    for (let y = Number(WORK_START.slice(0, 4)); y <= lastYear; y++) {
      let n = carry;
      const end = `${y}-12-31` < upTo ? `${y}-12-31` : upTo;
      for (let ds = begin > `${y}-01-01` ? begin : `${y}-01-01`; ds <= end; ds = addDays(ds, 1)) {
        if (isOff(ds) || ineligibleReason(code, emp, ds)) continue;
        n += presentCredit(byDate[ds]);
      }
      const earned = Math.min(rule.yearCap, Math.floor(n / rule.every));
      years[y] = earned;
      progress = earned >= rule.yearCap ? 0 : n - earned * rule.every;
      carry = rule.carry ? progress : 0;
    }
    out[code] = { years, progress, every: rule.every, cap: rule.yearCap };
  }
  return out;
}

/** Credits now due: everything earned that has not been given yet. Records them in state.grants_by_year; never takes back. */
export function workGrants({ emp, byDate, isOff, state, upTo, policies }) {
  const due = [];
  if (upTo < WORK_START) return due;
  const tally = workTally({ emp, byDate, isOff, upTo });
  for (const [code, t] of Object.entries(tally)) {
    if (!policies[code]) continue;
    for (const [year, earned] of Object.entries(t.years)) {
      const used = (state.grants_by_year[year] ||= {});
      const days = earned - (used[code] || 0);
      if (days <= 0) continue;
      used[code] = earned;
      due.push({ code, year: Number(year), days, why: `completing ${days * t.every} days present` });
    }
  }
  return due;
}

/** When each leave is next expected, assuming the person is present on every working day from today. Pure. */
export function nextGrants({ emp, byDate, isOff, today, state }) {
  const yesterday = addDays(today, -1);
  const tally = workTally({ emp, byDate, isOff, upTo: yesterday });
  const from = today > WORK_START ? today : WORK_START;
  const year = Number(from.slice(0, 4));
  return Object.entries(tally).map(([code, t]) => {
    const granted = state?.grants_by_year?.[year]?.[code] || 0;
    const base = { code, every: t.every, cap: t.cap, granted_this_year: Math.min(granted, t.cap), present_days: t.progress, next_on: '', note: '' };
    if (code === 'CL' && isIntern(emp)) {
      const [y, m] = from.split('-').map(Number);
      return { ...base, every: 0, present_days: 0, next_on: from.endsWith('-01') && today < WORK_START ? from : `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, '0')}-01`, note: '1 casual leave every month' };
    }
    const why = ineligibleReason(code, emp, from);
    if (why) return { ...base, present_days: 0, note: why };
    let start = from, have = t.progress, note = '';
    if (Math.max(granted, t.years[year] || 0) >= t.cap) { start = `${year + 1}-01-01`; have = 0; note = `All ${t.cap} days for ${year} are given`; }
    for (let ds = start, i = 0; i < 500; i++, ds = addDays(ds, 1)) {
      if (!isOff(ds)) have += 1;
      if (have >= t.every) return { ...base, next_on: addDays(ds, 1), days_needed: Math.max(0, t.every - (start === from ? t.progress : 0)), note };
    }
    return { ...base, note };
  });
}
