// KRA Management business rules — pure (no database). Nothing about years, deadlines, scales, thresholds or reminder days
// is fixed in the code that uses these: the defaults below only seed the settings HR edits.
export const METHODS = ['quantitative', 'qualitative', 'milestone'];
export const PRIORITIES = ['high', 'medium', 'low'];
export const FREQUENCIES = ['monthly', 'quarterly', 'half_yearly', 'annual'];
export const DEPARTMENT_TEMPLATES = ['HR', 'Finance', 'Sales', 'Operations', 'Procurement', 'Production', 'Engineering', 'Marketing', 'IT', 'Administration', 'Business Planning & Projects'];
export const COMPETENCIES = ['Job Knowledge', 'Quality of Work', 'Communication', 'Teamwork & Collaboration', 'Problem-Solving', 'Initiative', 'Accountability', 'Leadership', 'Adaptability', 'Discipline & Professional Conduct'];

export const DEFAULT_CONFIG = {
  allocation_due: '', ack_days: 7,
  frequencies: { monthly: true, quarterly: true, half_yearly: true, annual: true },
  monthly_due_days: 5, quarterly_due_days: 15, half_yearly_due_days: 20, periods: [],
  self_open: '', self_due: '', manager_due: '', moderation_due: '',
  approval_required: false, revision_approval: true, moderation: true, require_ack: true, allow_duplicate: false, allow_late_updates: true,
  scale: [
    { value: 1, label: 'Does Not Meet Expectations' }, { value: 2, label: 'Partially Meets Expectations' }, { value: 3, label: 'Meets Expectations' },
    { value: 4, label: 'Exceeds Expectations' }, { value: 5, label: 'Outstanding' },
  ],
  categories: [{ min: 4.5, label: 'Outstanding' }, { min: 3.5, label: 'Exceeds Expectations' }, { min: 2.5, label: 'Meets Expectations' }, { min: 1.5, label: 'Partially Meets Expectations' }, { min: 0, label: 'Does Not Meet Expectations' }],
  decimals: 2, attention_gap: 10, risk_gap: 25,
  competency: { enabled: false, weight: 0, items: COMPETENCIES.map((name, i) => ({ id: `c${i + 1}`, name, departments: [], designations: [], grades: [] })) },
  reminders: [7, 3, 0], escalate_after: 2,
  hod_moderation: false, management_view: true, hod_see_confidential: false,
};

export const istToday = (ms = Date.now()) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);
export const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);   // b − a
const round = (v, d = 2) => { const f = 10 ** d; return Math.round((Number(v) + Number.EPSILON) * f) / f; };
const text = (v, n = 2000) => String(v ?? '').trim().slice(0, n);
const num = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

const monthEnd = (y, m) => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The review calendar of a cycle from its dates and the frequencies switched on. HR may edit the dates afterwards. */
export function buildPeriods(start, end, config = DEFAULT_CONFIG) {
  if (!isYmd(start) || !isYmd(end) || end < start) return [];
  const out = [];
  const freq = config.frequencies || {};
  const add = (type, key, label, from, to, dueDays) => out.push({ key, type, label, from, to, due: addDays(to, Number(dueDays) || 0) });
  const spans = (months) => {
    const list = [];
    let y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)) - 1;
    for (let i = 0; i < 120; i++) {
      const from = i === 0 ? start : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      if (from > end) break;
      const lm = m + months - 1;
      let to = monthEnd(y + Math.floor(lm / 12), lm % 12);
      if (to > end) to = end;
      list.push({ from, to });
      m += months; y += Math.floor(m / 12); m %= 12;
    }
    return list;
  };
  if (freq.monthly) spans(1).forEach((s) => add('monthly', `M-${s.from.slice(0, 7)}`, `${MONTHS[Number(s.from.slice(5, 7)) - 1]} ${s.from.slice(0, 4)} update`, s.from, s.to, config.monthly_due_days));
  if (freq.quarterly) spans(3).forEach((s, i) => add('quarterly', `Q${i + 1}`, `Quarter ${i + 1} review`, s.from, s.to, config.quarterly_due_days));
  if (freq.half_yearly) { const h = spans(6); h.slice(0, Math.max(0, h.length - (freq.annual ? 1 : 0))).forEach((s, i) => add('half_yearly', `H${i + 1}`, `Half-year ${i + 1} assessment`, s.from, s.to, config.half_yearly_due_days)); }
  return out;
}

