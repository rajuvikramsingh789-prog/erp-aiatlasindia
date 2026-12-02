-- PostgreSQL Migration 003: Company-level negative stock policy flag

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS allow_negative_stock INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative_stock IN (0, 1));
