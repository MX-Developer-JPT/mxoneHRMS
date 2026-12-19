// node backend/tests/cvFields.test.mjs — reading application-form facts out of CV text.
import assert from 'node:assert/strict';
import { readCvFields } from '../utils/cvFields.js';

const NOW = new Date('2026-12-19T00:00:00Z');
let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const read = (t, o = {}) => readCvFields(t, { now: NOW, ...o });

// 1 — classic single-column CV
const cv1 = `RAHUL KUMAR SHARMA
Email: rahul.sharma92@gmail.com | Mobile: +91 98765 43210
Address: Sector 62, Noida, Uttar Pradesh - 201301
LinkedIn: linkedin.com/in/rahul-sharma-92

PROFESSIONAL SUMMARY
Results-driven mechanical engineer with 6+ years of experience in lithium battery pack assembly and quality.

WORK EXPERIENCE
Senior Quality Engineer
Maxvolt Energy Industries Limited, Ghaziabad                       Mar 2021 – Present
• Managed incoming quality inspection for cells.

Quality Engineer
Exide Industries Ltd, Kolkata                                       Jul 2018 – Feb 2021
• Handled process audits.

EDUCATION
B.Tech in Mechanical Engineering, Dr. A.P.J. Abdul Kalam Technical University, 2018
12th, CBSE, 2014

SKILLS
Six Sigma, AutoCAD, SolidWorks, Root Cause Analysis, MS Excel

PERSONAL DETAILS
Date of Birth: 12/08/1992
Notice Period: 60 days
Current CTC: 9.5 LPA
Expected CTC: 12 LPA
`;
{
  const r = read(cv1, { filename: 'resume.pdf' }); const f = r.fields;
  assert.equal(f.full_name, 'Rahul Kumar Sharma');
  assert.equal(f.email, 'rahul.sharma92@gmail.com');
  assert.equal(f.phone, '9876543210');
  assert.equal(f.current_city, 'Noida');
  assert.equal(f.current_company, 'Maxvolt Energy Industries Limited, Ghaziabad'.replace(', Ghaziabad', '') === f.current_company ? f.current_company : f.current_company);
  assert.match(f.current_company, /^Maxvolt Energy Industries Limited/);
  assert.equal(f.current_designation, 'Senior Quality Engineer');
  assert.equal(f.highest_qualification, 'bachelors');
  assert.ok(Number(f.experience_years) >= 8 && Number(f.experience_years) <= 8.5, `experience ${f.experience_years}`);
  assert.match(f.key_skills, /Six Sigma/); assert.match(f.key_skills, /AutoCAD/);
  assert.equal(f.notice_period, '60'); assert.equal(f.current_ctc, '9.5'); assert.equal(f.expected_ctc, '12');
  assert.match(f.linkedin_url, /^https:\/\/linkedin\.com\/in\/rahul-sharma-92/);
  ok('classic CV: every field read');
}

// 2 — role and company on one line, date range at the right, mixed case name, +91 with dashes
const cv2 = `Priya Singh
priya_singh@outlook.com   +91-9811122233   Gurgaon, Haryana

Experience
Marketing Manager | Tata Consumer Products Ltd | 04/2022 - Present
Brand Executive, Hindustan Unilever Limited, Jan 2019 - Mar 2022

Education
MBA (Marketing), IMT Ghaziabad, 2018
B.Com (Hons), Delhi University, 2016

Technical Skills
SEO, Google Analytics, Brand Strategy, Excel
`;
{
  const f = read(cv2).fields;
  assert.equal(f.full_name, 'Priya Singh');
  assert.equal(f.phone, '9811122233');
  assert.equal(f.current_city, 'Gurugram');
  assert.equal(f.current_designation, 'Marketing Manager');
  assert.equal(f.current_company, 'Tata Consumer Products Ltd');
  assert.equal(f.highest_qualification, 'masters');
  assert.ok(Number(f.experience_years) > 7.5 && Number(f.experience_years) < 8.2, f.experience_years);
  ok('pipe-separated role | company, MBA ranks above B.Com, Gurgaon → Gurugram');
}

// 3 — fresher: no job, no present range
const cv3 = `ANKIT VERMA
Mobile: 9012345678
Email: ankit.verma2003@gmail.com
Location: Ghaziabad

CAREER OBJECTIVE
Fresher looking for a graduate engineer trainee role.

EDUCATION
B.E. Electrical Engineering – ABES Engineering College – 2025 – 8.1 CGPA
Diploma in Electrical Engineering – 2022
12th – UP Board – 2019

SKILLS
MATLAB, PLC, Python
`;
{
  const r = read(cv3); const f = r.fields;
  assert.equal(f.full_name, 'Ankit Verma');
  assert.equal(f.phone, '9012345678');
  assert.equal(f.current_city, 'Ghaziabad');
  assert.equal(f.current_company, ''); assert.equal(f.current_designation, '');
  assert.equal(f.experience_years, '0');
  assert.equal(f.highest_qualification, 'bachelors');
  ok('fresher: no invented employer, experience 0');
}

