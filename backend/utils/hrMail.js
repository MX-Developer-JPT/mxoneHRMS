// Central HR email distribution. HR logins often use addresses with no inbox, so the Admin Panel maps each HR account to the
// real mailbox. Every outgoing mail then (1) goes to the real mailbox wherever an HR login address was addressed and
// (2) copies all active, mapped HR accounts. sendEmail() applies this — no module needs to know HR addresses.
//
// Mails that carry a secret are the exception: copying them would hand HR the key to someone else's account or decision.
//  • one-time codes / password reset (source "otp") and self-tests: no HR copy at all;
//  • mails with a private link (onboarding invite, offer acceptance, document upload, CV decision links…): HR receives a
//    SEPARATE copy with the private links removed.

export const CONFIG_KEY = 'HR_EMAIL_CONFIG';
// Staff mail goes to a work address on this domain (utils/hrMail.js, Admin Panel -> Work Emails).
export const WORK_DOMAIN = 'maxvoltenergy.com';
export const isWorkEmail = (e) => String(e || '').trim().toLowerCase().endsWith(`@${WORK_DOMAIN}`);
// Mails that must reach the account they were addressed to, whatever its role: sign-in codes and self-tests.
export const SECURITY_SOURCES = ['otp', 'test', 'self-test', 'account-suspended'];
// Mails addressed to one named person in their own capacity (an approver, a decision link): an admin or HR login may receive them.
export const DIRECT_SOURCES = ['jd-approval', 'offer-approval', 'offer-approval-result', 'cv-review'];
// 'left-without-gatepass' goes only to the recipients configured for it in the Admin Panel
// 'offer-approval-cc' goes to the employees picked for it; HR already gets its copy of the approval request itself
// HR gets its own list mail for absence lock-outs; celebrations have their own recipient list; career applications are not HR mail
export const NEVER_COPY = ['otp', 'test', 'left-without-gatepass', 'offer-approval-cc', 'account-suspended', 'absence-manager', 'celebration', 'application-received', 'hr-digest'];
// With the daily summary on, only these are still copied to HR as they happen; every other copy goes into the summary.
export const IMMEDIATE_COPY = ['offer-letter', 'employee-letter', 'probation-review', 'mis-report'];
// Mail types an administrator may switch the HR copy off for (all are copied unless switched off).
export const OPTIONAL_TYPES = [
  { key: 'payslip', label: 'Payslips' },
  { key: 'salary-revision', label: 'Salary revision letters' },
];
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
export const validEmail = (e) => {
  const s = String(e || '').trim();
  return s.length <= 254 && EMAIL_RE.test(s) && !s.includes('..') && !s.split('@')[0].startsWith('.') && !s.split('@')[0].endsWith('.') && !s.toLowerCase().includes('.disabled-');
};

const EMPTY = () => ({ rewrite: new Map(), cc: [], all: [], excluded: [], drop: new Set(), block: new Set(), missing: [] });

// users: active HR accounts [{id,email}]; config: stored settings object.
export function buildDirectory(users, config = {}) {
  const dir = EMPTY();
  dir.excluded = Array.isArray(config.excluded_types) ? config.excluded_types : [];
  const seen = new Set();
  for (const u of users || []) {
    const actual = String(config.mappings?.[u.id]?.email || '').trim().toLowerCase();
    if (!validEmail(actual)) continue;
    const login = String(u.email || '').trim().toLowerCase();
    if (login && login !== actual) dir.rewrite.set(login, actual);
    if (seen.has(actual)) continue;
    seen.add(actual); dir.all.push(actual);
    if (config.cc_enabled !== false) dir.cc.push(actual);
  }
  return dir;
}


// ── work emails by employee code ──
// config.work_emails = { CODE: { email } }          one work address per employee code
// config.hr_account_codes = { userId: CODE }         the employee code behind an HR / recruiter account that has no Employee record of its own
// config.hr_team = [userId, ...]                      the HR and recruiter accounts that receive HR mail (unset = not chosen yet)
// config.block_personal = true                        staff without a work address get nothing on their personal address
export const normCode = (c) => String(c || '').trim().toUpperCase();
export const roleOf = (u) => String(u.custom_role || u.role || '').toLowerCase();

/** The work address of one account: its employee code's address, else an address entered directly for the account, else a login that is already a work address. */
export function workEmailOf(u, codeByUser, config = {}) {
  const code = normCode(codeByUser?.[u.id] || config.hr_account_codes?.[u.id]);
  const byCode = code ? String(config.work_emails?.[code]?.email || '').trim().toLowerCase() : '';
  if (validEmail(byCode)) return { email: byCode, code, via: 'code' };
  const direct = String(config.mappings?.[u.id]?.email || '').trim().toLowerCase();
  if (validEmail(direct)) return { email: direct, code, via: 'account' };
  const login = String(u.email || '').trim().toLowerCase();
  if (validEmail(login) && isWorkEmail(login)) return { email: login, code, via: 'login' };
  return { email: '', code, via: '' };
}

