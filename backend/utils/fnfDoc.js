// The company's No Claim Agreement pack, as HR issues it: two pages of "Full and Final Settlement Agreement" followed by the
// "Full & Final Settlement Statement". Returns pdfmake content; the caller adds the letterhead and renders.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const COMPANY = 'MaxVolt Energy Industries Limited';

export function longDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''));
  if (!m) return '';
  const d = Number(m[3]);
  const suf = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  return `${d}${suf} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}
const shortDate = (ymd) => (longDate(ymd) ? `${String(ymd).slice(8, 10)}-${MONTHS[Number(String(ymd).slice(5, 7)) - 1].slice(0, 3)}-${String(ymd).slice(2, 4)}` : '');
export const honorific = (gender) => (/^f/i.test(String(gender || '')) ? 'Ms.' : /^m/i.test(String(gender || '')) ? 'Mr.' : '');
const money = (v) => (Math.round(Number(v) || 0) ? Math.round(Number(v)).toLocaleString('en-IN') : '-');

const EARNINGS = [['basic_salary', 'Basic Salary'], ['hra', 'HRA'], ['special_allowances', 'Special allowances'], ['conveyance', 'Conveyance'], ['gwi', 'GWI'], ['others', 'Others']];
// the second value says whether the row is printed even when nothing is deducted
const DEDUCTIONS = [['epf', 'EPF', true], ['esi', 'ESI', true], ['medical_insurance', 'Medical Insurance', true], ['tax', 'Tax', true], ['advance', 'Advance / Loan', false], ['epf_arrear', 'EPF Arrear', false], ['paid_amount', 'Amount already paid', false]];

/** `p`: { name, gender, employee_code, designation, department, pf_number, joining_date, resignation_date, leaving_date, ff_date } */
export function statementContent(p, fnf = {}, { stamp = '' } = {}) {
  const c = (text, o = {}) => ({ text: String(text ?? ''), fontSize: 8.4, lineHeight: 1, margin: [2, 0, 2, 0], ...o });
  const b = (text, o = {}) => c(text, { bold: true, ...o });
  const right = (v, o = {}) => c(money(v), { alignment: 'right', ...o });
  const full = (cell) => [{ ...cell, colSpan: 4 }, {}, {}, {}];
  const line = (label, value, o = {}) => [c(label, { colSpan: 3, ...o }), {}, {}, right(value, o)];
  const d = fnf.deductions || {}, o = fnf.other_earnings || {};
  const noticeDays = Number(fnf.notice?.recoverable_days ?? fnf.notice_days) || 0;
  const leaveDays = Number(o.leave_encashment?.days) || 0;

  const body = [
    full(b('Full & Final Settlement Statement', { alignment: 'center', fontSize: 12.5, fillColor: '#dbeafe' })),
    full(b(COMPANY, { alignment: 'center', fontSize: 11.5, fillColor: '#dcfce7' })),
    full(c('E-82, Bulandshahr Road, Industrial Area, Ghaziabad, U.P. 201009', { alignment: 'center' })),
    [c('Name of the employee'), c(p.name), c('F&F Date'), c(shortDate(p.ff_date), { alignment: 'right' })],
    [c('Employee ID'), c(p.employee_code), c('Joining Date'), c(shortDate(p.joining_date), { alignment: 'right' })],
    [c('Designation'), c(p.designation), c('Date of Resignation'), c(shortDate(p.resignation_date), { alignment: 'right' })],
    [c('Department'), c(p.department), c('Date of Leaving'), c(shortDate(p.leaving_date), { alignment: 'right' })],
    [c('PF Account Number'), c(p.pf_number), c(''), c('')],
    [b('Salary particulars', { colSpan: 2, alignment: 'center' }), {}, b('For the month'), b(fnf.for_month || '', { alignment: 'center' })],
    [b('Total days in the month'), b(fnf.total_days_in_month, { alignment: 'center' }), b('Paid days', { alignment: 'center' }), b(fnf.paid_days, { alignment: 'center' })],
    [b('Earnings', { colSpan: 2 }), {}, b('Actual', { alignment: 'right' }), b('Earned', { alignment: 'right' })],
    ...EARNINGS.map(([k, label]) => [c(label, { colSpan: 2 }), {}, right(fnf.earnings?.[k]?.actual), right(fnf.earnings?.[k]?.earned)]),
    [b('Total', { colSpan: 2 }), {}, right(fnf.total_earnings_actual, { bold: true }), right(fnf.total_earnings_earned, { bold: true })],
    full(b('Less Deductions (-)', { alignment: 'center' })),
    ...DEDUCTIONS.filter(([k, , always]) => always || Number(d[k])).map(([k, label]) => line(label, d[k])),
    ...(d.other_lines || []).map((l) => line(l.label || 'Other deduction', l.amount)),
    line(`Notice Period${noticeDays ? ` (${noticeDays} days)` : ''}`, d.notice_period),
    line('Total Deductions', fnf.total_deductions, { bold: true }),
    full(b('Other Earnings', { alignment: 'center' })),
    line(`Leave encashment${leaveDays ? ` (${leaveDays} days)` : ''}`, o.leave_encashment?.amount),
    line(`Gratuity${Number(o.gratuity?.amount) ? ` (${o.gratuity.years} years)` : ''}`, o.gratuity?.amount),
    line(`Bonus / VPP${o.bonus?.eligibility_period ? ` (${o.bonus.eligibility_period})` : ''}`, o.bonus?.amount),
    line('OT', o.ot),
    line(o.others_label || 'Others', o.others),
    [b('Net Payable (Rs)', { colSpan: 3, fontSize: 10 }), {}, {}, right(fnf.net_payable, { bold: true, fontSize: 10 })],
    [{ text: ' ', colSpan: 2, margin: [0, 6, 0, 6] }, {}, c('Manager - HR & Admin', { colSpan: 2, alignment: 'center', margin: [2, 8, 2, 0] }), {}],
    [b('Verified By', { colSpan: 2, alignment: 'center' }), {}, b('Prepared & Approved By', { colSpan: 2, alignment: 'center' }), {}],
    full(b('Declaration', { alignment: 'center', decoration: 'underline' })),
    full(c(`I hereby confirm that the Full & Final Settlement amount INR ${Math.round(Number(fnf.net_payable) || 0)}, as stated above is payable to me by the Company. Upon receipt of the said amount, I shall have no further claims, demands, or dues whatsoever against the Company.`)),
  ];
  void stamp;
  return [{ table: { widths: ['27%', '25%', '24%', '24%'], body }, layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, paddingTop: () => 1.4, paddingBottom: () => 1.4 } }];
}

export function agreementContent(p, fnf = {}, { stamp = '', acceptedName = '', acceptedAt = '' } = {}) {
  const who = [honorific(p.gender), p.name].filter(Boolean).join(' ');
  const date = longDate(p.ff_date);
  const para = (text, o = {}) => ({ text, margin: [0, 0, 0, 9], alignment: 'justify', ...o });
  const item = (n, title, text) => ({ columns: [{ width: 18, text: `${n}.`, bold: true }, { width: '*', stack: [{ text: `${title}:`, bold: true }, { text, alignment: 'justify' }] }], margin: [14, 0, 0, 10] });
  const confidential = (o = {}) => ({ text: '(Confidential)', bold: true, alignment: 'center', margin: [0, 14, 0, 0], ...o });
  const bold = (t) => ({ text: t, bold: true });
  return [
    { text: 'PRIVATE & STRICTLY CONFIDENTIAL', bold: true, decoration: 'underline', alignment: 'center', margin: [0, 0, 0, 16] },
    para(bold(date).text, { bold: true }),
    { stack: ['To,', who, `Emp Code – ${p.employee_code || ''}`], bold: true, margin: [0, 0, 0, 16] },
    { text: 'Full and Final Settlement Agreement', bold: true, decoration: 'underline', alignment: 'center', margin: [0, 0, 0, 16] },
    para(['This letter serves as confirmation of the full and final settlement between ', bold(COMPANY), ', hereinafter referred to as "', bold(COMPANY), '," and you, ', bold(`“${who}”`), ' regarding the termination of your employment.']),
    para(['As of ', bold(date), ', both parties agree to the terms and conditions outlined in this Full and Final Settlement Agreement, which includes the settlement of all outstanding dues, claims, and entitlements related to your employment with the Company.'], { margin: [32, 4, 0, 12] }),
    item(1, 'Final Settlement Amount', 'The Company has calculated and disbursed the final settlement amount to you, covering all your outstanding dues, including but not limited to salary, benefits, and any other entitlements up to the last working day.'),
    item(2, 'Release of Claims', 'In consideration of the settlement amount received, you hereby release and discharge the Company, its officers, directors, employees, and agents from any and all claims, demands, actions, causes of action, or liabilities, whether known or unknown, arising out of or in any way connected with your employment or the termination thereof.'),
    item(3, 'Waiver of Future Claims', 'You acknowledge and agree that, following the date of this Full and Final Settlement Agreement, you shall not be eligible to make any further claims or demands, whether for reimbursement, compensation, or any other form of entitlement related to your employment with the Company.'),
    confidential(),
    { stack: [item(4, 'Confidentiality', 'Both parties agree to maintain the confidentiality of the terms and conditions of this settlement. You agree not to disclose any details regarding this settlement to any third party, except as required by law.')], pageBreak: 'before' },
    item(5, 'Acknowledgment', 'By signing below, you acknowledge that you have received the final settlement amount and that you have no further claims or entitlements against the Company.'),
    para('Please sign this Full and Final Settlement Agreement to signify your acceptance and understanding of its terms.\nThis agreement is effective upon both parties signing.', { margin: [32, 6, 0, 34] }),
    { text: ['Employee Name: ', { text: who, bold: true, decoration: 'underline' }], margin: [0, 0, 0, acceptedName ? 4 : 40] },
    ...(acceptedName ? [{ text: `Digitally accepted by ${acceptedName} on ${acceptedAt}`, fontSize: 9, italics: true, margin: [0, 0, 0, 30] }] : []),
    { text: 'Maxvolt Energy Industries Limited', bold: true, margin: [0, 0, 0, 4] },
    ...(stamp ? [{ image: 'stamp', width: 104, margin: [0, -22, 0, -14] }] : [{ text: ' ', margin: [0, 0, 0, 34] }]),
    { stack: ['__________________________', 'Name: Head - HR', `Date: ${date}`], bold: true },
    confidential(),
    { text: '(Confidential)', bold: true, alignment: 'center', margin: [0, 0, 0, 10], pageBreak: 'before' },
    ...statementContent(p, fnf, { stamp }),
    confidential({ margin: [0, 8, 0, 0] }),
  ];
}
