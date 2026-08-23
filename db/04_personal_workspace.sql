BEGIN;

CREATE OR REPLACE FUNCTION public.create_organization_for_current_user(
  org_name text,
  org_slug text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  normalized_name text := btrim(coalesce(org_name, ''));
  normalized_slug text := nullif(btrim(coalesce(org_slug, '')), '');
  created_org_id uuid;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF normalized_name = '' THEN
    RAISE EXCEPTION 'Organization name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF normalized_slug IS NULL THEN
    normalized_slug := regexp_replace(lower(normalized_name), '[^a-z0-9]+', '-', 'g');
    normalized_slug := trim(both '-' FROM normalized_slug);
  END IF;

  IF normalized_slug = '' THEN
    normalized_slug := 'workspace-' || left(replace(current_user_id::text, '-', ''), 12);
  END IF;

  INSERT INTO public.organizations (name, slug)
  VALUES (normalized_name, normalized_slug)
  RETURNING id INTO created_org_id;

  INSERT INTO public.organization_members (organization_id, user_id, role, accepted_at)
  VALUES (created_org_id, current_user_id, 'owner', now());

  RETURN created_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ensure_personal_organization_for_current_user()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  personal_slug text;
  ensured_org_id uuid;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT o.id
  INTO ensured_org_id
  FROM public.organizations AS o
  INNER JOIN public.organization_members AS om
    ON om.organization_id = o.id
  WHERE om.user_id = current_user_id
    AND o.deleted_at IS NULL
  ORDER BY o.created_at ASC, o.id ASC
  LIMIT 1;

  IF ensured_org_id IS NOT NULL THEN
    RETURN ensured_org_id;
  END IF;

  personal_slug := 'personal-' || replace(current_user_id::text, '-', '');

  BEGIN
    INSERT INTO public.organizations (name, slug)
    VALUES ('Personal', personal_slug)
    RETURNING id INTO ensured_org_id;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT id
      INTO ensured_org_id
      FROM public.organizations
      WHERE slug = personal_slug
      LIMIT 1;

      IF ensured_org_id IS NULL THEN
        RAISE;
      END IF;

      UPDATE public.organizations
      SET deleted_at = NULL
      WHERE id = ensured_org_id
        AND deleted_at IS NOT NULL;
  END;

  INSERT INTO public.organization_members (organization_id, user_id, role, accepted_at)
  VALUES (ensured_org_id, current_user_id, 'owner', now())
  ON CONFLICT (organization_id, user_id) DO UPDATE
  SET role = EXCLUDED.role,
      accepted_at = COALESCE(public.organization_members.accepted_at, EXCLUDED.accepted_at);

  RETURN ensured_org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization_for_current_user(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_personal_organization_for_current_user() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_organization_for_current_user(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_personal_organization_for_current_user() TO authenticated;

COMMIT;