/** users: every active account [{id,email,role,custom_role}]; codeByUser: { userId: employee code }. */
export function buildWorkDirectory(users, codeByUser = {}, config = {}) {
  const dir = EMPTY();
  dir.excluded = Array.isArray(config.excluded_types) ? config.excluded_types : [];
  const team = Array.isArray(config.hr_team) ? new Set(config.hr_team) : null;     // null: the team has not been chosen yet
  dir.team_set = !!team && team.size > 0;
  dir.digest = config.copy_mode !== 'each';            // routine HR copies are collected into one daily mail
  const seen = new Set();
  const work = new Map();
  for (const u of users || []) {
    const login = String(u.email || '').trim().toLowerCase();
    if (!login) continue;
    const w = workEmailOf(u, codeByUser, config);
    work.set(u.id, w.email);
    const role = roleOf(u);
    if (w.email && w.email !== login) dir.rewrite.set(login, w.email);
    if (role === 'admin') dir.drop.add(login);                                      // admins receive no HR mail
    else if ((role === 'hr' || role === 'recruiter') && dir.team_set && !team.has(u.id)) dir.drop.add(login);
    else if (!w.email && config.block_personal === true && !isWorkEmail(login)) { dir.block.add(login); dir.missing.push({ user_id: u.id, name: u.display_name || u.full_name || login, login_email: login, role }); }
  }
  // who receives the HR copy and HR-meant mail: the chosen team (their work addresses), else every mapped HR account as before
  const pool = dir.team_set ? (users || []).filter((u) => team.has(u.id)) : (users || []).filter((u) => roleOf(u) === 'hr');
  for (const u of pool) {
    const actual = work.get(u.id) || '';
    if (!validEmail(actual) || seen.has(actual)) continue;
    seen.add(actual); dir.all.push(actual);
    if (config.cc_enabled !== false) dir.cc.push(actual);
  }
  return dir;
}

export const HR_USERS_SQL = "SELECT id, email, full_name, display_name FROM users WHERE disabled_at IS NULL AND COALESCE(NULLIF(custom_role,''), role) = 'hr' ORDER BY full_name";

let cache = null, cacheAt = 0, override = null;
// What was held back lately (in memory): shown in the Admin Panel so a missing work email is noticed.
const skippedLog = [];
export function noteSkippedMail(address, reason, subject) {
  skippedLog.unshift({ at: new Date().toISOString(), address, reason, subject: String(subject || '').slice(0, 100) });
  if (skippedLog.length > 100) skippedLog.length = 100;
}
export const recentSkippedMail = () => skippedLog.slice(0, 50);
export const clearHrMailCache = () => { cache = null; };
export const setHrDirectoryForTests = (d) => { override = d; };

// Never throws: if the configuration cannot be read, mail goes out as it was addressed.
export async function loadHrDirectory() {
  if (override) return override;
  if (process.env.EMAIL_SETTINGS_FROM_ENV) return EMPTY();
  if (cache && Date.now() - cacheAt < 30000) return cache;
  try {
    const { all, one } = await import('../db.js');
    const row = await one('SELECT value FROM settings WHERE key=$1', [CONFIG_KEY]);
    const users = await all("SELECT id, email, full_name, display_name, role, custom_role FROM users WHERE disabled_at IS NULL");
    const codeByUser = {};
    for (const r of await all("SELECT user_id, data::jsonb->>'employee_code' AS code FROM entities WHERE type='Employee' AND user_id IS NOT NULL")) if (r.code) codeByUser[r.user_id] = r.code;
    cache = buildWorkDirectory(users, codeByUser, row?.value ? JSON.parse(row.value) : {});
    cacheAt = Date.now();
    return cache;
  } catch (e) {
    console.warn('[hr-mail] configuration not available:', e.message);
    return cache || EMPTY();
  }
}

// Where mail meant for HR (support requests, probation reviews …) should go: every configured mailbox — whether or not the
// general HR copy is switched on — else the given fallback.
export async function hrRecipients(fallback) {
  const { all } = await loadHrDirectory();
  return all.length ? all : [fallback].filter(Boolean);
}

