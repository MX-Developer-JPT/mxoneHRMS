// KRA Management tables. Dedicated relational tables with foreign keys between them. Employees, departments, designations
// and the reporting hierarchy stay in the existing records (referenced by user id, never copied as a second source), so
// there is deliberately no foreign key to `users`: removing a login must never delete or block on performance history.
export const KRA_SCHEMA = `
CREATE TABLE IF NOT EXISTS kra_settings ( id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TEXT );
CREATE TABLE IF NOT EXISTS kra_cycles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, assessment_year TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed','archived')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT, closed_at TEXT, closure_note TEXT );
CREATE TABLE IF NOT EXISTS kra_templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, department TEXT NOT NULL DEFAULT '', items JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE, created_by TEXT, updated_at TEXT );
CREATE TABLE IF NOT EXISTS kra_assignments (
  id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES kra_cycles(id), user_id TEXT NOT NULL, manager_id TEXT, secondary_reviewer_id TEXT,
  assessor_id TEXT, department TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','pending_ack','returned','active','completed')),
  version INTEGER NOT NULL DEFAULT 1, ack_version INTEGER NOT NULL DEFAULT 0, effective_from TEXT, submitted_at TEXT, activated_at TEXT,
  self_status TEXT NOT NULL DEFAULT 'pending', manager_status TEXT NOT NULL DEFAULT 'pending', moderation_status TEXT NOT NULL DEFAULT 'pending',
  flags JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TEXT NOT NULL, updated_at TEXT,
  UNIQUE (cycle_id, user_id) );
CREATE INDEX IF NOT EXISTS idx_kra_assign_user ON kra_assignments(user_id);
CREATE TABLE IF NOT EXISTS kra_items (
  id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, version INTEGER NOT NULL, item_key TEXT NOT NULL,
  position INTEGER NOT NULL, title TEXT NOT NULL, description TEXT, kpi TEXT, target TEXT, target_value NUMERIC, unit TEXT, direction TEXT,
  weightage NUMERIC(6,2) NOT NULL, frequency TEXT, start_date TEXT, end_date TEXT, priority TEXT, method TEXT, criterion TEXT, documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (assignment_id, version, item_key) );
CREATE TABLE IF NOT EXISTS kra_revisions (
  id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, from_version INTEGER NOT NULL, to_version INTEGER,
  status TEXT NOT NULL DEFAULT 'pending_hr', reason TEXT NOT NULL, previous JSONB NOT NULL, proposed JSONB NOT NULL, effective_from TEXT,
  initiated_by TEXT, initiated_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT, remarks TEXT );
CREATE TABLE IF NOT EXISTS kra_acknowledgements (
  id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, version INTEGER NOT NULL, user_id TEXT NOT NULL,
  action TEXT NOT NULL, remarks TEXT, response TEXT, responded_by TEXT, responded_at TEXT, at TEXT NOT NULL );
CREATE TABLE IF NOT EXISTS kra_progress (
  id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, period_key TEXT NOT NULL, item_key TEXT NOT NULL, version INTEGER NOT NULL,
  achievement TEXT, achievement_value NUMERIC, progress_pct NUMERIC, work_done TEXT, pending_work TEXT, challenges TEXT, remarks TEXT,
  submitted_by TEXT, submitted_at TEXT NOT NULL, manager_feedback TEXT, reviewed_by TEXT, reviewed_at TEXT,
  UNIQUE (assignment_id, period_key, item_key) );
CREATE TABLE IF NOT EXISTS kra_evidence (
  id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, item_key TEXT, context TEXT, name TEXT NOT NULL, url TEXT NOT NULL,
  uploaded_by TEXT, at TEXT NOT NULL );
CREATE TABLE IF NOT EXISTS kra_reviews (
  id TEXT PRIMARY KEY, assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, period_key TEXT NOT NULL, type TEXT NOT NULL, version INTEGER NOT NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb, gaps TEXT, corrective_actions TEXT, summary TEXT, interim_score NUMERIC, status TEXT NOT NULL DEFAULT 'draft',
  reviewer_id TEXT, secondary_comment TEXT, secondary_by TEXT, submitted_at TEXT, updated_at TEXT,
  UNIQUE (assignment_id, period_key) );
CREATE TABLE IF NOT EXISTS kra_self_assessments (
  assignment_id TEXT PRIMARY KEY REFERENCES kra_assignments(id) ON DELETE CASCADE, items JSONB NOT NULL DEFAULT '[]'::jsonb, overall JSONB NOT NULL DEFAULT '{}'::jsonb,
  supplements JSONB NOT NULL DEFAULT '[]'::jsonb, history JSONB NOT NULL DEFAULT '[]'::jsonb, submitted_at TEXT, updated_at TEXT );
CREATE TABLE IF NOT EXISTS kra_manager_assessments (
  assignment_id TEXT PRIMARY KEY REFERENCES kra_assignments(id) ON DELETE CASCADE, assessor_id TEXT, items JSONB NOT NULL DEFAULT '[]'::jsonb, overall JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidential_note TEXT, history JSONB NOT NULL DEFAULT '[]'::jsonb, submitted_at TEXT, updated_at TEXT );
CREATE TABLE IF NOT EXISTS kra_competency_assessments (
  assignment_id TEXT NOT NULL REFERENCES kra_assignments(id) ON DELETE CASCADE, by_role TEXT NOT NULL, ratings JSONB NOT NULL DEFAULT '{}'::jsonb, updated_by TEXT, updated_at TEXT,
  PRIMARY KEY (assignment_id, by_role) );
CREATE TABLE IF NOT EXISTS kra_scores (
  assignment_id TEXT PRIMARY KEY REFERENCES kra_assignments(id) ON DELETE CASCADE, kra_score NUMERIC, competency_score NUMERIC, final_score NUMERIC, category TEXT,
  breakdown JSONB NOT NULL DEFAULT '[]'::jsonb, moderation JSONB NOT NULL DEFAULT '[]'::jsonb, finalized_by TEXT, finalized_at TEXT, updated_at TEXT );
CREATE TABLE IF NOT EXISTS kra_audit_logs (
  id TEXT PRIMARY KEY, cycle_id TEXT, assignment_id TEXT, employee_id TEXT, actor_id TEXT, actor_name TEXT, action TEXT NOT NULL,
  previous JSONB, updated JSONB, reason TEXT, at TEXT NOT NULL );
CREATE INDEX IF NOT EXISTS idx_kra_audit_assign ON kra_audit_logs(assignment_id);
CREATE INDEX IF NOT EXISTS idx_kra_audit_at ON kra_audit_logs(at);
CREATE TABLE IF NOT EXISTS kra_notify_log ( key TEXT PRIMARY KEY, at TEXT NOT NULL );
`;
