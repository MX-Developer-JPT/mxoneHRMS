// MRF pure rules. Run: node backend/tests/mrf.test.mjs
import assert from 'node:assert/strict';
import { normalizeJdText, jdLooksComplete, cleanForm, submitProblems, isMaterialJdChange, templateJd, fallbackKeywords, canTransition, noteSentences, dutiesFromNote, nextReqId, legacyMirror, DEFAULT_MASTERS } from '../utils/mrf.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const masters = { experience_range: DEFAULT_MASTERS.experience_range };
t('tags are de-duplicated case-insensitively and numbers/dates sanitised', () => {
  const f = cleanForm({ required_skills: ['React', 'react', ' Node '], number_of_positions: '3', ctc_min: '', target_hire_date: 'bad', hack: 'x' });
  assert.deepEqual(f.required_skills, ['React', 'Node']); assert.equal(f.number_of_positions, 3); assert.equal(f.ctc_min, null); assert.equal(f.target_hire_date, ''); assert.ok(!('hack' in f));
});
t('submission checks the essentials, replacement fields and experience / CTC order', () => {
  const ok = { budget_status: 'budgeted', exp_min_years: 1, exp_max_years: 2, requisition_type: 'new_position', department: 'Sales', designation: 'BDE', position_tier: 'executive', number_of_positions: 1, hiring_manager_id: 'u', employment_type: 'full_time', priority: 'high', work_arrangement: 'on_site', work_location: 'Noida', position_overview: 'Needed to grow dealer sales in Noida' };
  assert.deepEqual(submitProblems(ok, masters), []);
  assert.ok(submitProblems({ ...ok, budget_status: 'budget_replacement', requisition_type: 'replacement' }, masters).some(e => /replaced/i.test(e)));
  assert.ok(submitProblems({ ...ok, exp_min_years: 3, exp_max_years: 1 }, masters).some(e => /experience/i.test(e)));
  assert.ok(submitProblems({ ...ok, exp_min_years: null, exp_max_years: null }, masters).some(e => /Experience range is required/.test(e)));
  assert.match(submitProblems({ ...ok, budget_status: '' }, masters)[0], /Budget status/, 'budget status is asked first');
  assert.deepEqual(submitProblems({ ...ok, budget_status: 'budget_replacement', requisition_type: 'replacement', replaced_employee_user_id: 'u2', replacement_reason: 'Resigned' }, masters), []);
  assert.ok(submitProblems({ ...ok, budget_status: 'budget_replacement', requisition_type: 'replacement', replaced_employee_name: 'typed only', replacement_reason: 'x' }, masters).some(e => /Replacement Of/.test(e)), 'a typed name is not enough');
  assert.ok(submitProblems({ ...ok, target_hire_date: '2026-11-05' }, masters, { submissionDate: '2026-11-01' }).some(e => /too early/.test(e)));
  assert.deepEqual(submitProblems({ ...ok, target_hire_date: '2026-11-20' }, masters, { submissionDate: '2026-11-01' }), []);
  assert.ok(submitProblems({ ...ok, ctc_min: 9, ctc_max: 5 }, masters).some(e => /CTC/.test(e)));
  assert.equal(submitProblems({ ...ok, is_remote: true, work_location: '', remote_region: 'pan_india' }, masters).length, 0, 'custom / remote locations are accepted');
});
t('budget status decides the kind of requisition, and CTC is annual only', () => {
  const ok = { budget_status: 'budgeted', exp_min_years: 1, exp_max_years: 2, requisition_type: 'new_position', department: 'Sales', designation: 'BDE', position_tier: 'executive', number_of_positions: 1, hiring_manager_id: 'u', employment_type: 'full_time', priority: 'high', work_arrangement: 'on_site', work_location: 'Noida', position_overview: 'Needed to grow dealer sales in Noida' };
  for (const b of ['annual_budget', 'budgeted', 'non_budgeted']) for (const k of ['new_position', 'additional_manpower', 'backfill_expansion']) assert.deepEqual(submitProblems({ ...ok, budget_status: b, requisition_type: k }, masters), [], `${b} / ${k}`);
  for (const b of ['annual_budget', 'budgeted', 'non_budgeted']) assert.ok(submitProblems({ ...ok, budget_status: b, requisition_type: 'replacement', replaced_employee_user_id: 'u2', replacement_reason: 'x' }, masters).some((e) => /Budget Replacement/.test(e)), `${b} cannot be a replacement`);
  for (const k of ['new_position', 'additional_manpower', 'backfill_expansion']) assert.ok(submitProblems({ ...ok, budget_status: 'budget_replacement', requisition_type: k }, masters).some((e) => /only be of the kind Replacement/.test(e)), `budget replacement cannot be ${k}`);
  assert.equal(cleanForm({ ctc_frequency: 'monthly', ctc_min: '50000' }).ctc_frequency, 'annual');
  assert.deepEqual(DEFAULT_MASTERS.ctc_frequency.map((m) => m.value), ['annual']);
});
t('a short note on the role is required, and the Job Description is written from it', () => {
  const base = { budget_status: 'budgeted', exp_min_years: 1, exp_max_years: 2, requisition_type: 'new_position', department: 'IT', designation: 'Software Developer', position_tier: 'executive', number_of_positions: 1, hiring_manager_id: 'u', employment_type: 'full_time', priority: 'high', work_arrangement: 'on_site', work_location: 'Noida' };
  for (const note of [undefined, '', 'too short', ]) assert.ok(submitProblems({ ...base, position_overview: note, key_responsibilities: ['Code'] }, masters).some((e) => /short note/.test(e)));
  const note = 'maxvolt energy is looking for a software developer to support inhouse development of various business solutions. the candidate must understand business needs and requirements and implement them into a software';
  assert.deepEqual(submitProblems({ ...base, position_overview: note }, masters), []);
  assert.match(noteSentences(note)[0], /^MaxVolt Energy is looking .* solutions\.$/);
  assert.deepEqual(dutiesFromNote(note), ['Support inhouse development of various business solutions', 'Understand business needs and requirements and implement them into a software']);
  assert.deepEqual(dutiesFromNote('The person must be a graduate. They should have 3 years of work.'), []);
  const jd = templateJd({ ...base, position_overview: note });
  assert.match(jd, /ABOUT THE ROLE\s+MaxVolt Energy is looking for a software developer/);
  assert.ok(jd.includes('• Understand business needs and requirements'));
});
t('formatting edits are not material, wording edits are', () => {
  assert.equal(isMaterialJdChange('• Lead  the team.', '- lead the TEAM'), false); assert.equal(isMaterialJdChange('Lead the team', 'Lead the sales team'), true);
});
t('the fallback JD follows the structure and only shows CTC when disclosed', () => {
  const f = { designation: 'BDE', department: 'Sales', position_tier: 'executive', employment_type: 'full_time', ctc_min: 300000, ctc_max: 500000, work_city: 'Noida', key_responsibilities: ['Sell'] };
  const jd = templateJd(f, { masters: { position_tier: DEFAULT_MASTERS.position_tier } });
  assert.ok(/ABOUT MAXVOLT ENERGY/.test(jd) && /KEY RESPONSIBILITIES/.test(jd) && !/COMPENSATION/.test(jd));
  assert.ok(/COMPENSATION RANGE\n₹3,00,000/.test(templateJd({ ...f, disclose_ctc: true }, {})));
});
t('keyword fallback is department specific', () => {
  assert.ok(fallbackKeywords({ department: 'Software Development', designation: 'Software Developer' }).skills.includes('React.js'));
  assert.ok(fallbackKeywords({ department: 'Sales', designation: 'Business Development Executive' }).skills.includes('Dealer Management'));
});
t('workflow, ids and the legacy mirror', () => {
  assert.equal(canTransition('draft', 'published'), false); assert.equal(canTransition('pending_hr_publication', 'published'), true);
  assert.equal(nextReqId(['MRF-2026-0007', 'MRF-2025-0099'], 2026), 'MRF-2026-0008');
  assert.equal(legacyMirror({ designation: 'X', ctc_min: 100, ctc_max: 200 }).salary_range_max, 0); assert.equal(legacyMirror({ designation: 'X', ctc_min: 10, ctc_max: 20, ctc_frequency: 'monthly', disclose_ctc: true }).salary_range_max, 240);
});
t('the designation master is large, unique and includes the common roles', () => {
  const d = DEFAULT_MASTERS.designation; assert.ok(d.length > 400); assert.equal(new Set(d.map(x => x.value)).size, d.length);
  for (const l of ['Software Developer', 'Battery Design Engineer', 'Plant Head', 'Territory Manager', 'Chief Executive Officer', 'Accounts Executive', 'Other / Custom']) assert.ok(d.some(x => x.label === l), l);
});
t('the form-based JD reads like a real posting and passes the completeness check', () => {
  const f = { designation: 'Business Development Executive', department: 'Sales', position_tier: 'executive', employment_type: 'full_time', number_of_positions: 2, work_city: 'Noida', exp_min: '1_2', exp_max: '3_5', qualification: ['MBA'], required_skills: ['CRM'], key_responsibilities: ['generate qualified leads'] };
  const jd = templateJd(f, { masters: { ...masters, position_tier: DEFAULT_MASTERS.position_tier, employment_type: DEFAULT_MASTERS.employment_type }, hiringManagerName: 'Hari' });
  assert.ok(jdLooksComplete(jd)); assert.match(jd, /1–5 years of relevant experience/); assert.match(jd, /looking for 2 Business Development Executives/); assert.match(jd, /KEY COMPETENCIES\n• /);
  assert.ok((jd.match(/^• /gm) || []).length >= 10, 'responsibilities are topped up for the department');
});
t('AI output is tidied into the plain format and thin output is rejected', () => {
  assert.equal(normalizeJdText('## About the Role\n**We** hire.\n- one\n* two\nKey Responsibilities:\n1. do x'), 'ABOUT THE ROLE\nWe hire.\n• one\n• two\n\nKEY RESPONSIBILITIES\n• do x');
  assert.equal(jdLooksComplete('ABOUT THE ROLE\nshort'), false);
});
console.log(`\n${n} tests passed`);