// A link is private when it carries a token or a long random segment — anyone holding it can act as the recipient.
const PRIVATE_URL = /(?:\/api\/offer-approval\/|reset-password|onboarding-invite|offer-accept|joining-form|candidate-documents|application-status|\/api\/hiring\/decide\/|[?&](?:token|t|key|code|sig|signature|x-amz-signature)=|\/[A-Fa-f0-9]{32,}(?:[/?#]|$)|\/[A-Za-z0-9_-]{40,}(?:[/?#]|$))/i;
const URL_RE = /https?:\/\/[^\s"'<>)]+/g;
const REMOVED = '[private link removed]';
export const hasPrivateLink = (...parts) => parts.some((p) => (String(p || '').match(URL_RE) || []).some((u) => PRIVATE_URL.test(u)));
const scrubUrls = (s) => String(s).replace(URL_RE, (u) => (PRIVATE_URL.test(u) ? REMOVED : u));
export function redactPrivateLinks(html) {
  if (!html) return html;
  const noAnchors = String(html).replace(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (all, _q, href, inner) => (PRIVATE_URL.test(href) ? `<span style="color:#64748b">${scrubUrls(inner.replace(/<[^>]+>/g, '')).trim() || 'Link'} ${REMOVED}</span>` : all));
  return scrubUrls(noAnchors);
}

const addrOf = (a) => { const m = String(a).match(/<([^>]+)>\s*$/); return (m ? m[1] : String(a)).trim().toLowerCase(); };

// message: { to:[], cc:[], replyTo, subject, html, text, meta } with cleaned address lists. Returns { primary, copy|null }.
export function planDistribution(message, dir) {
  const source0 = String(message.meta?.source || '');
  const secure = SECURITY_SOURCES.includes(source0);
  const direct = DIRECT_SOURCES.includes(source0) || message.meta?.direct === true;
  const skipped = [];
  const allowed = (a) => {
    const e = addrOf(a);
    if (!secure && !direct && dir.drop?.has(e)) { skipped.push({ address: e, reason: 'not on the HR team / admin account' }); return false; }
    if (!secure && !dir.rewrite.has(e) && dir.block?.has(e)) { skipped.push({ address: e, reason: 'no work email set' }); return false; }
    return true;
  };
  const real = (a) => { const e = addrOf(a); const r = dir.rewrite.get(e); return r ? String(a).includes('<') ? String(a).replace(/<[^>]+>\s*$/, `<${r}>`) : r : a; };
  const seen = new Set();
  const uniq = (list) => list.filter(allowed).map(real).filter((a) => { const e = addrOf(a); if (seen.has(e)) return false; seen.add(e); return true; });
  const primary = { ...message, to: uniq(message.to), cc: uniq(message.cc || []), replyTo: message.replyTo ? real(message.replyTo) : message.replyTo };
  primary.skipped = skipped;
  const source = String(message.meta?.source || '');
  // routine notices addressed to HR people themselves (meta.hr_digest) wait for the daily summary too
  let held = [];
  if (dir.digest && message.meta?.hr_digest) {
    const team = new Set(dir.all);
    held = [...primary.to, ...primary.cc].map(addrOf).filter((e) => team.has(e));
    primary.to = primary.to.filter((a) => !team.has(addrOf(a)));
    primary.cc = primary.cc.filter((a) => !team.has(addrOf(a)));
  }
  const note_ = (hr) => ({ subject: String(message.subject || ''), to: primary.to.map(addrOf), source, hr });
  const queued = held.length ? note_(held) : null;
  if (!primary.to.length) return { primary, copy: null, digest: queued };
  if (!dir.cc.length || NEVER_COPY.includes(source) || dir.excluded.includes(source)) return { primary, copy: null, digest: queued };
  const extra = dir.cc.filter((e) => !seen.has(e));
  if (!extra.length) return { primary, copy: null, digest: queued };
  if (dir.digest && !IMMEDIATE_COPY.includes(source)) return { primary, copy: null, digest: note_([...new Set([...held, ...extra])]) };
  if (!hasPrivateLink(message.html, message.text)) return { primary: { ...primary, cc: [...primary.cc, ...extra] }, copy: null };
  const sentTo = primary.to.map(addrOf).join(', ');
  const note = `HR copy of an email sent to ${sentTo}. Private links have been removed.`;
  const banner = `<div style="font-family:Arial,sans-serif;font-size:12px;color:#92400e;background:#fef3c7;padding:8px 12px;margin-bottom:8px">${note.replace(/</g, '&lt;')}</div>`;
  const body = redactPrivateLinks(message.html);
  const copy = {
    ...message, to: extra, cc: [], replyTo: primary.replyTo, scheduledAt: message.scheduledAt,
    subject: `[HR copy] ${message.subject}`,
    html: body ? (/<body[^>]*>/i.test(body) ? body.replace(/<body[^>]*>/i, (m) => m + banner) : banner + body) : undefined,
    text: message.text ? `${note}\n\n${scrubUrls(message.text)}` : undefined,
    meta: { ...(message.meta || {}), confirm: false },
  };
  return { primary, copy };
}
