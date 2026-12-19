// Reads the facts an application form asks for straight out of the text of a CV — no AI, nothing leaves the server.
// Every value is either found in the text or left empty; nothing is guessed. `confidence` says how sure each field is, so the
// careers page can tell the candidate which fields to double-check.
import { experienceFromDates, workHistory, detectSkills } from './cvScreening.js';

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const clean = (s) => String(s || '').replace(/[\u00a0\u2022\u25cf\u25aa\uf0b7\uf0a7]/g, ' ').replace(/[ \t]+/g, ' ').trim();
const lines = (text) => String(text || '').replace(/\r/g, '').split('\n').map(clean);
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s'’-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

// ── contacts ──
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
export function findEmail(text) {
  const all = (String(text || '').match(EMAIL_RE) || []).map((e) => e.toLowerCase().replace(/\.+$/, ''));
  const real = all.filter((e) => !/^(example|your|name|email|test)@/.test(e) && !/@(example|domain|email)\./.test(e));
  return real[0] || '';
}
/** An Indian mobile number: 10 digits starting 6-9, optionally with +91 / 0091 / 0, spaces, dashes, dots or brackets. */
export function findPhone(text) {
  const ls = lines(text);
  const MOB = /(?:^|[^\d])(?:(?:\+|00)?\s*91[\s.\-()]*|0[\s.\-]*)?(\(?[6-9]\d{2}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}|[6-9]\d{4}[\s.\-]?\d{5})(?!\d)/;
  const digits = (m) => m.replace(/\D/g, '');
  const cands = [];
  ls.forEach((l, i) => {
    if (/(dob|d\.o\.b|date of birth|born|pin ?code|pincode|aadhaar|aadhar|pan\b|passport|employee id|emp id|reg(?:istration)? no|roll no|ctc|salary|lpa|invoice|ref no)/i.test(l) && !/(mobile|phone|contact|tel|cell|whatsapp)/i.test(l)) return;
    const m = l.match(MOB);
    if (!m) return;
    const d = digits(m[1]);
    if (d.length !== 10 || !/^[6-9]/.test(d)) return;
    // reject something that is part of a longer run of digits (an ID, a date range written without spaces)
    const start = m.index + m[0].indexOf(m[1]);
    if (/\d/.test(l[start - 1] || '') && !/[+\s]/.test(l[start - 1] || '')) return;
    const labelled = /(mobile|phone|contact|tel|cell|whatsapp|call|mob\b|ph\b)/i.test(l);
    cands.push({ d, score: (labelled ? 10 : 0) + (i < 15 ? 5 : 0) - Math.min(i, 40) / 100 });
  });
  cands.sort((a, b) => b.score - a.score);
  return cands[0]?.d || '';
}
export function findLinks(text) {
  const t = String(text || '');
  const grab = (re) => { const m = t.match(re); return m ? m[0].replace(/[).,;]+$/, '') : ''; };
  const linkedin = grab(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|pub)\/[A-Za-z0-9_%\-.]+\/?/i);
  const github = grab(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)?/i);
  const portfolio = grab(/https?:\/\/(?!(?:[a-z]{2,3}\.)?(?:linkedin|github|facebook|instagram|twitter|x)\.com)(?:www\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s)]*)?/i);
  const fix = (u) => (u && !/^https?:\/\//i.test(u) ? `https://${u}` : u);
  return { linkedin: fix(linkedin), github: fix(github), portfolio: fix(portfolio) };
}

