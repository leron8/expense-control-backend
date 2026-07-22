-- ═════════════════════════════════════════════════════════════════════════
-- Caja Fácil - Row Level Security Policies
-- Ejecutar DESPUÉS de 01_core_schema.sql
--
-- Cada política verifica que el usuario autenticado (auth.uid())
-- sea miembro de la organización con al menos rol 'viewer' para lectura
-- y 'admin'/'owner' para escritura.
-- ═════════════════════════════════════════════════════════════════════════

-- ── Helper: verifica que auth.uid() sea miembro de la organización ──────
CREATE OR REPLACE FUNCTION public.is_org_member(org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE organization_id = org_id
      AND user_id = auth.uid()
  );
$$;

-- ── Helper: verifica que auth.uid() tenga rol admin/owner en la org ─────
CREATE OR REPLACE FUNCTION public.is_org_admin(org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE organization_id = org_id
      AND user_id = auth.uid()
      AND role IN ('admin', 'owner')
  );
$$;

-- ═════════════════════════════════════════════════════════════════════════
-- ENABLE RLS ON ALL TABLES
-- ═════════════════════════════════════════════════════════════════════════

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

-- ═════════════════════════════════════════════════════════════════════════
-- ORGANIZATIONS
-- ═════════════════════════════════════════════════════════════════════════

-- Cualquier usuario autenticado puede crear una organización
CREATE POLICY "Anyone can create organizations"
  ON organizations FOR INSERT
  TO authenticated
  WITH CHECK (true);

-- Solo miembros pueden ver su organización
CREATE POLICY "Members can view their organization"
  ON organizations FOR SELECT
  TO authenticated
  USING (public.is_org_member(id));

-- Solo owner/admin puede actualizar la organización
CREATE POLICY "Admins can update organization"
  ON organizations FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(id))
  WITH CHECK (public.is_org_admin(id));

-- Solo owner puede eliminar (soft delete)
CREATE POLICY "Owners can delete organization"
  ON organizations FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members
      WHERE organization_id = id
        AND user_id = auth.uid()
        AND role = 'owner'
    )
  );

-- ═════════════════════════════════════════════════════════════════════════
-- ORGANIZATION MEMBERS
-- ═════════════════════════════════════════════════════════════════════════

-- Miembros pueden ver los miembros de su organización
CREATE POLICY "Members can view org members"
  ON organization_members FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

-- Solo admin/owner puede invitar nuevos miembros
CREATE POLICY "Admins can invite members"
  ON organization_members FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_org_admin(organization_id)
  );

-- Admin/owner puede actualizar roles de miembros
CREATE POLICY "Admins can update members"
  ON organization_members FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

-- Admin/owner puede remover miembros
CREATE POLICY "Admins can delete members"
  ON organization_members FOR DELETE
  TO authenticated
  USING (public.is_org_admin(organization_id));

-- ═════════════════════════════════════════════════════════════════════════
-- CATEGORIES
-- ═════════════════════════════════════════════════════════════════════════

CREATE POLICY "Members can view categories"
  ON categories FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE POLICY "Admins can manage categories"
  ON categories FOR INSERT
  TO authenticated
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can update categories"
  ON categories FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can delete categories"
  ON categories FOR DELETE
  TO authenticated
  USING (public.is_org_admin(organization_id));

-- ═════════════════════════════════════════════════════════════════════════
-- ACCOUNTS
-- ═════════════════════════════════════════════════════════════════════════

CREATE POLICY "Members can view accounts"
  ON accounts FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE POLICY "Admins can manage accounts"
  ON accounts FOR INSERT
  TO authenticated
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can update accounts"
  ON accounts FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can delete accounts"
  ON accounts FOR DELETE
  TO authenticated
  USING (public.is_org_admin(organization_id));

-- ═════════════════════════════════════════════════════════════════════════
-- CLIENTS
-- ═════════════════════════════════════════════════════════════════════════

CREATE POLICY "Members can view clients"
  ON clients FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE POLICY "Admins can manage clients"
  ON clients FOR INSERT
  TO authenticated
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can update clients"
  ON clients FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can delete clients"
  ON clients FOR DELETE
  TO authenticated
  USING (public.is_org_admin(organization_id));

-- ═════════════════════════════════════════════════════════════════════════
-- SUPPLIERS
-- ═════════════════════════════════════════════════════════════════════════

CREATE POLICY "Members can view suppliers"
  ON suppliers FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE POLICY "Admins can manage suppliers"
  ON suppliers FOR INSERT
  TO authenticated
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can update suppliers"
  ON suppliers FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can delete suppliers"
  ON suppliers FOR DELETE
  TO authenticated
  USING (public.is_org_admin(organization_id));

-- ═════════════════════════════════════════════════════════════════════════
-- TRANSACTIONS
-- ═════════════════════════════════════════════════════════════════════════

CREATE POLICY "Members can view transactions"
  ON transactions FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE POLICY "Admins can create transactions"
  ON transactions FOR INSERT
  TO authenticated
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can update transactions"
  ON transactions FOR UPDATE
  TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Admins can delete transactions"
  ON transactions FOR DELETE
  TO authenticated
  USING (public.is_org_admin(organization_id));