export function validateConfig(c, start, end) {
  const errors = [];
  const scale = Array.isArray(c.scale) ? c.scale : [];
  if (scale.length < 2 || new Set(scale.map((s) => Number(s.value))).size !== scale.length || scale.some((s) => !(Number(s.value) > 0) || !text(s.label))) errors.push('The rating scale needs at least two levels with different positive values and labels.');
  if (!Array.isArray(c.categories) || !c.categories.length || !c.categories.some((x) => Number(x.min) === 0) || c.categories.some((x) => !text(x.label))) errors.push('Performance categories need labels, and one of them must start at 0.');
  if (c.competency?.enabled) { const w = Number(c.competency.weight); if (!(w >= 0 && w <= 100)) errors.push('The competency share of the final score must be between 0 and 100%.'); if (!(c.competency.items || []).length) errors.push('Add at least one competency, or switch competencies off.'); }
  if (!Array.isArray(c.reminders) || c.reminders.some((r) => !Number.isInteger(Number(r)) || Number(r) < 0)) errors.push('Reminder days must be whole numbers of 0 or more.');
  if (!(Number(c.escalate_after) >= 0)) errors.push('Enter after how many days an overdue item is escalated.');
  for (const [k, label] of [['allocation_due', 'KRA submission deadline'], ['self_open', 'self-assessment opening date'], ['self_due', 'self-assessment deadline'], ['manager_due', 'manager assessment deadline'], ['moderation_due', 'moderation deadline']]) {
    if (c[k] && !isYmd(c[k])) errors.push(`The ${label} is not a valid date.`);
  }
  if (c.self_open && c.self_due && c.self_due < c.self_open) errors.push('The self-assessment deadline is before it opens.');
  if (c.self_due && c.manager_due && c.manager_due < c.self_due) errors.push('The manager assessment deadline is before the self-assessment deadline.');
  const keys = new Set();
  for (const p of c.periods || []) {
    if (!p.key || keys.has(p.key) || !isYmd(p.from) || !isYmd(p.to) || !isYmd(p.due) || p.to < p.from || p.due < p.from) { errors.push(`Check the dates of the review period “${p.label || p.key}”.`); break; }
    keys.add(p.key);
  }
  if (isYmd(start) && isYmd(end) && end < start) errors.push('The cycle ends before it starts.');
  return errors;
}

/** Tidies KRA rows from the form. item_key stays with a KRA through revisions. */
export function cleanItems(items, newKey) {
  return (Array.isArray(items) ? items : []).slice(0, 30).map((it, i) => {
    const method = METHODS.includes(it.method) ? it.method : 'quantitative';
    return {
      item_key: text(it.item_key, 60) || newKey(), position: i + 1, title: text(it.title, 200), description: text(it.description), kpi: text(it.kpi, 500), target: text(it.target, 500),
      target_value: method === 'quantitative' ? num(it.target_value) : null, unit: text(it.unit, 60), direction: it.direction === 'lower' ? 'lower' : 'higher',
      weightage: round(num(it.weightage) ?? 0, 2), frequency: FREQUENCIES.includes(it.frequency) ? it.frequency : 'monthly', start_date: text(it.start_date, 10), end_date: text(it.end_date, 10),
      priority: PRIORITIES.includes(it.priority) ? it.priority : 'medium', method, criterion: text(it.criterion, 1000),
      documents: (Array.isArray(it.documents) ? it.documents : []).filter((d) => d?.url).slice(0, 10).map((d) => ({ name: text(d.name, 160) || 'Document', url: text(d.url, 800) })),
    };
  });
}

export const totalWeight = (items) => round((items || []).reduce((a, i) => a + (Number(i.weightage) || 0), 0), 2);

/** Everything that must hold before KRAs can be submitted. */
export function validateItems(items, { cycle, allowDuplicate = false } = {}) {
  const errors = [];
  if (!items.length) return ['Add at least one KRA.'];
  const seen = new Set();
  items.forEach((it, i) => {
    const n = `KRA ${i + 1}${it.title ? ` (${it.title})` : ''}`;
    for (const [k, label] of [['title', 'title'], ['description', 'description'], ['kpi', 'KPI'], ['target', 'expected target'], ['unit', 'measurement unit'], ['criterion', 'measurement criterion']]) if (!it[k]) errors.push(`${n}: enter the ${label}.`);
    if (!(it.weightage > 0 && it.weightage <= 100)) errors.push(`${n}: the weightage must be above 0 and at most 100%.`);
    if (!isYmd(it.start_date) || !isYmd(it.end_date)) errors.push(`${n}: enter the start and target completion dates.`);
    else {
      if (it.end_date < it.start_date) errors.push(`${n}: the completion date is before the start date.`);
      if (cycle && (it.start_date < cycle.start_date || it.end_date > cycle.end_date)) errors.push(`${n}: dates must fall inside the cycle (${cycle.start_date} to ${cycle.end_date}).`);
    }
    if (it.method === 'quantitative' && !(Number(it.target_value) > 0)) errors.push(`${n}: a quantitative KRA needs a target number above 0.`);
    const dup = `${it.title.toLowerCase()}|${it.kpi.toLowerCase()}`;
    if (it.title && seen.has(dup) && !allowDuplicate) errors.push(`${n}: this KRA is already in the list.`);
    seen.add(dup);
  });
  const total = totalWeight(items);
  if (total !== 100) errors.push(`The weightages must add up to exactly 100% (they add up to ${total}%).`);
  return errors;
}

