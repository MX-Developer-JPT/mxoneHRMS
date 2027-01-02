import 'dotenv/config';
import express from 'express';
// Monkey-patches express.Router (side-effect import, must load before any
// router below is created) so a rejected promise inside an `async (req,
// res) => {...}` route handler is automatically forwarded to Express's
// error-handling middleware instead of becoming an unhandled promise
// rejection. Express 4 (this app's version) does NOT do this on its own —
// every route across this whole app is a bare `async` handler with no
// try/catch, so a single transient failure (e.g. a DB connection timeout —
// exactly what took the whole server down, see the unhandledRejection
// handler below) inside ANY one of them was one Node fatal-crash away from
// killing every other in-flight/future request until Railway restarted it.
import 'express-async-errors';
import cors from 'cors';
import path from 'path';
import jwt from 'jsonwebtoken';
import { JWT_SECRET as LD_JWT_SECRET } from './routes/auth.js';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync } from 'fs';
import { spawn, execSync } from 'child_process';
import { blockDisabledTokens, startDisabledRefresh, runAccountDisable } from './utils/accountAccess.js';
import cron from 'node-cron';
import helmet from 'helmet';
import compression from 'compression';
import { wafGuard, globalLimiter, authLimiter } from './middleware/waf.js';
import authRouter           from './routes/auth.js';
import entitiesRouter       from './routes/entities.js';
import functionsRouter, { payslipDownloadFile, payslipDownloadData } from './routes/functions.js';
import uploadRouter         from './routes/upload.js';
import { inviteRouter as onboardingInviteRouter } from './routes/onboarding.js';
import careersCvRouter from './routes/careersCv.js';
import { publicRouter as hiringPublicRouter } from './routes/hiringApi.js';
import { publicRouter as offerApprovalRouter } from './routes/offerApproval.js';
import { publicRouter as joiningFormsRouter } from './routes/joiningForms.js';
import { publicRouter as maxtickRouter } from './routes/maxtick.js';
import { inboundRouter as intakeInboundRouter } from './routes/candidateIntake.js';
import aiRouter             from './routes/ai.js';
import adminRouter          from './routes/admin.js';
import attendanceLogRouter  from './routes/attendancelog.js';
import notificationsRouter  from './routes/notifications.js';
import pushRouter           from './routes/push.js';
import payslipUploadRouter  from './routes/payslipUpload.js';
import salaryRevisionRouter from './routes/salaryRevision.js';
import { kioskRouter, kioskAdminRouter } from './routes/kiosk.js';
import { runNightlyAttendanceAutomation, closeStaleGeofenceSessions, closeStaleOpenSessions, sendShiftStartReminders, sendShiftEndReminders, sendPreShiftReminders, checkRepeatedLateArrivals } from './cron/attendanceAutomation.js';
import { sendDueCandidateReminders, checkStalePipeline } from './cron/recruitmentAutomation.js';
import { closeUnreturnedGatePasses, closeStaleGatePassRequests } from './cron/gatePassAutomation.js';
import { nudgeSilentFieldSessions, syncODFieldSessions } from './cron/fieldTrackingWatch.js';
import { sendConfirmationDueReminders, sendPendingDecisionNudges } from './cron/confirmationAutomation.js';
import { sendExitClearanceReminders } from './cron/exitClearanceReminders.js';
import { sendAbsentLeaveReminders, sendRegularisationReminders, sendCelebrationNotifications, sendUpcomingHolidayReminders } from './cron/dailyReminders.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Last-resort safety net for anything that ISN'T an Express route (a
// fire-and-forget call missing its own .catch, a cron job's internals
// throwing outside the .catch() already wrapped around each cron.schedule
// callback below, a background push/notify call, etc.) — express-async-
// errors above only covers request handlers. This is exactly the gap that
// crashed the server: a `Connection terminated due to connection timeout`
// from a transient Supabase hiccup surfaced as an unhandled rejection and
// took the ENTIRE process down (killing every in-flight request, not just
// the one that hit the DB timeout) until Railway restarted the container —
// visible in production as a full outage rather than one failed request.
// Log and keep running instead: a single request/job failing is recoverable
// (the client sees an error, a cron job just tries again next tick); the
// whole server going down over it is strictly worse. uncaughtException is
// handled the same way — Node's usual advice to exit afterward assumes the
// process may be in a corrupted state, but for this app (no in-memory state
// that write-through-to-Postgres operations depend on staying consistent
// across requests) staying up and logging is the safer default for an
// unattended production server than repeatedly crash-looping.
process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled promise rejection (server stays up):', reason?.stack || reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[process] Uncaught exception (server stays up):', err?.stack || err?.message || err);
});

