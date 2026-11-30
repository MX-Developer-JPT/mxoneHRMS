// KRA Management rules: calendar, validations, scoring, health, stages and reminders.
import assert from 'node:assert/strict';
import * as R from '../utils/kraRules.js';

const config = structuredClone(R.DEFAULT_CONFIG);
const cycle = { start_date: '2026-04-01', end_date: '2027-03-31', config: { ...config } };

// calendar
const periods = R.buildPeriods(cycle.start_date, cycle.end_date, config);
assert.equal(periods.filter((p) => p.type === 'monthly').length, 12);
assert.equal(periods.filter((p) => p.type === 'quarterly').length, 4);
assert.deepEqual(periods.filter((p) => p.type === 'half_yearly').map((p) => p.key), ['H1'], 'the second half is covered by the annual assessment');
assert.equal(periods.find((p) => p.key === 'M-2027-02').to, '2027-02-28');
assert.equal(periods.find((p) => p.key === 'Q1').due, '2026-07-15');
assert.deepEqual(R.buildPeriods('2026-04-01', '2025-04-01', config), []);
assert.equal(R.periodsFor({ ...cycle, config: { periods } }, { effective_from: '2026-04-01' }, '2026-10-10').some((p) => p.key === 'Q1'), false, 'a new joiner is not asked for periods before joining');

// validation
const item = (over = {}) => ({ title: 'Sales', description: 'd', kpi: 'Revenue', target: 'Reach 100', target_value: 100, unit: 'lakh', criterion: 'ledger', weightage: 100, method: 'quantitative', start_date: '2026-04-01', end_date: '2027-03-31', ...over });
const check = (list, opts = {}) => R.validateItems(R.cleanItems(list, () => 'k'), { cycle, ...opts });
assert.deepEqual(check([item()]), []);
assert.match(check([])[0], /at least one/);
assert.match(check([item({ weightage: 90 })]).join(), /exactly 100%/);
assert.match(check([item({ criterion: '' })]).join(), /measurement criterion/);
assert.match(check([item({ weightage: 50 }), item({ weightage: 50 })]).join(), /already in the list/);
assert.deepEqual(check([item({ weightage: 50 }), item({ weightage: 50 })], { allowDuplicate: true }), []);
assert.match(check([item({ end_date: '2027-04-30' })]).join(), /inside the cycle/);
assert.match(check([item({ target_value: '' })]).join(), /target number/);
assert.deepEqual(check([item({ weightage: 33.33, title: 'a' }), item({ weightage: 33.33, title: 'b' }), item({ weightage: 33.34, title: 'c' })]), []);

// scoring: the example from the requirement (30% rated 5, 25% rated 3, 45% rated 4 = 4.05)
const items = [{ item_key: 'a', weightage: 30 }, { item_key: 'b', weightage: 25 }, { item_key: 'c', weightage: 45 }];
const s = R.weightedScore(items, { a: 5, b: 3, c: 4 }, config);
assert.equal(s.score, 4.05);
assert.deepEqual(s.rows.map((r) => r.contribution), [1.5, 0.75, 1.8]);
assert.equal(R.categoryFor(config, s.score), 'Exceeds Expectations');
assert.equal(R.weightedScore(items, { a: 5, b: 3 }, config).score, null, 'no score until every KRA is rated');
assert.equal(R.weightedScore(items, { a: 9, b: 3, c: 4 }, config).score, null, 'a rating outside the scale does not count');

// competencies stay separate unless HR gives them a share
const withComp = { ...config, competency: { enabled: true, weight: 0, items: [{ id: 'x', departments: ['Sales'], designations: [], grades: [] }, { id: 'y', departments: [], designations: [], grades: [] }] } };
assert.deepEqual(R.applicableCompetencies(withComp, { department: 'IT' }).map((c) => c.id), ['y']);
const comps = R.applicableCompetencies(withComp, { department: 'sales' });
assert.deepEqual(R.finalScore(withComp, 4, { x: 2, y: 2 }, comps), { competency: 2, final: 4, category: 'Exceeds Expectations' });
const weighted = { ...withComp, competency: { ...withComp.competency, weight: 20 } };
assert.equal(R.finalScore(weighted, 4, { x: 2, y: 2 }, comps).final, 3.6);
assert.equal(R.finalScore(weighted, 4, { x: 2 }, comps).final, null);

// achievement and health
assert.equal(R.achievementPct(item(), 80), 80);
assert.equal(R.achievementPct(item({ direction: 'lower', target_value: 10 }), 20), 50);
assert.equal(R.achievementPct(item({ method: 'qualitative' }), 5), null);
const span = { start_date: '2026-04-01', end_date: '2026-04-10' };
assert.equal(R.itemHealth(span, 100, '2026-05-01', config), 'completed');
assert.equal(R.itemHealth(span, 50, '2026-04-11', config), 'overdue');
assert.equal(R.itemHealth(span, 50, '2026-04-05', config), 'on_track');
assert.equal(R.itemHealth(span, 30, '2026-04-05', config), 'needs_attention');
assert.equal(R.itemHealth(span, 0, '2026-04-05', config), 'at_risk');

// stages, reminders, configuration
assert.equal(R.stageOf(null, cycle, '2026-04-01'), 'not_allocated');
const active = { status: 'active', self_status: 'pending', manager_status: 'pending', flags: {} };
assert.equal(R.stageOf(active, { config: { self_open: '2027-03-01' } }, '2027-02-28'), 'active');
assert.equal(R.stageOf(active, { config: { self_open: '2027-03-01' } }, '2027-03-01'), 'self_open');
assert.equal(R.stageOf({ ...active, self_status: 'waived' }, cycle, '2027-03-01'), 'manager_pending');
assert.equal(R.stageOf({ ...active, manager_status: 'submitted' }, cycle, '2027-03-01'), 'moderation');
assert.deepEqual(R.reminderFor('2026-12-10', '2026-12-03', config), { kind: 'remind', days: 7 });
assert.equal(R.reminderFor('2026-12-10', '2026-12-12', config).kind, 'escalate');
assert.equal(R.reminderFor('2026-12-10', '2026-12-05', config), null);
assert.deepEqual(R.validateConfig({ ...config, periods }, cycle.start_date, cycle.end_date), []);
assert.match(R.validateConfig({ ...config, categories: [{ min: 1, label: 'x' }] }).join(), /start at 0/);

console.log('kraRules: all checks passed');
