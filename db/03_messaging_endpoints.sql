-- Explicit inbound-address ownership for provider webhooks.
CREATE TABLE messaging_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  address text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, channel, address)
);

CREATE INDEX idx_messaging_endpoints_lookup
  ON messaging_endpoints(provider, channel, address)
  WHERE is_active = true;

CREATE TRIGGER set_messaging_endpoints_updated_at BEFORE UPDATE ON messaging_endpoints
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE messaging_endpoints ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view messaging endpoints"
  ON messaging_endpoints FOR SELECT TO authenticated
  USING (public.is_org_member(organization_id));

CREATE POLICY "Admins can manage messaging endpoints"
  ON messaging_endpoints FOR ALL TO authenticated
  USING (public.is_org_admin(organization_id))
  WITH CHECK (public.is_org_admin(organization_id));