// ── Auto-start Ollama + pull model ───────────────────────────
async function ensureOllama() {
  if (process.env.GROQ_API_KEY) return;

  const OLLAMA_URL = 'http://localhost:11434';
  const MODEL      = process.env.OLLAMA_MODEL || 'tinyllama';
  const isProd     = process.env.NODE_ENV === 'production';

  if (!isProd) {
    try {
      execSync('ollama --version', { stdio: 'ignore' });
      try {
        execSync(`curl -s ${OLLAMA_URL}/api/tags`, { timeout: 2000, stdio: 'pipe' });
        console.log('✓ Ollama already running');
      } catch {
        const proc = spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' });
        proc.unref();
        console.log('✓ Ollama started');
      }
    } catch { /* Ollama not installed */ }
    return;
  }

  console.log(`⚙ Checking Ollama model "${MODEL}"…`);
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const res  = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
      const data = await res.json();
      const has  = (data.models || []).some(m => m.name.startsWith(MODEL.split(':')[0]));
      if (has) { console.log(`✓ Ollama model "${MODEL}" ready`); return; }

      console.log(`⬇ Pulling Ollama model "${MODEL}"…`);
      const pullRes = await fetch(`${OLLAMA_URL}/api/pull`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name: MODEL, stream: false }),
        signal:  AbortSignal.timeout(600_000),
      });
      if (pullRes.ok) console.log(`✓ Ollama model "${MODEL}" downloaded`);
      else console.warn(`⚠ Ollama pull returned ${pullRes.status}`);
      return;
    } catch {
      await wait(3000);
    }
  }
  console.warn('⚠ Ollama did not become ready — AI features unavailable until next restart');
}
ensureOllama().catch(() => {});

const app  = express();
const PORT = process.env.PORT || 3001;

// Ensure uploads directory exists
const UPLOADS_PATH = process.env.NODE_ENV === 'production' ? '/app/uploads' : path.join(__dirname, 'uploads');
if (!existsSync(UPLOADS_PATH)) mkdirSync(UPLOADS_PATH, { recursive: true });

// Bootstrap admin user and settings from Railway environment variables on every startup.
async function bootstrapFromEnv() {
  try {
    const { one, run } = await import('./db.js');
    const bcrypt = (await import('bcryptjs')).default;
    const { v4: uuid } = await import('uuid');

    // Normalized to lowercase — every other place in the app that creates a
    // user (registration, admin "create user", employee import) already does
    // this before insert; this bootstrap path didn't, so an ADMIN_EMAIL with
    // any uppercase letters got stored as-is. Every lookup elsewhere
    // (password reset, login) matches on a lowercased email with a
    // case-sensitive `=`, so that admin account could log in fine (login
    // also lowercases before comparing) but silently never matched on
    // password reset's "does this email exist" check — no error anywhere,
    // it just found no user and did nothing.
    const adminEmail    = process.env.ADMIN_EMAIL?.toLowerCase().trim();
    const adminPassword = process.env.ADMIN_PASSWORD;
    const adminName     = process.env.ADMIN_NAME || 'Admin';
    if (adminEmail && adminPassword) {
      // Case-insensitive lookup so an account created before this
      // normalization fix (stored with whatever casing ADMIN_EMAIL
      // happened to have) is found and corrected in place, rather than
      // this insert-if-not-found logic creating a second, duplicate admin
      // row alongside it the next time the server restarts.
      const existing = await one('SELECT id, email FROM users WHERE LOWER(email)=$1', [adminEmail]);
      if (!existing) {
        const hash = bcrypt.hashSync(adminPassword, 10);
        await run(
          `INSERT INTO users(id,email,password,full_name,role,display_name,custom_role) VALUES($1,$2,$3,$4,'admin',$5,'admin')`,
          [uuid(), adminEmail, hash, adminName, adminName]
        );
        console.log(`✓ Admin user restored from env: ${adminEmail}`);
      } else if (existing.email !== adminEmail) {
        await run('UPDATE users SET email=$1, updated_at=NOW()::TEXT WHERE id=$2', [adminEmail, existing.id]);
        console.log(`✓ Normalized admin email casing: ${existing.email} → ${adminEmail}`);
      }
    }

    const envSettings = {
      brevo_api_key:   process.env.BREVO_API_KEY,
      webhook_api_key: process.env.WEBHOOK_API_KEY,
      smtp_host:       process.env.SMTP_HOST,
      smtp_port:       process.env.SMTP_PORT,
      smtp_user:       process.env.SMTP_USER,
      smtp_pass:       process.env.SMTP_PASS,
      smtp_from:       process.env.SMTP_FROM,
      company_name:    process.env.COMPANY_NAME,
      company_logo:    process.env.COMPANY_LOGO,
    };
    for (const [key, value] of Object.entries(envSettings)) {
      if (value) await run(
        `INSERT INTO settings(key,value,updated_at) VALUES($1,$2,NOW()::TEXT)
         ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()::TEXT`,
        [key, value]
      );
    }

    console.log('✓ Supabase PostgreSQL connected');
  } catch (e) {
    console.warn('Env bootstrap skipped:', e.message);
  }
}

