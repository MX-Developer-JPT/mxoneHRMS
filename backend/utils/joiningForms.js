// The two forms that follow an offer letter:
//   • Employee Enrollment Form  — the candidate's own details and documents, filled before joining;
//   • Pre-Joining Arrangements  — what the new joiner needs on day one (system, visiting cards, phone, e-mail ID, hotel…),
//     filled by the candidate's reporting manager.
// One definition drives the public page, the checks on the server and the way answers are shown to HR / IT / Front Desk.

export const KINDS = ['enrollment', 'prejoining'];
export const KIND_LABEL = { enrollment: 'Employee Enrollment Form', prejoining: 'Pre-Joining Arrangements' };
export const LINK_DAYS = 30;

const YESNO = ['Yes', 'No'];
// type: text | longtext | phone | date | select | yesno | file | files | pan | aadhaar | ifsc | pincode | number
// showIf: { field, equals }  — the question appears (and is checked) only then
export const ENROLLMENT = [
  { section: 'Personal details', fields: [
    { key: 'full_name', label: 'Full name (as on PAN)', type: 'text', required: true, prefill: 'full_name' },
    { key: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female', 'Other'], required: true },
    { key: 'mobile', label: 'Mobile number', type: 'phone', required: true, prefill: 'phone' },
    { key: 'dob', label: 'Date of birth', type: 'date', required: true },
    { key: 'doj', label: 'Date of joining', type: 'date', required: true, prefill: 'joining_date' },
    { key: 'marital_status', label: 'Marital status', type: 'select', options: ['Single', 'Married', 'Divorced', 'Widowed'], required: true },
    { key: 'blood_group', label: 'Blood group', type: 'select', options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
    { key: 'physically_challenged', label: 'Physically challenged', type: 'select', options: ['No', 'Yes', 'Partial'] },
  ] },
  { section: 'Identity documents', fields: [
    { key: 'pan', label: 'PAN number', type: 'pan', required: true },
    { key: 'pan_file', label: 'PAN card (photo or PDF)', type: 'file', required: true },
    { key: 'aadhaar', label: 'Aadhaar number', type: 'aadhaar', required: true },
    { key: 'aadhaar_file', label: 'Aadhaar card (photo or PDF)', type: 'file', required: true },
  ] },
  { section: 'Address and emergency contact', fields: [
    { key: 'current_address', label: 'Current address', type: 'longtext', required: true },
    { key: 'current_pincode', label: 'Current address pincode', type: 'pincode' },
    { key: 'permanent_same', label: 'Permanent address is the same as the current address', type: 'yesno' },
    { key: 'permanent_address', label: 'Permanent address', type: 'longtext', showIf: { field: 'permanent_same', equals: 'No' } },
    { key: 'permanent_pincode', label: 'Permanent address pincode', type: 'pincode', showIf: { field: 'permanent_same', equals: 'No' } },
    { key: 'emergency_name', label: 'Emergency contact name', type: 'text' },
    { key: 'emergency_relation', label: 'Relation', type: 'text' },
    { key: 'emergency_number', label: 'Emergency contact number', type: 'phone' },
  ] },
  { section: 'Education', note: 'Upload what you have; each is optional.', fields: [
    { key: 'graduation_file', label: 'Graduation marksheet or certificate', type: 'file' },
    { key: 'twelfth_file', label: '12th certificate', type: 'file' },
    { key: 'tenth_file', label: '10th certificate', type: 'file' },
  ] },
  { section: 'Family', fields: [
    { key: 'father_name', label: "Father's name", type: 'text' },
    { key: 'mother_name', label: "Mother's name", type: 'text' },
    { key: 'spouse_name', label: "Spouse's name", type: 'text', showIf: { field: 'marital_status', equals: 'Married' } },
  ] },
  { section: 'Bank details', note: 'Your salary will be paid to this account.', fields: [
    { key: 'bank_name', label: 'Bank name', type: 'text' },
    { key: 'account_holder', label: 'Account holder name', type: 'text' },
    { key: 'account_number', label: 'Bank account number', type: 'number' },
    { key: 'ifsc', label: 'IFSC code', type: 'ifsc' },
    { key: 'passbook_file', label: 'Passbook or cancelled cheque', type: 'file' },
  ] },
  { section: 'Previous employment', fields: [
    { key: 'fresher', label: 'This will be my first job (fresher)', type: 'yesno' },
    { key: 'last_company', label: 'Last company name', type: 'text', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'last_designation', label: 'Last designation', type: 'text', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'last_ctc', label: 'Last annual CTC', type: 'text', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'last_address', label: 'Last company address', type: 'text', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'uan', label: 'UAN number', type: 'number', required: true, showIf: { field: 'fresher', equals: 'No' } },
    { key: 'appointment_file', label: 'Appointment letter of the last company', type: 'file', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'appraisal_file', label: 'Last appraisal letter', type: 'file', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'resignation_file', label: 'Resignation acceptance / relieving letter', type: 'file', showIf: { field: 'fresher', equals: 'No' } },
    { key: 'salary_slips', label: 'Last 3 months salary slips', type: 'files', showIf: { field: 'fresher', equals: 'No' } },
  ] },
];

export const PREJOINING = [
  { section: 'Candidate', fields: [
    { key: 'candidate_name', label: 'Candidate name', type: 'text', required: true, prefill: 'full_name', locked: true },
  ] },
  { section: 'IT and communication', fields: [
    { key: 'system_required', label: 'System required', type: 'yesno', required: true },
    { key: 'system_type', label: 'Laptop or desktop', type: 'select', options: ['Laptop', 'Desktop'], required: true, showIf: { field: 'system_required', equals: 'Yes' } },
    { key: 'system_spec', label: 'Special system specification (if required)', type: 'longtext', showIf: { field: 'system_required', equals: 'Yes' } },
    { key: 'email_required', label: 'Official e-mail ID required', type: 'yesno', required: true },
    { key: 'email_wanted', label: 'E-mail ID to be created', type: 'text', required: true, placeholder: 'firstname.lastname@maxvoltenergy.com', showIf: { field: 'email_required', equals: 'Yes' } },
    { key: 'official_phone', label: 'Official phone required', type: 'yesno' },
    { key: 'official_number', label: 'Official contact number (SIM) required', type: 'yesno' },
  ] },
  { section: 'Front desk', fields: [
    { key: 'visiting_cards', label: 'Visiting cards required', type: 'yesno' },
    { key: 'hotel_booking', label: 'Hotel booking required', type: 'yesno' },
    { key: 'hotel_city', label: 'Hotel city / location', type: 'text', showIf: { field: 'hotel_booking', equals: 'Yes' } },
    { key: 'hotel_from', label: 'Check-in date', type: 'date', showIf: { field: 'hotel_booking', equals: 'Yes' } },
    { key: 'hotel_nights', label: 'Number of nights', type: 'number', showIf: { field: 'hotel_booking', equals: 'Yes' } },
  ] },
  { section: 'Anything else', fields: [
    { key: 'additional_resource', label: 'Additional resource', type: 'longtext' },
  ] },
];

export const definition = (kind) => (kind === 'prejoining' ? PREJOINING : ENROLLMENT);
export const allFields = (kind) => definition(kind).flatMap((s) => s.fields);

// which teams act on a pre-joining answer
export const IT_KEYS = ['system_required', 'system_type', 'system_spec', 'email_required', 'email_wanted'];
export const FRONT_DESK_KEYS = ['visiting_cards', 'official_phone', 'official_number', 'hotel_booking', 'hotel_city', 'hotel_from', 'hotel_nights'];
export const needsFrontDesk = (a = {}) => ['visiting_cards', 'official_phone', 'official_number', 'hotel_booking'].some((k) => a[k] === 'Yes');
export const needsIt = (a = {}) => a.system_required === 'Yes' || a.email_required === 'Yes';

const digits = (s) => String(s ?? '').replace(/\D/g, '');
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(new Date(s).getTime());
const safeUrl = (u) => typeof u === 'string' && u.length < 600 && (/^https?:\/\//i.test(u) || u.startsWith('/api/upload/file/'));
const shown = (f, a) => !f.showIf || String(a[f.showIf.field] ?? '') === f.showIf.equals;

function checkValue(f, v) {
  const s = typeof v === 'string' ? v.trim() : v;
  switch (f.type) {
    case 'phone': return digits(s).length >= 10 && digits(s).length <= 13 ? null : 'enter a valid phone number';
    case 'date': return isDate(s) ? null : 'enter a valid date';
    case 'pan': return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(s).toUpperCase()) ? null : 'a PAN looks like ABCDE1234F';
    case 'aadhaar': return digits(s).length === 12 ? null : 'an Aadhaar number has 12 digits';
    case 'ifsc': return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(s).toUpperCase()) ? null : 'an IFSC code looks like HDFC0001234';
    case 'pincode': return digits(s).length === 6 ? null : 'a pincode has 6 digits';
    case 'number': return /^[0-9 -]{1,30}$/.test(String(s)) ? null : 'enter digits only';
    case 'select': return f.options.includes(s) ? null : 'choose one of the options';
    case 'yesno': return YESNO.includes(s) ? null : 'choose Yes or No';
    case 'file': return safeUrl(s?.url) ? null : 'upload the file again';
    case 'files': return Array.isArray(s) && s.length <= 6 && s.every((x) => safeUrl(x?.url)) ? null : 'upload the files again';
    default: return String(s).length <= 600 ? null : 'too long';
  }
}

/** Cleans and checks the answers. Returns { answers, errors: { key: message } }; only questions that are showing are kept. */
export function checkAnswers(kind, raw = {}) {
  const answers = {}, errors = {};
  for (const f of allFields(kind)) {
    if (!shown(f, { ...raw })) continue;
    let v = raw[f.key];
    const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) { if (f.required) errors[f.key] = 'This is required'; continue; }
    if (f.type === 'file') v = { url: String(v.url || ''), name: String(v.name || 'file').slice(0, 120) };
    else if (f.type === 'files') v = (Array.isArray(v) ? v : []).map((x) => ({ url: String(x?.url || ''), name: String(x?.name || 'file').slice(0, 120) }));
    else v = String(v).trim().slice(0, f.type === 'longtext' ? 600 : 200);
    if (f.type === 'pan' || f.type === 'ifsc') v = v.toUpperCase();
    const bad = checkValue(f, v);
    if (bad) { errors[f.key] = bad; continue; }
    answers[f.key] = v;
  }
  return { answers, errors };
}

/** Plain rows [label, text] for a mail or a summary, for just the keys asked for. */
export function readable(kind, answers = {}, keys = null) {
  const out = [];
  for (const f of allFields(kind)) {
    if (keys && !keys.includes(f.key)) continue;
    const v = answers[f.key];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    out.push([f.label, f.type === 'file' ? (v.name || 'File') : f.type === 'files' ? v.map((x) => x.name).join(', ') : String(v)]);
  }
  return out;
}

export const isItDept = (d) => { const s = String(d || '').toLowerCase().trim(); return s === 'it' || s.includes('information technology') || /\bit\b/.test(s); };
