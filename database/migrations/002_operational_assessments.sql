-- Migration 002: Readiness Audit Bookings & ROI Assessments

CREATE TABLE IF NOT EXISTS audit_bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  booking_ref TEXT NOT NULL,
  full_name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  role TEXT NOT NULL,
  erp_system TEXT NOT NULL,
  primary_goal TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  readiness_score INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS roi_assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  assessment_ref TEXT NOT NULL,
  monthly_invoices INTEGER NOT NULL,
  active_skus INTEGER NOT NULL,
  manual_hours_per_week INTEGER NOT NULL,
  inventory_holding_lakhs REAL NOT NULL,
  annual_hours_saved INTEGER NOT NULL,
  unlocked_capital_lakhs REAL NOT NULL,
  total_annual_value REAL NOT NULL,
  payback_months REAL NOT NULL,
  recommended_tier TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