// Auto-seed on first run if no admin user exists
async function autoSeed() {
  try {
    const { one } = await import('./db.js');
    const adminExists = await one("SELECT 1 FROM users WHERE role='admin' LIMIT 1");
    if (!adminExists) {
      console.log('⚡ First run detected — seeding default data…');
      const { default: seed } = await import('./seed.js');
      if (typeof seed === 'function') await seed();
      console.log('✓ Seed complete');
    }
  } catch (e) {
    console.warn('Auto-seed skipped:', e.message);
  }
}

bootstrapFromEnv().then(() => autoSeed()).catch(() => {});

// Railway terminates TLS and proxies every request through its own edge —
// without this, req.ip / X-Forwarded-For is ignored and express-rate-limit
// below would see every client as the same IP (Railway's proxy), either
// rate-limiting all users together or not identifying abusers at all.
app.set('trust proxy', 1);

// CORS first, so a blocked/rate-limited response still carries CORS headers
// — otherwise a cross-origin caller (local dev, the mobile app) would see an
// opaque CORS failure instead of the actual 403/429 error.
app.use(cors({ origin: true, credentials: true }));

// Security headers. CSP/COEP are left off for now — this SPA's exact
// script/style/image origins haven't been audited yet, and a strict CSP
// applied blind would break the app rather than protect it; the other
// headers (X-Content-Type-Options, X-Frame-Options, HSTS, etc.) are safe
// defaults with no such risk.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
// Gzip every text response (JS/CSS bundle chunks, HTML, JSON API responses)
// — nothing upstream of this app (no CDN/reverse-proxy) was compressing
// responses at all, so every page load and every API call (several of
// which return hundreds of Attendance/Employee records as raw JSON) was
// going out over the wire completely uncompressed. Express does not do
// this by default; this one middleware typically cuts transfer size by
// 60-80% for text content, which is most of what this app serves.
app.use(compression());
app.use(wafGuard);
app.use(globalLimiter);

// MAXTICK signs its webhook over the raw body, so that route keeps the bytes it received
app.use(express.json({ limit: '50mb', verify: (req, _res, buf) => { if (req.originalUrl?.startsWith('/api/maxtick/')) req.rawBody = buf; } }));
const UPLOADS_DIR = process.env.NODE_ENV === 'production'
  ? '/app/uploads'
  : path.join(__dirname, 'uploads');
app.use('/uploads', express.static(UPLOADS_DIR));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', db: 'supabase', env: process.env.NODE_ENV || 'development', server_time: Date.now() });
});

// Trusted clock for the apps (server time is NTP-synced UTC). Clients correct every
// "now" with it instead of trusting the phone's own date/time.
app.get('/api/time', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ server_time: Date.now(), iso: new Date().toISOString(), ist: new Date(Date.now() + 5.5 * 3600000).toISOString().replace('Z', '+05:30') });
});

// Mock base44 public-settings so AuthContext doesn't crash on old code
app.get('/api/apps/public/prod/public-settings/by-id/:id', (_req, res) => {
  res.json({ id: _req.params.id, public_settings: { auth_required: true, google_auth_enabled: false }, app_name: 'Maxvolt One' });
});