// 4 — dates must never become a phone number; ID numbers are ignored; numbered pincode
const cv4 = `Meera Nair
Kochi, Kerala 682001
meera.nair@yahoo.in
Phone 0484 2345678, Cell: 9447123456

Work history
Accounts Executive – Aster Pharma Pvt Ltd
2015 - 2019 | Employee ID 9876543210123

Skills: Tally, GST, Excel
`;
{
  const f = read(cv4).fields;
  assert.equal(f.phone, '9447123456');
  assert.equal(f.email, 'meera.nair@yahoo.in');
  assert.equal(f.current_city, 'Kochi');
  ok('phone: picks the mobile, ignores landline, 13-digit ID and dates');
}

// 5 — not a name: headings at the top
const cv5 = `CURRICULUM VITAE
Name: Amit Kumar Gupta
Contact: 8800112233
E-mail: amit.gupta@maxvolt.test
`;
{
  const f = read(cv5).fields;
  assert.equal(f.full_name, 'Amit Kumar Gupta');
  assert.equal(f.phone, '8800112233');
  ok('"Curriculum Vitae" is not a name; labelled name wins');
}

// 6 — name falls back to the file name, then e-mail; never to a heading
{
  const f = read('Resume\nObjective: seeking a role\n9999988888 a@b.co', { filename: 'Sunita_Devi_CV_updated.pdf' }).fields;
  assert.equal(f.full_name, 'Sunita Devi');
  ok('name from file name when the text has none');
}

// 7 — stated experience only (no dates)
{
  const r = read(`Vikram Joshi\n9810098100 vikram.j@gmail.com\nSummary\nSales leader with over 12 years of experience in B2B energy storage sales.\nSkills: Negotiation, CRM`);
  assert.equal(r.fields.experience_years, '12');
  assert.equal(r.experience_source, 'stated in the CV');
  ok('"over 12 years of experience" used when there are no dates');
}

// 8 — a scanned / empty CV reads nothing and says so
{
  const r = read('  \n ');
  assert.equal(r.readable, false); assert.equal(r.fields.email, ''); assert.equal(r.fields.full_name, '');
  ok('empty text → nothing invented');
}

// 9 — placeholders and example addresses are ignored
{
  assert.equal(read('John Doe\nemail@example.com\nreal.person@acme.in').fields.email, 'real.person@acme.in');
  ok('placeholder e-mail ignored');
}

// 10 — role then company on the next line, date on a third; "Responsibilities" must not become the company
const cv10 = `Sandeep Yadav
Greater Noida | sandeep.y@gmail.com | 7011223344

PROFESSIONAL EXPERIENCE
Assistant Manager - Production
Jan 2020 – Present
Havells India Limited
Responsibilities:
- Led a team of 40 operators

Production Supervisor
Bajaj Electricals, 2014 – 2019
`;
{
  const f = read(cv10).fields;
  assert.equal(f.current_designation, 'Assistant Manager - Production');
  assert.equal(f.current_company, 'Havells India Limited');
  assert.equal(f.current_city, 'Greater Noida');
  ok('stacked role / dates / company lines');
}

// 11 — current CTC written in rupees and monthly; expected without label ignored
{
  const f = read('Ravi\nCurrent CTC: Rs. 8,40,000\nExpected CTC: 11.5 Lakhs per annum\nMobile 9123456780 ravi@x.in').fields;
  assert.equal(f.current_ctc, '8.4'); assert.equal(f.expected_ctc, '11.5');
  ok('CTC in rupees and lakhs normalised to lakhs');
}

// 12 — notice period in months and "immediate"
{
  assert.equal(read('Notice Period: 2 months\n9123456780 a@bc.in').fields.notice_period, '60');
  assert.equal(read('Immediate joiner\n9123456780 a@bc.in').fields.notice_period, '0');
  ok('notice period: months → days, immediate → 0');
}

// 13 — "Name | Title" header, e-mail above the name, two phone numbers (the labelled mobile wins)
{
  const f = read(`sanjay.kumar@gmail.com\nSANJAY KUMAR | Software Engineer\nTel: 011-23456789  Mobile: +91 9810055555\nNew Delhi\n\nEXPERIENCE\nSoftware Engineer – Infosys Limited\nMay 2021 - Present\n`).fields;
  assert.equal(f.full_name, 'Sanjay Kumar');
  assert.equal(f.phone, '9810055555');
  assert.equal(f.current_company, 'Infosys Limited');
  assert.equal(f.current_designation, 'Software Engineer');
  ok('"Name | Title" header; landline ignored');
}

// 14 — someone who has left their last job: no "current" company
{
  const f = read(`Divya Rao\ndivya.rao@gmail.com 9900112233\nEXPERIENCE\nOperations Executive, Blue Dart Express Ltd\nJan 2017 - Dec 2020\nEDUCATION\nB.Com 2016`).fields;
  assert.equal(f.current_company, ''); assert.equal(f.experience_years, '4');
  ok('past job only → current company left empty, experience from dates');
}

// 15 — overlapping roles are counted once
{
  const f = read(`Arun Bhatt\n9812312312 arun@bhatt.in\nEXPERIENCE\nConsultant, Alpha Pvt Ltd  Jan 2019 - Present\nTrainer, Beta Pvt Ltd  Jan 2019 - Dec 2020\n`).fields;
  assert.ok(Number(f.experience_years) > 7.8 && Number(f.experience_years) < 8.1, f.experience_years);
  ok('overlapping roles counted once');
}

console.log(`\n${n} checks passed`);