// ── name ──
const NOT_A_NAME = /resume|curriculum|vitae|\bcv\b|profile|biodata|bio-data|contact|e-?mail|mobile|phone|address|objective|summary|page \d|confidential|career|personal|details|declaration|experience|education|skills|projects?|references?|linkedin|github|curriculum|updated|www\.|\.com|passport|permanent|present|current|date of birth|dob|gender|nationality|marital|languages?|hobbies|interests?|about me|technical|professional|academic|qualification|engineer(?:ing)?\b|manager\b|developer\b|executive\b|analyst\b|consultant\b|intern\b|officer\b|accountant\b|designer\b|specialist\b|technician\b|supervisor\b|fresher\b|looking|seeking|years?\b|university|college|institute|school|pvt|ltd|limited|technologies|solutions|industries/i;
function nameFromLine(l) {
  let s = clean(l).replace(/^(name|full name|candidate name|applicant name|candidate)\s*[:\-–]\s*/i, '').replace(/^(mr|mrs|ms|miss|dr|shri|smt|er)\.?\s+/i, '');
  if (!s || s.length > 48 || /[@\d:/\\|]/.test(s)) return '';
  if (NOT_A_NAME.test(s)) return '';
  const words = s.replace(/[^A-Za-z.'’ -]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 5) return '';
  if (!words.every((w) => /^[A-Za-z][A-Za-z.'’-]*$/.test(w))) return '';
  if (words.join('').replace(/[.'’-]/g, '').length < 3) return '';
  // a lone one-letter initial between names is fine ("Rahul K Sharma"); a line of short fragments is not a name
  if (words.filter((w) => w.replace(/\./g, '').length === 1).length > 2) return '';
  return titleCase(words.join(' ').replace(/\s+/g, ' '));
}
export function findName(text, { filename = '', email = '' } = {}) {
  const ls = lines(text);
  // an explicit "Name: ..." label anywhere near the top
  for (const l of ls.slice(0, 40)) {
    const m = l.match(/^(?:full\s+)?(?:candidate\s+|applicant\s+)?name\s*[:\-–]\s*(.+)$/i);
    if (m) { const n = nameFromLine(m[1]); if (n) return { value: n, confidence: 'high' }; }
  }
  // the first plausible line at the top, ideally the one right above the contact details
  const top = ls.slice(0, 16);
  const contactAt = top.findIndex((l) => /@|\+?\d[\d\s()-]{8,}/.test(l));
  const order = contactAt > 0 ? [...top.slice(0, contactAt).reverse(), ...top.slice(contactAt + 1)] : top;
  // "Sanjay Kumar | Software Engineer" / "Sanjay Kumar – Delhi": the name is the first part of a line with separators
  const lineName = (l) => nameFromLine(l) || (/[|•·]|\s[–—-]\s/.test(l) ? nameFromLine(l.split(/\s*[|•·]\s*|\s[–—-]\s/)[0]) : '');
  const firstGood = top.map(lineName).find(Boolean);
  const nearContact = order.map(lineName).find(Boolean);
  const pick = firstGood || nearContact;
  if (pick) return { value: pick, confidence: firstGood && ls.indexOf(top.find((x) => lineName(x))) < 6 ? 'high' : 'medium' };
  const base = String(filename).replace(/\.[a-z0-9]+$/i, '').replace(/[_\-.()]+/g, ' ').replace(/\b(cv|resume|curriculum|vitae|updated|latest|final|new|naukri|linkedin|copy|\d+)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const fromFile = nameFromLine(base);
  if (fromFile) return { value: fromFile, confidence: 'low' };
  const local = String(email).split('@')[0].replace(/[._\d]+/g, ' ').trim();
  const fromMail = local.split(' ').length >= 2 ? nameFromLine(local) : '';
  return fromMail ? { value: fromMail, confidence: 'low' } : { value: '', confidence: 'none' };
}

// ── city ──
const CITIES = ['Ghaziabad', 'Noida', 'Greater Noida', 'Gurugram', 'Gurgaon', 'Delhi', 'New Delhi', 'Faridabad', 'Meerut', 'Hapur', 'Muzaffarnagar', 'Saharanpur', 'Moradabad', 'Bareilly', 'Aligarh', 'Agra', 'Mathura', 'Lucknow', 'Kanpur', 'Varanasi', 'Prayagraj', 'Allahabad', 'Gorakhpur', 'Dehradun', 'Haridwar', 'Roorkee', 'Rishikesh', 'Haldwani',
  'Chandigarh', 'Mohali', 'Panchkula', 'Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Ajmer', 'Bhiwadi', 'Alwar', 'Sonipat', 'Panipat', 'Karnal', 'Rohtak', 'Hisar', 'Ambala', 'Bahadurgarh', 'Bulandshahr', 'Modinagar', 'Loni', 'Sahibabad', 'Indirapuram', 'Vaishali', 'Vasundhara',
  'Mumbai', 'Navi Mumbai', 'Thane', 'Pune', 'Nagpur', 'Nashik', 'Aurangabad', 'Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Gandhinagar', 'Bhopal', 'Indore', 'Jabalpur', 'Gwalior', 'Raipur', 'Bhilai', 'Bilaspur',
  'Bengaluru', 'Bangalore', 'Mysuru', 'Mysore', 'Hubli', 'Mangaluru', 'Mangalore', 'Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem', 'Hyderabad', 'Secunderabad', 'Warangal', 'Visakhapatnam', 'Vijayawada', 'Tirupati', 'Kochi', 'Cochin', 'Thiruvananthapuram', 'Trivandrum', 'Kozhikode', 'Thrissur',
  'Kolkata', 'Howrah', 'Durgapur', 'Siliguri', 'Bhubaneswar', 'Cuttack', 'Rourkela', 'Ranchi', 'Jamshedpur', 'Dhanbad', 'Patna', 'Gaya', 'Guwahati', 'Shillong', 'Imphal', 'Srinagar', 'Jammu', 'Shimla', 'Solan', 'Baddi', 'Panaji', 'Goa', 'Pondicherry', 'Puducherry', 'Dubai', 'Abu Dhabi', 'Singapore'];
const CITY_RE = new RegExp(`\\b(${CITIES.map((c) => c.replace(/ /g, '\\s+')).sort((a, b) => b.length - a.length).join('|')})\\b`, 'i');
const CITY_RE_G = new RegExp(CITY_RE.source, 'gi');
// an address reads "locality, city": the right-most place named on the line is the city
const lastCity = (l) => { const all = [...String(l).matchAll(CITY_RE_G)]; return all.length ? all[all.length - 1] : null; };
const CITY_ALIAS = { gurgaon: 'Gurugram', bangalore: 'Bengaluru', allahabad: 'Prayagraj', cochin: 'Kochi', trivandrum: 'Thiruvananthapuram', mysore: 'Mysuru', mangalore: 'Mangaluru', 'new delhi': 'Delhi', pondicherry: 'Puducherry' };
const cityName = (raw) => { const k = raw.toLowerCase().replace(/\s+/g, ' '); return CITY_ALIAS[k] || titleCase(raw.replace(/\s+/g, ' ')); };
export function findCity(text) {
  const ls = lines(text);
  // a labelled line first (current location / city / address)
  for (const l of ls.slice(0, 60)) {
    if (/^(?:current\s+|present\s+|preferred\s+)?(?:location|city|address|residence|resides|current address|present address|place)\b\s*[:\-–]/i.test(l)) {
      if (/^(?:preferred)/i.test(l)) continue;
      const m = lastCity(l); if (m) return { value: cityName(m[1]), confidence: 'high' };
    }
  }
  // the header block (name, address and contact details) — the candidate's own location
  for (const l of ls.slice(0, 14)) {
    if (/@|\d{5}/.test(l) || /(address|location|city|resid)/i.test(l) || /,/.test(l)) {
      if (/(university|college|institute|school|pvt|ltd|limited|company)/i.test(l)) continue;
      const m = lastCity(l); if (m) return { value: cityName(m[1]), confidence: 'medium' };
    }
  }
  return { value: '', confidence: 'none' };
}

// ── experience, current job ──
const NUM_WORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };
/** "5+ years of experience", "over 10 years", "3 years 6 months" — a statement about the whole career. */
export function statedExperience(text) {
  const ls = lines(text).slice(0, 60).join('\n');
  const word = Object.keys(NUM_WORD).join('|');
  const m = ls.match(new RegExp(`(?:over|more than|around|approximately|approx\\.?|nearly|about|total of|having|with)?\\s*(\\d+(?:\\.\\d+)?|${word})\\s*\\+?\\s*(?:years?|yrs?)(?:\\s*(?:and|&)?\\s*(\\d+)\\s*months?)?\\s*(?:of\\s+)?(?:total\\s+|overall\\s+|professional\\s+|relevant\\s+|industry\\s+|work\\s+)?(?:experience|exp\\b|expertise)`, 'i'));
  if (!m) return null;
  const left = ls.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
  if (/\bin\s+[a-z]+\s*$/.test(left) && false) return null;
  let y = NUM_WORD[m[1].toLowerCase()] ?? Number(m[1]);
  if (m[2]) y += Number(m[2]) / 12;
  return y >= 0 && y <= 50 ? Math.round(y * 10) / 10 : null;
}
const DESIG_RE = /\b(engineer|developer|manager|executive|officer|analyst|lead|head|director|associate|technician|supervisor|assistant|consultant|intern|trainee|accountant|designer|specialist|coordinator|administrator|architect|president|vp|programmer|tester|scientist|auditor|planner|buyer|operator|foreman|inspector|representative|recruiter|strategist|advisor|adviser|controller|partner|founder|proprietor|principal|teacher|lecturer|professor|apprentice|sde|qa|hr)\b/i;
const COMPANY_RE = /\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|corp(?:oration)?|technologies|technology|industries|industry|solutions|systems|enterprises|group|bank|motors|energy|power|electricals?|electronics|infra(?:structure)?|services|consulting|labs?|software|softech|infotech|international|global|India|company|co\.|works|manufacturing|engineering|foods?|pharma|textiles?|logistics|retail|ventures|holdings)\b/i;
const DATE_ANY = new RegExp(`(?:${MONTH}\\.?[\\s,'’-]*(?:\\d{2,4})|\\b(?:0?[1-9]|1[0-2])[/.-](?:19|20)\\d{2}\\b|\\b(?:19|20)\\d{2}\\b)`, 'i');
const PRESENT_RE = /\b(present|current|till date|to date|till now|ongoing|continuing|now|today)\b/i;
const RANGE_LINE = new RegExp(`(?:${MONTH}\\.?[\\s,'’-]*(?:\\d{2,4})|\\b(?:0?[1-9]|1[0-2])[/.-](?:19|20)\\d{2}\\b|\\b(?:19|20)\\d{2}\\b)\\s*(?:-|–|—|to|till|until)\\s*(?:${MONTH}\\.?[\\s,'’-]*(?:\\d{2,4})|\\b(?:0?[1-9]|1[0-2])[/.-](?:19|20)\\d{2}\\b|\\b(?:19|20)\\d{2}\\b|present|current|till date|to date|till now|ongoing|now|today)`, 'i');

const stripDates = (s) => clean(String(s).replace(new RegExp(RANGE_LINE.source, 'ig'), ' ').replace(/\(\s*\)/g, ' ').replace(/[|•·]+\s*$/g, ''));
const SECTION_HEAD = /^(?:work\s+experience|professional\s+experience|employment(?:\s+history)?|experience|career\s+(?:summary|history|profile)|work\s+history|professional\s+background|organi[sz]ational\s+experience)\s*:?$/i;
const OTHER_HEAD = /^(?:education(?:al)?(?:\s+qualifications?)?|academic(?:s|\s+(?:qualifications?|profile|details))?|qualifications?|skills?|technical\s+skills|key\s+skills|core\s+competenc(?:y|ies)|projects?|certifications?|achievements?|awards?|personal\s+(?:details|information)|declaration|references?|languages?|hobbies|interests|training|internships?|summary|profile|objective)\s*:?$/i;

function experienceBlock(ls) {
  let s = ls.findIndex((l) => SECTION_HEAD.test(l.replace(/[^A-Za-z &/]/g, '').trim()) && l.length < 40);
  if (s < 0) return { from: 0, to: ls.length, found: false };
  let e = ls.length;
  for (let i = s + 1; i < ls.length; i++) { if (OTHER_HEAD.test(ls[i].replace(/[^A-Za-z &/]/g, '').trim()) && ls[i].length < 40) { e = i; break; } }
  return { from: s + 1, to: e, found: true };
}
/** Splits "Role at Company", "Role | Company", "Company – Role", "Role, Company" into its two halves when exactly one side reads as a role. */
function splitRoleCompany(l) {
  const s = stripDates(l).replace(/^[-•·*]\s*/, '');
  if (!s || s.length > 120) return null;
  // "at", "@" and "|" clearly separate a role from an employer; a dash or comma may be part of the title ("Assistant Manager - Production"),
  // so there the employer must look like a company name.
  const tries = [[/\s+(?:at|@)\s+|\s*\|\s*/i, false], [/\s+[–—-]\s+|,\s+(?=[A-Z])/, true]];
  for (const [sep, strict] of tries) {
    const parts = s.split(sep).map(clean).filter(Boolean);
    if (parts.length < 2) continue;
    const roleIdx = parts.findIndex((p) => DESIG_RE.test(p) && p.split(' ').length <= 8);
    if (roleIdx < 0) continue;
    const rest = parts.filter((_, i) => i !== roleIdx);
    const comp = rest.find((p) => COMPANY_RE.test(p)) || (strict ? null : rest.find((p) => !DESIG_RE.test(p) && /^[A-Z0-9]/.test(p) && p.split(' ').length <= 8));
    if (comp) return { designation: parts[roleIdx], company: comp };
  }
  return null;
}
const tidy = (s) => clean(String(s).replace(/^(?:designation|position|role|title|company|organi[sz]ation|employer|working\s+(?:as|at|with|in)|currently\s+(?:working\s+)?(?:as|at|with))\s*[:\-–]?\s*/i, '').replace(/[,;|:-]+$/, ''));
export function findCurrentJob(text) {
  const ls = lines(text);
  // labelled facts win
  let company = '', designation = '';
  for (const l of ls) {
    let m = l.match(/^(?:current|present)\s+(?:company|employer|organi[sz]ation)\s*[:\-–]\s*(.+)$/i); if (m && !company) company = tidy(m[1]);
    m = l.match(/^(?:current|present)\s+(?:designation|position|role|job\s+title|title)\s*[:\-–]\s*(.+)$/i); if (m && !designation) designation = tidy(m[1]);
  }
  if (company && designation) return { company, designation, confidence: 'high', ongoing: true };
  const blk = experienceBlock(ls);
  const idxs = [];
  for (let i = blk.from; i < blk.to; i++) if (RANGE_LINE.test(ls[i])) idxs.push(i);
  if (!idxs.length) return { company, designation, confidence: company || designation ? 'high' : 'none', ongoing: !!(company || designation) };
  // the ongoing role: first date range that ends "present"; resumes list the latest role first
  const ongoing = idxs.find((i) => PRESENT_RE.test(ls[i].slice((ls[i].match(RANGE_LINE) || { index: 0 }).index)) );
  if (ongoing == null) return { company, designation, confidence: company || designation ? 'high' : 'none', ongoing: false };
  // look at the line itself and its neighbours: the role and the company sit on, just above, or just below the dates
  const win = [];
  for (let d = 0; d <= 3; d++) { for (const j of [ongoing - d, ongoing + d]) if (j >= blk.from - 1 && j < blk.to && j >= 0 && !win.includes(j)) win.push(j); }
  const around = win.map((j) => ls[j]);
  for (const l of around) {
    const both = splitRoleCompany(l);
    if (both) { company = company || tidy(both.company); designation = designation || tidy(both.designation); if (company && designation) break; }
  }
  const plain = (l) => { const s = tidy(stripDates(l).replace(/^[-•·*]\s*/, '')); return s && s.length <= 70 && !/[.]{2,}/.test(s) && s.split(' ').length <= 9 ? s : ''; };
  if (!designation) { const l = around.map(plain).find((s) => s && DESIG_RE.test(s) && !COMPANY_RE.test(s)) || around.map(plain).find((s) => s && DESIG_RE.test(s) && s.split(' ').length <= 5); if (l) designation = l; }
  if (!company) { const l = around.map(plain).find((s) => s && COMPANY_RE.test(s) && s !== designation && !/^(?:responsibilit|role|key|roles)/i.test(s)); if (l) company = l; }
  if (!company) { // "Company Name" on its own line, capitalised, no verb-like bullet text
    const l = around.map(plain).find((s) => s && s !== designation && /^[A-Z][A-Za-z0-9&.'’ -]+$/.test(s) && s.split(' ').length <= 5 && !DESIG_RE.test(s) && !/^(?:responsibilit|roles?|key|projects?|worked|handled|managing|duties)/i.test(s));
    if (l) company = l;
  }
  const strong = !!(company && designation);
  return { company: company.slice(0, 80), designation: designation.slice(0, 80), confidence: strong ? 'medium' : company || designation ? 'low' : 'none', ongoing: true };
}

// ── education ──
const QUAL = [
  ['phd', 6, 'PhD', /\b(?:ph\.?\s?d\.?|doctorate|d\.?\s?phil)\b/i],
  ['masters', 5, '', /\b(m\.?\s?tech|m\.?\s?e\.?(?=\s*[(,.\-–:]|\s+in\b|\s+degree|\s*$)|mba|pgdm|pgdba|m\.?\s?sc\.?|m\.?\s?com\.?|mca|m\.?\s?a\.?(?=\s*[(,.\-–:]|\s+in\b|\s*$)|m\.?\s?phil|m\.?\s?arch|m\.?\s?pharm|llm|post[\s-]?graduat\w*|master'?s?(?:\s+of\s+\w+)?|ca\b|chartered accountant|icwa|cma\b|company secretary)\b/i],
  ['bachelors', 4, '', /\b(b\.?\s?tech|b\.?\s?e\.?(?=\s*[(,.\-–:]|\s+in\b|\s+degree|\s*$)|bba|bbm|b\.?\s?sc\.?|b\.?\s?com\.?|bca|b\.?\s?a\.?(?=\s*[(,.\-–:]|\s+in\b|\s*$)|b\.?\s?arch|b\.?\s?pharm|llb|bachelor'?s?(?:\s+of\s+\w+)?|b\.?\s?voc|graduat\w*)\b/i],
  ['diploma', 3, 'Diploma', /\b(?:diploma|polytechnic|d\.?\s?pharm)\b/i],
  ['iti', 2, 'ITI', /\b(?:iti|i\.t\.i\.?|vocational)\b/i],
  ['12th', 1.5, '12th / HSC', /\b(?:12th|xii|hsc|senior secondary|intermediate|class\s?12)\b/i],
  ['10th', 1, '10th / SSC', /\b(?:10th|x(?=\s*(?:th|std|standard|class))|ssc|matriculation|high school|class\s?10)\b/i],
];
const FORM_VALUE = { phd: 'phd', masters: 'masters', bachelors: 'bachelors', diploma: 'diploma', iti: 'other', '12th': '12th', '10th': '10th' };
export function findEducation(text) {
  const ls = lines(text);
  const eduStart = ls.findIndex((l) => /^(?:education(?:al)?(?:\s+qualifications?)?|academic(?:s|\s+(?:qualifications?|profile|details))?|qualifications?)\s*:?$/i.test(l.replace(/[^A-Za-z &/]/g, '').trim()) && l.length < 40);
  const scope = eduStart >= 0 ? ls.slice(eduStart + 1, eduStart + 25) : ls;
  const found = [];
  scope.forEach((l, i) => {
    if (eduStart < 0 && /(experience|responsib|developed|managed|handled|led |worked)/i.test(l) && l.length > 90) return;
    for (const [key, rank, label, re] of QUAL) {
      const m = l.match(re);
      if (!m) continue;
      if (key === 'bachelors' && /^graduat\w*$/i.test(m[1]) && /(post|under)/i.test(l)) continue;
      const year = (l.match(/\b(19[89]\d|20[0-3]\d)\b(?!\s*[-–]\s*(?:present|current))/g) || []).map(Number).sort((a, b) => b - a)[0] || (scope[i + 1] || '').match(/\b(19[89]\d|20[0-3]\d)\b/)?.[1] || null;
      const text_ = label || clean(m[1]).replace(/\s+/g, '').replace(/^(b|m)\.?(tech|e|sc|com|a|arch|pharm)\.?$/i, (x, a, b) => `${a.toUpperCase()}.${b[0].toUpperCase()}${b.slice(1).toLowerCase()}`).replace(/^mba$/i, 'MBA').replace(/^pgdm$/i, 'PGDM').replace(/^bca$/i, 'BCA').replace(/^mca$/i, 'MCA').replace(/^bba$/i, 'BBA');
      found.push({ key, rank, degree: text_, line: l.slice(0, 140), year: year ? Number(year) : null });
      break;
    }
  });
  if (!found.length) return { value: '', degree: '', list: [], confidence: 'none' };
  found.sort((a, b) => b.rank - a.rank || (b.year || 0) - (a.year || 0));
  const top = found[0];
  return { value: FORM_VALUE[top.key] || 'other', degree: top.degree, list: found.slice(0, 5).map(({ degree, line, year }) => ({ degree, line, year })), confidence: eduStart >= 0 ? 'high' : 'medium' };
}

// ── skills ──
export function findSkills(text) {
  const ls = lines(text);
  const start = ls.findIndex((l) => /^(?:key\s+|technical\s+|core\s+|professional\s+|it\s+)?(?:skills?|competenc(?:y|ies)|expertise|technologies|tools(?:\s*(?:&|and)\s*technologies)?)(?:\s+(?:set|summary|profile))?\s*:?$/i.test(l.replace(/[^A-Za-z &/]/g, '').trim()) && l.length < 40);
  const listed = [];
  if (start >= 0) {
    for (let i = start + 1; i < Math.min(ls.length, start + 22); i++) {
      const l = ls[i]; if (!l) continue;
      if (/^(?:notice|current|expected|ctc|salary|date of birth|dob|address|gender|marital|nationality|hobbies|languages?|passport|father|mother|declaration|i hereby|place|date)\b/i.test(l)) break;
      if (OTHER_HEAD.test(l.replace(/[^A-Za-z &/]/g, '').trim()) && l.length < 40 || SECTION_HEAD.test(l.replace(/[^A-Za-z &/]/g, '').trim())) break;
      const body = l.replace(/^[-•·*>▪■]\s*/, '').replace(/^[A-Za-z /&]{3,30}:\s*/, '');
      for (const t of body.split(/[,;|•·●▪]|\s{2,}|\s-\s/)) {
        const s = clean(t).replace(/^[-•]\s*/, '').replace(/\.$/, '');
        if (s.length >= 2 && s.length <= 32 && s.split(' ').length <= 4 && !/[.!?]$/.test(s) && !/^\d+(?:\.\d+)?\s*(?:days?|months?|years?|yrs?|lpa|lakhs?)?$/i.test(s) && !/^(and|or|etc|with|using|knowledge of|good|excellent|strong)\b/i.test(s)) listed.push(s);
      }
    }
  }
  const lex = detectSkills(text);
  const seen = new Set(); const out = [];
  const listedLow = listed.map((x) => x.toLowerCase());
  // a lexicon hit that is only part of a skill the CV already lists ("excel" inside "MS Excel") adds nothing
  const covered = (k) => listedLow.some((x) => x !== k && new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(x));
  for (const s of [...listed, ...lex.filter((x) => !covered(x.toLowerCase())).map((x) => (x.length <= 4 ? x.toUpperCase() : titleCase(x)))]) { const k = s.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(s); } if (out.length >= 25) break; }
  return { value: out, confidence: listed.length ? 'high' : out.length ? 'medium' : 'none' };
}

// ── notice period and pay ──
export function findNotice(text) {
  const t = String(text || '');
  if (/notice\s*period\s*[:\-–]?\s*(?:immediate(?:ly)?|nil|none|serving|0\s*days?)|(?:immediate(?:ly)?\s+joiner|available\s+immediately|can\s+join\s+immediately)/i.test(t)) return 0;
  const m = t.match(/notice\s*(?:period)?\s*(?:is|of)?\s*[:\-–]?\s*(\d+(?:\.\d+)?)\s*(day|week|month)s?/i) || t.match(/(\d+(?:\.\d+)?)\s*(day|week|month)s?\s*notice/i);
  if (!m) return null;
  const n = Number(m[1]); const u = m[2].toLowerCase();
  return Math.round(u === 'week' ? n * 7 : u === 'month' ? n * 30 : n);
}
function lpa(raw, unitHint) {
  const n = Number(String(raw).replace(/,/g, '')); if (!Number.isFinite(n) || n <= 0) return '';
  const u = String(unitHint || '').toLowerCase();
  if (/^(?:lpa|lac|lacs|lakh|lakhs|l)/.test(u)) return String(n);
  if (/^(?:cr|crore)/.test(u)) return String(n * 100);
  if (/^(?:k|thousand)/.test(u)) return String(Math.round((n * 1000 * 12) / 100000 * 100) / 100);
  if (n >= 100000) return String(Math.round(n / 1000) / 100);
  if (n >= 1000) return '';      // an ambiguous mid-size number (could be monthly): leave it for the candidate
  return String(n);
}
export function findCtc(text) {
  const t = String(text || '');
  const pick = (label) => {
    const re = new RegExp(`${label}\\s*(?:ctc|salary|compensation|package|remuneration)?\\s*(?:\\(.*?\\))?\\s*[:\\-–=]?\\s*(?:rs\\.?|inr|₹)?\\s*([\\d,]+(?:\\.\\d+)?)\\s*(lpa|lacs?|lakhs?|l\\b|cr(?:ores?)?|k\\b)?`, 'i');
    const m = t.match(re); if (!m) return '';
    return lpa(m[1], m[2]);
  };
  return { current: pick('(?:current|present|last\\s+drawn|existing)'), expected: pick('(?:expected|expecting|desired)') };
}

/** Everything the application form asks for, read from the CV text. */
export function readCvFields(text, { filename = '', now = new Date() } = {}) {
  const t = String(text || '');
  const email = findEmail(t);
  const phone = findPhone(t);
  const name = findName(t, { filename, email });
  const city = findCity(t);
  const links = findLinks(t);
  const job = findCurrentJob(t);
  const edu = findEducation(t);
  const skills = findSkills(t);
  const dated = experienceFromDates(t, now);
  const hist = workHistory(t, now);
  const stated = statedExperience(t);
  const fresher = /\bfresher\b/i.test(t.slice(0, 3000)) && dated == null && stated == null;
  let years = null, source = ''; let conf = 'none';
  if (dated != null && dated > 0) { years = dated; source = 'dates in the CV'; conf = hist.roles >= 1 ? 'medium' : 'low'; if (stated != null && Math.abs(stated - dated) <= 1.5) conf = 'high'; }
  else if (stated != null) { years = stated; source = 'stated in the CV'; conf = 'medium'; }
  else if (fresher) { years = 0; source = 'fresher'; conf = 'medium'; }
  const ctc = findCtc(t);
  const notice = findNotice(t);
  const words = (t.match(/\S+/g) || []).length;
  const fields = {
    full_name: name.value, email, phone, current_city: city.value,
    experience_years: years != null ? String(years) : '', current_company: job.ongoing ? job.company : '', current_designation: job.ongoing ? job.designation : '',
    highest_qualification: edu.value, key_skills: skills.value.join(', '), notice_period: notice != null ? String(notice) : '',
    current_ctc: ctc.current, expected_ctc: ctc.expected, linkedin_url: links.linkedin, portfolio_url: links.github || links.portfolio,
  };
  const confidence = {
    full_name: name.confidence, email: email ? 'high' : 'none', phone: phone ? 'high' : 'none', current_city: city.confidence, experience_years: conf,
    current_company: fields.current_company ? job.confidence : 'none', current_designation: fields.current_designation ? job.confidence : 'none', highest_qualification: edu.confidence,
    key_skills: skills.confidence, notice_period: notice != null ? 'high' : 'none', current_ctc: ctc.current ? 'high' : 'none', expected_ctc: ctc.expected ? 'high' : 'none',
    linkedin_url: links.linkedin ? 'high' : 'none', portfolio_url: fields.portfolio_url ? 'high' : 'none',
  };
  return {
    fields, confidence, experience_source: source,
    extra: { degree: edu.degree, education: edu.list, roles_found: hist.roles, last_company_ongoing: job.ongoing },
    readable: words >= 60, words,
  };
}