// Tokens of disabled accounts (people who have left) stop working everywhere, immediately.
app.use('/api', blockDisabledTokens);
app.use('/api/auth',            authLimiter, authRouter);
app.use('/api/onboarding-invite', authLimiter, onboardingInviteRouter);
app.use('/api/careers', careersCvRouter);   // public: the careers page reads an uploaded CV to fill the application form
app.use('/api/intake', intakeInboundRouter);   // public, key-protected: CVs received by email are posted here by the mail service
app.use('/api/hiring', authLimiter, hiringPublicRouter);   // public: a Hiring Manager / HOD decides on a CV from the emailed link   // public: open the emailed invite link, set a password
app.use('/api/maxtick', maxtickRouter);   // public: MAXTICK (WhatsApp CRM) delivers a manager's gate pass answer here, signed
app.use('/api/joining-forms', authLimiter, joiningFormsRouter);   // public: a candidate / reporting manager fills a joining form from the emailed link
app.use('/api/offer-approval', authLimiter, offerApprovalRouter);   // public: an approver decides on an offer letter from the emailed link
app.use('/api/entities',        entitiesRouter);
// Token-authenticated (no login session) — opened from the device's real
// browser via a short-lived signed link; see getPayslipDownloadLink.
app.get('/api/payslip-download/:token/file', payslipDownloadFile);
app.get('/api/payslip-download/:token/data', payslipDownloadData);
// L&D learning material (induction deck / guide) — served only to signed-in users.
app.get('/api/ld-content/:key', (req, res) => {
  const t = (req.headers.authorization || '').replace('Bearer ', '') || String(req.query.token || '');
  try { jwt.verify(t, LD_JWT_SECRET); } catch { return res.status(401).json({ error: 'Unauthorized' }); }
  const files = { 'induction-deck': ['New_Employee_Induction.pdf', 'application/pdf'], 'induction-guide': ['Induction_Training_Guide.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'] };
  const f = files[req.params.key];
  if (!f) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Type', f[1]);
  res.setHeader('Content-Disposition', `inline; filename="${f[0]}"`);
  res.sendFile(path.join(__dirname, 'assets', 'ld', f[0]));
});
app.use('/api/functions',       functionsRouter);
app.use('/api/upload',          uploadRouter);
app.use('/api/ai',              aiRouter);
app.use('/api/admin',           adminRouter);
app.use('/api/attendance-log',  attendanceLogRouter);
app.use('/api/notifications',   notificationsRouter);
app.use('/api/push',            pushRouter);
app.use('/api/payslip-upload',  payslipUploadRouter);
app.use('/api/salary-revision', salaryRevisionRouter);
app.use('/api/kiosk',          kioskRouter);        // visitor kiosk device (own credentials + token, location-pinned)
app.use('/api/kiosk-admin',    kioskAdminRouter);   // Admin Panel -> Kiosks

