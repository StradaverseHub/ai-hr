-- Security Center > Users: the account directory for every listed login in one read-only statement.
-- Before this, core/account-management.ts called app.account_management_subject (2106) once per login, and each call
-- took the exclusive Access configuration advisory lock and FOR UPDATE row locks inside a page read. This definer is a
-- read only: no Access configuration lock and no row locks. It applies 2106's scope predicate set-based over the
-- given logins and returns, for exactly the logins the caller may manage, the live HR sign-in subject and that
-- subject's sealed credential and recovery-exemption records (the same unexpired rows app.internal_auth_read returns;
-- they are decrypted and checked in the HR process). app.account_management_subject is unchanged and remains the only
-- admission for every account action. Nothing is returned outside an administrator's current principal snapshot.
-- A login holding more than one live HR identity (no constraint forbids it) reads its earliest one, deterministically.
CREATE FUNCTION app.account_directory_records(p_users uuid[],p_issuer text)
RETURNS TABLE(app_user_id uuid,subject text,credential text,exemption text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH caller AS (
  SELECT app.current_tenant_id() AS t,app.is_group_admin() AS g
  WHERE app.current_tenant_id() IS NOT NULL AND app.principal_snapshot_current() AND app.is_admin()
 ), target AS (
  SELECT DISTINCT ON (u.id) u.id,u.person_id,i.subject,c.t,c.g
  FROM caller c JOIN public.app_user u ON u.tenant_id=c.t AND u.id=ANY(p_users)
  JOIN public.app_external_identity i ON i.app_user_id=u.id AND i.issuer=p_issuer AND i.revoked_at IS NULL
  ORDER BY u.id,i.created_at,i.subject
 ), admitted AS (
  SELECT x.id,x.subject FROM target x
  WHERE x.g OR NOT (
   EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.tenant_id=x.t AND r.app_user_id=x.id AND
    (r.role='super_admin' OR (r.role='hr_admin' AND r.company_id IS NULL) OR (r.company_id IS NOT NULL AND NOT app.is_admin_for(r.company_id))))
   OR x.person_id IS NULL
   OR NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=x.t AND e.person_id=x.person_id)
   OR EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=x.t AND e.person_id=x.person_id AND NOT app.is_admin_for(e.company_id))
  )
 )
 SELECT a.id,a.subject,cr.sealed,ex.sealed
 FROM admitted a
 JOIN public.app_internal_auth_record cr ON cr.record_key='credential:'||a.subject AND (cr.expires_at IS NULL OR cr.expires_at>now())
 LEFT JOIN public.app_internal_auth_record ex ON ex.record_key='recovery-exemption:'||a.subject AND (ex.expires_at IS NULL OR ex.expires_at>now());
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.account_directory_records(uuid[],text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.account_directory_records(uuid[],text) TO ai_hr_app;