/** Percentage of a quantitative target achieved. Separate from any performance rating. */
export function achievementPct(item, value) {
  const t = Number(item?.target_value), v = num(value);
  if (item?.method !== 'quantitative' || !(t > 0) || v === null || v < 0) return null;
  const pct = item.direction === 'lower' ? (v === 0 ? 200 : (t / v) * 100) : (v / t) * 100;
  return round(Math.min(pct, 200), 1);
}

/** On Track / Needs Attention / At Risk / Overdue / Completed, from progress against the time that has passed. */
export function itemHealth(item, pct, today, config = DEFAULT_CONFIG) {
  const p = Number(pct) || 0;
  if (p >= 100) return 'completed';
  if (!isYmd(item.start_date) || !isYmd(item.end_date) || today < item.start_date) return 'on_track';
  if (today > item.end_date) return 'overdue';
  const expected = ((diffDays(item.start_date, today) + 1) / (diffDays(item.start_date, item.end_date) + 1)) * 100;
  const gap = expected - p;
  return gap <= Number(config.attention_gap) ? 'on_track' : gap <= Number(config.risk_gap) ? 'needs_attention' : 'at_risk';
}
export const overallProgress = (items) => round(items.reduce((a, i) => a + (Math.min(Number(i.progress_pct) || 0, 100) * Number(i.weightage)) / 100, 0), 1);

export const maxRating = (config) => Math.max(...config.scale.map((s) => Number(s.value)));
export const validRating = (config, r) => config.scale.some((s) => Number(s.value) === Number(r));
export const categoryFor = (config, score) => (score === null || score === undefined ? '' : [...config.categories].sort((a, b) => Number(b.min) - Number(a.min)).find((c) => Number(score) >= Number(c.min))?.label || '');

/** Overall = Σ (rating × weightage) / 100. Returns null while any KRA is unrated. */
export function weightedScore(items, ratings, config = DEFAULT_CONFIG) {
  const rows = items.map((i) => {
    const rating = num(ratings[i.item_key]);
    const ok = rating !== null && validRating(config, rating);
    return { item_key: i.item_key, title: i.title, weightage: Number(i.weightage), rating: ok ? rating : null, contribution: ok ? round((rating * Number(i.weightage)) / 100, 4) : null };
  });
  const complete = rows.length > 0 && rows.every((r) => r.rating !== null);
  return { rows, score: complete ? round(rows.reduce((a, r) => a + r.contribution, 0), config.decimals ?? 2) : null };
}

export function applicableCompetencies(config, emp = {}) {
  if (!config.competency?.enabled) return [];
  const fits = (list, v) => !list?.length || list.map((x) => String(x).toLowerCase()).includes(String(v || '').toLowerCase());
  return (config.competency.items || []).filter((c) => fits(c.departments, emp.department) && fits(c.designations, emp.designation) && fits(c.grades, emp.grade));
}
export function finalScore(config, kraScore, competencyRatings, competencies) {
  const rated = competencies.map((c) => num(competencyRatings[c.id])).filter((r) => r !== null && validRating(config, r));
  const competency = competencies.length && rated.length === competencies.length ? round(rated.reduce((a, r) => a + r, 0) / rated.length, config.decimals ?? 2) : null;
  const w = config.competency?.enabled ? Number(config.competency.weight) || 0 : 0;
  if (kraScore === null) return { competency, final: null, category: '' };
  if (w > 0 && competencies.length && competency === null) return { competency, final: null, category: '' };
  const final = w > 0 && competency !== null ? round((kraScore * (100 - w) + competency * w) / 100, config.decimals ?? 2) : kraScore;
  return { competency, final, category: categoryFor(config, final) };
}

/** The periods that apply to one person: those ending on or after the day their KRAs (or employment) began. */
export function periodsFor(cycle, assignment, joined) {
  const from = [cycle.start_date, assignment?.effective_from, joined].filter(isYmd).sort().pop();
  return (cycle.config.periods || []).filter((p) => p.to >= from);
}

/** Which reminder is due today for something with a deadline: 'remind' on the configured days before, 'escalate' after. */
export function reminderFor(due, today, config) {
  if (!isYmd(due)) return null;
  const left = diffDays(today, due);
  if ((config.reminders || []).map(Number).includes(left)) return { kind: 'remind', days: left };
  if (left === -Number(config.escalate_after)) return { kind: 'escalate', days: left };
  return null;
}

export const STAGE_LABEL = {
  not_allocated: 'KRAs pending creation', draft: 'Draft', pending_approval: 'Pending HR approval', pending_ack: 'Pending acknowledgement', returned: 'Returned to manager', active: 'Active',
  self_open: 'Self-assessment pending', manager_pending: 'Manager assessment pending', moderation: 'Pending moderation', completed: 'Completed',
};
export function stageOf(a, cycle, today) {
  if (!a) return 'not_allocated';
  if (a.status !== 'active') return a.status;
  if (a.manager_status === 'submitted') return 'moderation';
  if (a.self_status === 'submitted' || a.self_status === 'waived') return 'manager_pending';
  if (a.flags?.self_open || (cycle?.config?.self_open && today >= cycle.config.self_open)) return 'self_open';
  return 'active';
}