// Production: serve built React frontend
if (process.env.NODE_ENV === 'production') {
  const frontendDist = path.join(__dirname, 'public');
  // Brand assets (favicon/logo/manifest icons) aren't content-hashed like the
  // JS/CSS bundle, so a 1y cache means anyone who already loaded the app keeps
  // serving old bytes from disk cache indefinitely after a logo/icon swap —
  // bit us once already. Short-cache + revalidate these specifically instead.
  const SHORT_CACHE_FILES = new Set([
    'favicon.ico', 'favicon.svg', 'favicon-96x96.png', 'apple-touch-icon.png',
    'maxvolt-logo.jpg', 'maxvolt-logo-letterhead.png', 'letterhead.jpg', 'company-stamp.png', 'manifest.json',
  ]);
  app.use(express.static(frontendDist, {
    maxAge: '1y',
    etag: true,
    setHeaders: (res, filePath) => {
      const base = path.basename(filePath);
      // Never cache HTML or the service worker — always revalidate
      if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else if (SHORT_CACHE_FILES.has(base) || filePath.includes(`${path.sep}icons${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
      }
    },
  }));
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
} else {
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
}

// Global error-handling middleware — the landing point for every error
// express-async-errors now forwards here (see the import at the top).
// Express recognizes this as an error handler purely by its 4-arg
// signature (req/res/next alone would make it a normal middleware that
// never runs). Must be registered LAST, after every route/static handler.
// Logs and responds with a plain 500 instead of leaving the request
// hanging or, as happened before this, letting the error escape as an
// unhandled rejection and take the whole process down.
app.use((err, req, res, _next) => {
  // The client closed the connection (navigated away, backgrounded the app,
  // a flaky mobile network) before the request body finished uploading —
  // raw-body/body-parser surfaces this as a 400 'request aborted' with
  // type 'request.aborted' / code ECONNABORTED. It's routine, not a bug on
  // this end, and there's no client left to send a response to (res.json
  // below would just silently no-op on the dead socket) — a single quiet
  // line beats a full stack trace flooding the logs on every occurrence,
  // which was previously drowning out genuine errors. console.log (not
  // .warn/.error) deliberately — Railway classifies a log line's severity
  // by which stream it's written to (stdout vs stderr), not by which
  // console method was called or what the text says, and .warn still
  // writes to stderr same as .error — so this stayed tagged [err] in the
  // dashboard despite not being one until switched to stdout here.
  if (err?.type === 'request.aborted' || err?.code === 'ECONNABORTED') {
    console.log(`[express] Client aborted ${req.method} ${req.originalUrl} mid-request`);
    return;
  }
  console.error(`[express] Unhandled error on ${req.method} ${req.originalUrl}:`, err?.stack || err?.message || err);
  if (res.headersSent) return; // response already started streaming — nothing more we can send
  res.status(err?.status || err?.statusCode || 500).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : (err?.message || 'Internal server error'),
  });
});

const server = app.listen(PORT, () => {
  console.log(`\n✓ Maxvolt One Backend  http://localhost:${PORT}  [${process.env.NODE_ENV || 'development'}]`);
});
// No hard timeout — long-running ops like bulk biometric processing must complete fully
// Retries a few times in case the database is still warming up right after boot.
(async () => {
  const { syncHolidayList2026, syncHolidayList2027 } = await import('./utils/holidaySeed.js');
  for (let i = 0; i < 6; i++) {
    try { await syncHolidayList2026(); await syncHolidayList2027(); return; }
    catch (err) { console.error(`[holiday-sync] attempt ${i + 1} failed:`, err.message); await new Promise(r => setTimeout(r, 30000)); }
  }
})();
server.setTimeout(0);
server.keepAliveTimeout = 65000;

// ── Nightly attendance automation — 2:00 AM IST ──────────────
// Marks employees with no attendance record absent, and force-closes
// any check-in that was never checked out by the 2 AM cutoff.
cron.schedule('0 2 * * *', () => {
  runNightlyAttendanceAutomation().catch(err => console.error('[attendance-cron] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── MIS e-mails to the Management department ────────────────
// Daily 12:00 AM (previous day); weekly Monday 12:10 AM (previous Mon–Sun);
// monthly on the 1st at 12:10 AM (previous month). Each carries the full MIS plus the
// department-wise MIS as Excel attachments. Runs are de-duplicated (MisMailLog), so a
// restart around midnight cannot send twice.
const misJob = (period) => async () => {
  try { const { sendMisReport } = await import('./cron/misReports.js'); await sendMisReport(period); }
  catch (err) { console.error(`[mis-mail] ${period} failed:`, err.message); }
};
cron.schedule('0 0 * * *', misJob('daily'), { timezone: 'Asia/Kolkata' });
cron.schedule('10 0 * * 1', misJob('weekly'), { timezone: 'Asia/Kolkata' });
cron.schedule('10 0 1 * *', misJob('monthly'), { timezone: 'Asia/Kolkata' });

// ── One-time repair: days already corrected by a regularisation must not carry the early-departure flag or the
// "auto-closed" note produced by the original wrong punches. Idempotent; runs shortly after boot. ──
setTimeout(async () => {
  try {
    const { run } = await import('./db.js');
    const r = await run(`UPDATE entities SET data = ((data::jsonb || '{"early_departure":false,"early_departure_minutes":0}'::jsonb) - 'auto_closed' - 'auto_closed_reason' - 'auto_closed_at')::text, updated_at = NOW()::TEXT
      WHERE type='Attendance' AND data::jsonb->>'regularised'='true'
        AND (data::jsonb->>'early_departure'='true' OR COALESCE(NULLIF(data::jsonb->>'early_departure_minutes',''),'0')::numeric > 0 OR data::jsonb ? 'auto_closed_reason')`);
    if (r.rowCount) console.log(`[attendance-repair] cleared stale early-departure / auto-close flags on ${r.rowCount} regularised day(s)`);
  } catch (err) { console.error('[attendance-repair] failed:', err.message); }
}, 150 * 1000);

// Hiring mailbox: CVs that arrive by email become candidates (only when INTAKE_MAILBOX and a Google key are configured)
cron.schedule('*/5 * * * *', async () => {
  if (!process.env.INTAKE_MAILBOX) return;
  try { const { pollIntakeMailbox } = await import('./utils/gmailInbox.js'); const r = await pollIntakeMailbox(); if (r.processed || (r.errors || []).length) console.log('[intake-mail]', JSON.stringify({ processed: r.processed, created: r.created, merged: r.merged, review: r.needs_review, errors: r.errors })); }
  catch (e) { console.error('[intake-mail] failed:', e.message); }
});

// ── Manpower requisitions: target-date and pending-approval reminders — 9:40 AM IST ──
cron.schedule('40 9 * * *', async () => {
  try { const { sendMrfReminders } = await import('./cron/mrfReminders.js'); await sendMrfReminders(); }
  catch (err) { console.error('[mrf-reminders] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── Joining forms: remind HR when a candidate's joining date is near and a form is still to be sent / filled — 9:50 AM IST ──
cron.schedule('50 9 * * *', async () => {
  try { const { sendJoiningFormReminders } = await import('./cron/joiningFormReminders.js'); await sendJoiningFormReminders(); }
  catch (err) { console.error('[joining-reminders] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── 3 working days absent without leave: lock the account on the 4th day — 10:30 AM IST, after late punches have synced ──
cron.schedule('30 10 * * *', async () => {
  try { const { runAbsenceSuspension } = await import('./cron/absenceSuspension.js'); const r = await runAbsenceSuspension(); if (r.locked || r.held) console.log('[absence-lock]', JSON.stringify(r)); }
  catch (err) { console.error('[absence-lock] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });
// records the start day of the rule on the first boot after it is deployed
setTimeout(() => { import('./cron/absenceSuspension.js').then((m) => m.loadConfig()).catch((e) => console.error('[absence-lock] setup failed:', e.message)); }, 60 * 1000);

// ── Left employees: disable their login once the exit date arrives — 12:10 AM IST, plus once shortly after boot. ──
startDisabledRefresh();
cron.schedule('10 0 * * *', () => { runAccountDisable().catch(err => console.error('[account-access] failed:', err.message)); }, { timezone: 'Asia/Kolkata' });
setTimeout(() => { runAccountDisable().catch(err => console.error('[account-access] boot sweep failed:', err.message)); }, 120 * 1000);

// ── MIS history: nightly headcount / vacancy / offer snapshot (also detects department moves and candidate stage
// changes made through any write path). 12:30 AM IST, plus a catch-up shortly after boot if today's is missing. ──
cron.schedule('30 0 * * *', async () => {
  try { const { runSnapshot } = await import('./utils/mis/history.js'); const r = await runSnapshot({}); console.log(`[mis-history] snapshot ${r.date}: ${r.snapshot.total} employees, ${r.transfers.length} transfer(s), ${r.candidateMoves} candidate move(s)`); }
  catch (err) { console.error('[mis-history] snapshot failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });
setTimeout(async () => {
  try { const { ensureTodaySnapshot } = await import('./utils/mis/history.js'); const r = await ensureTodaySnapshot(); if (r) console.log(`[mis-history] catch-up snapshot ${r.date}: ${r.snapshot.total} employees`); }
  catch (err) { console.error('[mis-history] catch-up snapshot failed:', err.message); }
}, 90 * 1000);

// ── L&D daily automation — 7:30 AM IST ──────────────────────
// Auto-starts inductions for new joiners, unlocks time-gated reviews, marks overdue steps and
// escalates (Employee → Manager → HOD → HR → L&D), reminds on assignments and expiring certificates.
cron.schedule('30 7 * * *', async () => {
  try { const { ldDailyTick } = await import('./cron/ldAutomation.js'); await ldDailyTick(); }
  catch (err) { console.error('[ld-tick] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── Performance appraisal reminders — 9:30 AM IST: self / manager / meeting / HR deadlines (once per person per deadline per day-offset)
cron.schedule('30 9 * * *', async () => {
  try { const { sendAppraisalReminders } = await import('./routes/appraisal.js'); await sendAppraisalReminders(); }
  catch (err) { console.error('[appraisal-reminders] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── Working-day leave grants — 3:00 AM IST (after the 2 AM attendance close) ──
// Up to 31 Dec 2026: CL, SL, EL +1 / 20 working days. From 2027 by days present: EL +1 / 20 (max 15), CL and SL +1 / 40 (max 7).
cron.schedule('0 3 * * *', async () => {
  try { const { runLeaveGrants } = await import('./cron/leaveGrantAutomation.js'); await runLeaveGrants(); }
  catch (err) { console.error('[leave-grant] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── Leave year end — 00:05 IST on 1 January: everything but casual leave is carried forward. Also run by the nightly
// grant job and after startup, so a server that was down at midnight catches up (it moves each balance only once).
cron.schedule('5 0 1 1 *', async () => {
  try { const { rollLeaveYear } = await import('./utils/leaveYear.js'); await rollLeaveYear(); }
  catch (err) { console.error('[leave-year] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });
setTimeout(async () => {
  try { const { rollLeaveYear } = await import('./utils/leaveYear.js'); await rollLeaveYear(); }
  catch (err) { console.error('[leave-year] startup run failed:', err.message); }
}, 30_000);

// ── Roaster holiday credit — 3:20 AM IST daily (idempotent) ──
// 1 Roaster per calendar month for every active employee working at Duhai; also catches mid-month transfers.
cron.schedule('20 3 * * *', async () => {
  try { const { runRoasterCredits } = await import('./cron/roasterAutomation.js'); await runRoasterCredits(); }
  catch (err) { console.error('[roaster] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });
// Also once shortly after startup, so a deploy part-way through a month credits that month straight away.
setTimeout(async () => {
  try { const { runRoasterCredits } = await import('./cron/roasterAutomation.js'); await runRoasterCredits(); }
  catch (err) { console.error('[roaster] startup run failed:', err.message); }
}, 45_000);

// ── Comp off eligibility — 3:40 AM IST: announce newly worked weekly offs / holidays (each date once) ──
cron.schedule('40 3 * * *', async () => {
  try { const { announceCompOffEligibility } = await import('./cron/compOffAutomation.js'); await announceCompOffEligibility(); }
  catch (err) { console.error('[compoff] eligibility failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── KRA reminders and escalations — 9:45 AM IST (each reminder goes out once) ──
cron.schedule('45 9 * * *', async () => {
  try { const { sendKraReminders } = await import('./cron/kraReminders.js'); await sendKraReminders(); }
  catch (err) { console.error('[kra-reminders] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── Geofence tracking safety net — every 30 minutes ──────────
// Catches the case where a phone's background location tracking silently
// dies mid-day (see closeStaleGeofenceSessions for why) — without this, a
// stuck "checked in" employee would only get corrected by the 2 AM job
// above, which runs once for the *previous* day.
cron.schedule('*/30 * * * *', () => {
  closeStaleGeofenceSessions().catch(err => console.error('[geofence-safety-net] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Stale open-session safety net — every 30 minutes ─────────
// Catches any check-in (biometric, selfie, or geofence) still "in progress"
// on a past day — whether it was simply never processed by the 2 AM job, or
// a late-arriving biometric sync batch reopened a day that job already
// closed. See closeStaleOpenSessions for details.
cron.schedule('*/30 * * * *', () => {
  closeStaleOpenSessions().catch(err => console.error('[open-session-safety-net] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Shift start / forgot-to-checkout push reminders — every 5 minutes ─
// Pushes a "your shift starts soon" heads-up ~10 minutes before each
// employee's shift begins (once), then "your shift started, you haven't
// checked in" repeating every 15 minutes (once grace period has passed)
// until they actually check in, and "don't forget to check out" shortly
// after their shift ends if they're still checked in. See
// attendanceAutomation.js for the dedup/repeat logic.
cron.schedule('*/5 * * * *', () => {
  sendPreShiftReminders().catch(err => console.error('[pre-shift-reminders] failed:', err));
  sendShiftStartReminders().catch(err => console.error('[shift-start-reminders] failed:', err));
  sendShiftEndReminders().catch(err => console.error('[shift-end-reminders] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Field Duty: remind employees whose phone has gone quiet during a tracked session (push; daytime only, capped) ──
cron.schedule('*/3 * * * *', () => {
  syncODFieldSessions().catch(err => console.error('[field-od-sync] failed:', err));   // tracking begins at OD check-in, ends at OD check-out
}, { timezone: 'Asia/Kolkata' });
cron.schedule('*/10 * * * *', () => {
  nudgeSilentFieldSessions().catch(err => console.error('[field-nudge] failed:', err));
}, { timezone: 'Asia/Kolkata' });
setTimeout(() => nudgeSilentFieldSessions().catch(err => console.error('[field-nudge] startup run failed:', err)), 90000);

// ── Gate pass auto-close — every 15 minutes ───────────────────
// Closes any gate pass still "departed" once that employee's own shift has
// ended, so a forgotten/never-returning outing doesn't stay "Currently
// Outside" forever. See gatePassAutomation.js for the per-outing-type rule.
// Also closes any gate pass still "pending_approval"/"approved" once the
// day it was requested for has fully passed, so a request the manager never
// actioned (or approved but the employee never actually used) doesn't sit
// in Active Passes indefinitely either — GatePassRequest.jsx's own
// "active" definition covers all three statuses, not just "departed".
cron.schedule('*/15 * * * *', () => {
  closeUnreturnedGatePasses().catch(err => console.error('[gatepass-auto-close] failed:', err));
  closeStaleGatePassRequests().catch(err => console.error('[gatepass-stale-close] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Visitors left "inside" from a previous day — closed at 12:20 AM IST (and once shortly after boot) ──
cron.schedule('20 0 * * *', async () => {
  try { const { closeStaleVisitors } = await import('./cron/visitorAutomation.js'); const r = await closeStaleVisitors(); if (r.closed) console.log('[visitor-auto-checkout]', JSON.stringify(r)); }
  catch (err) { console.error('[visitor-auto-checkout] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });
setTimeout(async () => {
  try { const { closeStaleVisitors } = await import('./cron/visitorAutomation.js'); const r = await closeStaleVisitors(); if (r.closed) console.log('[visitor-auto-checkout]', JSON.stringify(r)); }
  catch (err) { console.error('[visitor-auto-checkout] failed:', err.message); }
}, 120 * 1000);

// ── Candidate reminders — every 15 minutes ───────────────────
// Fires any "remind me about this candidate" reminder that's now due.
cron.schedule('*/15 * * * *', () => {
  sendDueCandidateReminders().catch(err => console.error('[candidate-reminders] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Interview feedback by email: first mail when an interview ends, daily reminders, escalation to the HOD after 3 days — every 15 minutes ──
cron.schedule('*/15 * * * *', async () => {
  try { const { runFeedbackAutomation } = await import('./routes/hiringInterviews.js'); await runFeedbackAutomation(); }
  catch (err) { console.error('[interview-feedback] failed:', err); }
}, { timezone: 'Asia/Kolkata' });

// ── Repeated-lateness alert — daily at 11:00 AM IST ───────────
// Notifies HR/admin + the employee's reporting manager once, for the week,
// once someone crosses the late-arrival threshold. Runs mid-morning so the
// day's own check-ins are already reflected before counting the week.
cron.schedule('0 11 * * *', () => {
  checkRepeatedLateArrivals().catch(err => console.error('[late-arrival-alert] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Exit clearance SLA reminders — daily at 9:30 AM IST ──────
// Reminds each pending department's clearance owners (or the employee's
// reporting manager for the "working department" clearance) once their
// configured SLA has elapsed, and escalates to HR when significantly overdue.
cron.schedule('30 9 * * *', () => {
  sendExitClearanceReminders().catch(err => console.error('[exit-clearance-reminder] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Resignation watch — daily at 9:00 AM IST: manager / HR decision deadlines, last working day alerts ──
cron.schedule('0 9 * * *', async () => {
  try { const { runExitLifecycle } = await import('./cron/exitLifecycle.js'); await runExitLifecycle(); } catch (err) { console.error('[exit-lifecycle] failed:', err); }
}, { timezone: 'Asia/Kolkata' });

// ── Left-without-gate-pass email — 9:00 AM IST, for the previous day. Later ticks until noon only retry a day that has
// not gone out (server restarting at 9, mail provider down); a day is never sent twice.
cron.schedule('*/10 9-11 * * *', async () => {
  try { const { sendLeftGatePassMail } = await import('./cron/leftGatePassMail.js'); const r = await sendLeftGatePassMail(); if (r.sent) console.log(`[left-gate-pass-mail] ${r.date}: ${r.cases} case(s) to ${r.sent} recipient(s)`); }
  catch (err) { console.error('[left-gate-pass-mail] failed:', err.message); }
}, { timezone: 'Asia/Kolkata' });

// ── Confirmation-due email reminders — daily at 8:30 AM IST ──
// Emails the reporting manager once an employee's probation end date is
// within 30 days (or already overdue) — once per employee per probation
// end date, so an extension allows a fresh reminder later.
cron.schedule('30 8 * * *', () => {
  sendConfirmationDueReminders().catch(err => console.error('[confirmation-reminder] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Confirmation decisions waiting for the reporting manager — daily at 8:45 AM IST (again at 11:45 in case a mail did not go) ──
// Reminder e-mail from day 3 and every day after; on day 5 the Head of Department is told the manager did not respond.
// Routine HR copies and notices go out as one summary a day
cron.schedule('30 18 * * *', async () => {
  try { const { sendHrDigest } = await import('./utils/hrDigest.js'); await sendHrDigest(); }
  catch (e) { console.error('[hr-digest] failed:', e.message); }
}, { timezone: 'Asia/Kolkata' });

cron.schedule('45 8,11 * * *', () => {
  sendPendingDecisionNudges().catch(err => console.error('[confirmation-nudges] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Recruitment pipeline stall check — daily at 9:00 AM IST ──
// Flags candidates stuck in a stage too long and requisitions aging
// without new candidates; re-alerts at most once a week per item.
cron.schedule('0 9 * * *', () => {
  checkStalePipeline().catch(err => console.error('[recruitment-stall-check] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// ── Absent-without-leave / regularisation nag + celebrations + holiday
// reminder — daily at 9:15 AM IST. Absent-leave repeats daily until the
// employee applies leave for that day, escalating to their manager once
// it's been 4+ days; late/short/half-day repeats daily until a
// regularisation request is submitted. See dailyReminders.js for the
// per-kind dedup logic.
cron.schedule('15 9 * * *', () => {
  sendAbsentLeaveReminders().catch(err => console.error('[absent-leave-reminder] failed:', err));
  sendRegularisationReminders().catch(err => console.error('[regularisation-reminder] failed:', err));
  sendCelebrationNotifications().catch(err => console.error('[celebration-notifications] failed:', err));
  sendUpcomingHolidayReminders().catch(err => console.error('[holiday-reminder] failed:', err));
}, { timezone: 'Asia/Kolkata' });

// One-time clean-up of sick leave balances below Manager (does nothing after it has run once)
setTimeout(async () => {
  try { const { clearIneligibleSickLeave } = await import('./cron/clearIneligibleSick.js'); const r = await clearIneligibleSickLeave(); if (r) console.log('[sick-leave-clear]', JSON.stringify(r)); }
  catch (err) { console.error('[sick-leave-clear] failed:', err.message); }
}, 45 * 1000);
