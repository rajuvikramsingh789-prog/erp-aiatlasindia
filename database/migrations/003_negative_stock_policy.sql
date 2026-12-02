-- Migration 003: Company-level negative stock policy flag (default 0 = strictly prevented)

ALTER TABLE companies
  ADD COLUMN allow_negative_stock INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative_stock IN (0, 1));
