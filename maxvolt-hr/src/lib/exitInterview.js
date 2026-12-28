// Copy of backend/utils/exitInterviewForm.js — change both together (backend/tests/fnfCalc.test.mjs checks).
// The company's "Exit Interview Form", question for question. The screen uses the same list (maxvolt-hr/src/lib/exitInterview.js).

export const ROLE_STATEMENTS = [
  'I was encouraged to take initiative and experiment with new and creative ideas',
  'I always got the cooperation and support from my colleagues in other Departments/Divisions',
  'My job in this organization was meaningful and satisfying',
  'I was generally satisfied with my performance assessment',
  'The personnel policies in this organization are associate friendly',
  'I was free to express and discuss my feelings with my boss, be it on official or personal matters',
  'I have been given fair rewards based on my performance',
  'I could approach the senior management if required',
  'My work added value to me',
  'I was respected as an individual in the organization',
  'The salary I received was commensurate with the job I performed',
  'My seniors, colleagues and subordinates trusted me',
];

export const MANAGER_STATEMENTS = [
  'My reporting manager treated me with respect and dignity.',
  'My reporting manager provided me with the necessary guidance and support to perform my job effectively.',
  'I was comfortable discussing my work-related concerns with my reporting manager.',
  'My reporting manager listened to my ideas, suggestions and concerns.',
  'My reporting manager provided fair and constructive feedback on my performance.',
  'My reporting manager appreciated and recognized my contribution.',
  'My reporting manager treated team members fairly and without bias.',
  'My reporting manager encouraged me to take initiative and try new ideas.',
  'My reporting manager maintained open and transparent communication with me.',
  'My reporting manager supported my learning, development and career growth.',
  'I received adequate support from my reporting manager during challenging situations.',
  'Overall, I was satisfied with the support and leadership provided by my reporting manager.',
];

export const SCALE = '1 - Strongly Disagree | 2 - Disagree | 3 - Neutral | 4 - Agree | 5 - Strongly Agree';
export const REASON_SLOTS = 5;

export const TEXTS = {
  strengths: 'Strengths of Maxvolt, as an Organization',
  improvements: 'Areas of improvement for Maxvolt, as an Organization',
  treated_well: 'Did the organization treat you well after you decided to quit? If no, please provide details.',
  rejoin_reason: 'Given the opportunity, would you like to rejoin the organization? Please give reasons.',
  new_job: 'How is your new assignment compared with that in Maxvolt in terms of designation, compensation and job responsibilities?',
};

/** What is missing from a submitted form ('' when complete). */
export function interviewProblem(iv = {}) {
  const rated = (list) => Array.isArray(list) && list.length >= 12 && list.every((n) => Number(n) >= 1 && Number(n) <= 5);
  if (!rated(iv.role_ratings)) return 'Please rate all 12 statements about your job and role';
  if (!rated(iv.manager_ratings)) return 'Please rate all 12 statements about your reporting manager';
  if (!(iv.reasons || []).some((r) => String(r || '').trim())) return 'Please give your main reason for leaving';
  if (typeof iv.would_rejoin !== 'boolean') return 'Please say whether you would like to rejoin';
  if (!String(iv.signature_name || '').trim()) return 'Please type your name as your signature';
  return '';
}

/** pdfmake content of a completed (or blank) form. */
export function interviewContent(p, iv = {}) {
  const c = (text, o = {}) => ({ text: String(text ?? ''), fontSize: 9, margin: [3, 2, 3, 2], ...o });
  const b = (text, o = {}) => c(text, { bold: true, ...o });
  const head = (text) => ({ text, bold: true, fontSize: 10, margin: [0, 10, 0, 4] });
  const box = (value) => ({ table: { widths: ['*'], body: [[c(value || ' ', { margin: [4, 4, 4, value ? 4 : 18] })]] } });
  const ratings = (statements, given) => ({
    table: { headerRows: 1, widths: [30, '*', 66], body: [
      [b('S. No.'), b('Statement'), b('Rating (1–5)', { alignment: 'center' })],
      ...statements.map((s, i) => [c(i + 1), c(s), c(given?.[i] || '', { alignment: 'center' })]),
    ] },
  });
  const reasons = (iv.reasons || []).filter((r) => String(r || '').trim());
  return [
    { text: 'EXIT INTERVIEW FORM', bold: true, fontSize: 13, alignment: 'center', margin: [0, 0, 0, 10] },
    { table: { widths: ['21%', '29%', '21%', '29%'], body: [
      [b('Name'), c(p.name), b('Employee Code'), c(p.employee_code)],
      [b('Department'), c(p.department), b('Date of Joining'), c(p.joining_date)],
      [b('Date of Resignation'), c(p.resignation_date), b('Date of Leaving'), c(p.leaving_date)],
      [b('Designation on Joining'), c(iv.designation_on_joining), b('Designation on Leaving'), c(p.designation)],
      [b('Personal Contact No.'), c(iv.personal_contact), b('Personal Mail ID'), c(iv.personal_email)],
    ] } },
    head('JOB RESPONSIBILITIES / ROLE'),
    c('Kindly rate your opinion about Maxvolt and its systems on a five-point rating scale where:'), c(SCALE, { italics: true }),
    ratings(ROLE_STATEMENTS, iv.role_ratings),
    head('Reporting Manager / Supervisor'), c(SCALE, { italics: true }),
    ratings(MANAGER_STATEMENTS, iv.manager_ratings),
    head(`${TEXTS.strengths}:`), box(iv.strengths),
    head(`${TEXTS.improvements}:`), box(iv.improvements),
    head('ON LEAVING'),
    c(`a) ${TEXTS.treated_well}`), box(iv.treated_well),
    c(`b) ${TEXTS.rejoin_reason}`, { margin: [3, 8, 3, 2] }),
    box([typeof iv.would_rejoin === 'boolean' ? (iv.would_rejoin ? 'Yes.' : 'No.') : '', iv.rejoin_reason].filter(Boolean).join(' ')),
    head('Main reasons for leaving Maxvolt (in order of priority)'),
    box(reasons.map((r, i) => `${i + 1}. ${r}`).join('\n')),
    head('NEW JOB'), c(TEXTS.new_job), box(iv.new_job),
    { columns: [
      { text: `Signature of the Outgoing Associate: ${iv.signature_name || '____________________'}`, fontSize: 10 },
      { text: `Date: ${String(iv.completed_at || '').slice(0, 10)}`, fontSize: 10, alignment: 'right' },
    ], margin: [0, 26, 0, 0] },
  ];
}
