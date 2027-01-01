-- An admin with only a learning role is an admin too, as in OneHR (is_admin asks the account's role, whatever its reach). So they are never named or
-- signing as a branch manager, and in a CEO's seat they sign as any other admin does. The body is 19806's without its learning exception. Function only.
CREATE OR REPLACE FUNCTION app.onehr_csf_is_admin(wanted integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = wanted AND (p.role = 'admin'
    OR EXISTS (SELECT 1 FROM public.employment e JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id AND u.archived_at IS NULL
      WHERE e.tenant_id = p.tenant_id AND e.id = p.employment_id AND (
        EXISTS (SELECT 1 FROM public.role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id AND r.role::text = 'super_admin' AND r.company_id IS NULL)
        OR EXISTS (SELECT 1 FROM public.onehr_admin_role_holder h JOIN public.onehr_admin_role o ON o.tenant_id = h.tenant_id AND o.id = h.role_id
          WHERE h.tenant_id = u.tenant_id AND h.app_user_id = u.id)))))
$$;
