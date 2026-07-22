-- ═════════════════════════════════════════════════════════════════════════
-- Caja Fácil - Core Schema
-- Multi-tenant SaaS para pequeños negocios en México
-- PostgreSQL 16 / Supabase compatible.
--
-- Tablas mínimas para: organizaciones, miembros, ingresos, gastos,
-- clientes, proveedores, categorías, cuentas financieras.
-- ═════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── Extensions ──────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

-- ── Enums ───────────────────────────────────────────────────────────────
CREATE TYPE org_role AS ENUM ('owner', 'admin', 'viewer');
CREATE TYPE tx_direction AS ENUM ('in', 'out');
CREATE TYPE tx_kind AS ENUM (
  'client_income',
  'cash_income',
  'expense',
  'supplier_payment',
  'fuel_expense',
  'payroll_payment',
  'bank_fee',
  'tax_payment',
  'internal_transfer',
  'adjustment'
);
CREATE TYPE tx_status AS ENUM ('posted', 'voided');
CREATE TYPE payment_method AS ENUM (
  'cash',
  'bank_transfer',
  'card',
  'cheque',
  'other'
);
CREATE TYPE account_type AS ENUM (
  'bank',
  'cash',
  'credit_card',
  'other'
);

-- ── Helper: updated_at trigger ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ═════════════════════════════════════════════════════════════════════════
-- TABLES
-- ═════════════════════════════════════════════════════════════════════════

-- ── Organizations (tenants) ─────────────────────────────────────────────
CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        text NOT NULL UNIQUE,
  currency    text NOT NULL DEFAULT 'MXN',
  timezone    text NOT NULL DEFAULT 'America/Mexico_City',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT organizations_currency_upper CHECK (currency = upper(currency))
);

-- ── Organization members (relación usuario-organización) ────────────────
-- user_id = auth.users.id de Supabase
CREATE TABLE organization_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL,
  role            org_role NOT NULL DEFAULT 'viewer',
  invited_at      timestamptz,
  accepted_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);

-- ── Categories (gastos/ingresos) ────────────────────────────────────────
CREATE TABLE categories (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  direction       tx_direction NOT NULL DEFAULT 'out',
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (organization_id, name, direction)
);

-- ── Financial accounts ──────────────────────────────────────────────────
CREATE TABLE accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  account_type    account_type NOT NULL DEFAULT 'cash',
  currency        text NOT NULL DEFAULT 'MXN',
  opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (organization_id, name)
);

-- ── Clients ─────────────────────────────────────────────────────────────
CREATE TABLE clients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  phone           text,
  email           text,
  notes           text,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (organization_id, name)
);

-- ── Suppliers ───────────────────────────────────────────────────────────
CREATE TABLE suppliers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  phone           text,
  email           text,
  notes           text,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (organization_id, name)
);

-- ── Transactions (core table - ingresos y gastos) ───────────────────────
CREATE TABLE transactions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  account_id        uuid REFERENCES accounts(id) ON DELETE RESTRICT,
  client_id         uuid REFERENCES clients(id) ON DELETE SET NULL,
  supplier_id       uuid REFERENCES suppliers(id) ON DELETE SET NULL,
  category_id       uuid REFERENCES categories(id) ON DELETE SET NULL,
  transaction_date  date NOT NULL DEFAULT CURRENT_DATE,
  direction         tx_direction NOT NULL,
  kind              tx_kind NOT NULL,
  amount            numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency          text NOT NULL DEFAULT 'MXN',
  payment_method    payment_method NOT NULL DEFAULT 'cash',
  status            tx_status NOT NULL DEFAULT 'posted',
  description       text,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  CONSTRAINT transactions_currency_upper CHECK (currency = upper(currency))
);

-- ═════════════════════════════════════════════════════════════════════════
-- INDEXES
-- ═════════════════════════════════════════════════════════════════════════

CREATE INDEX idx_org_members_user ON organization_members(user_id);
CREATE INDEX idx_org_members_org  ON organization_members(organization_id);

CREATE INDEX idx_categories_org    ON categories(organization_id, direction) WHERE deleted_at IS NULL;
CREATE INDEX idx_accounts_org      ON accounts(organization_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_clients_org       ON clients(organization_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_suppliers_org     ON suppliers(organization_id) WHERE deleted_at IS NULL;

CREATE INDEX idx_tx_org_date       ON transactions(organization_id, transaction_date DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_org_direction  ON transactions(organization_id, direction) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_account        ON transactions(account_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_client         ON transactions(client_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_supplier       ON transactions(supplier_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_category       ON transactions(category_id) WHERE deleted_at IS NULL;

-- ═════════════════════════════════════════════════════════════════════════
-- TRIGGERS
-- ═════════════════════════════════════════════════════════════════════════

CREATE TRIGGER set_organizations_updated_at BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_organization_members_updated_at BEFORE UPDATE ON organization_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_categories_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_accounts_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_clients_updated_at BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_suppliers_updated_at BEFORE UPDATE ON suppliers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_transactions_updated_at BEFORE UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;