-- Board b390f05c: why a login's account actions are unavailable, for Security Center > Users and the account page.
-- A read only: no Access configuration lock and no row locks (app.account_management_subject, 2106, stays the one
-- admission for every account action and is unchanged). The same scope predicate as 2106, set-based over the given
-- logins, so the Users list asks once. Nothing is returned outside an administrator's current principal snapshot.
--   ok             a live HR sign-in identity the caller may manage
--   out_of_scope   a live HR sign-in identity outside the caller's companies; companies = the ones the caller does not
--                  administer (legal names, tenant-visible already); empty when only group administration can manage it
--                  (group-wide roles, no person, no employment)
--   other_provider no live HR sign-in identity, but a live identity of another sign-in provider
--   no_login       no live identity at all; can_create mirrors app.manual_identity_target's admission for that person
--                  (0612) except the role choice, which the form makes and the target function still checks
CREATE FUNCTION app.account_access_reasons(p_users uuid[],p_issuer text)
RETURNS TABLE(app_user_id uuid,reason text,person_id uuid,can_create boolean,companies text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH caller AS (
  SELECT app.current_tenant_id() AS t,app.is_group_admin() AS g
  WHERE app.current_tenant_id() IS NOT NULL AND app.principal_snapshot_current() AND app.is_admin()
 ), target AS (
  SELECT u.id,u.person_id,u.workos_user_id,c.t,c.g,
   EXISTS(SELECT 1 FROM public.app_external_identity i WHERE i.app_user_id=u.id AND i.issuer=p_issuer AND i.revoked_at IS NULL) AS internal_live,
   EXISTS(SELECT 1 FROM public.app_external_identity i WHERE i.app_user_id=u.id AND i.issuer<>p_issuer AND i.revoked_at IS NULL) AS other_live
  FROM caller c JOIN public.app_user u ON u.tenant_id=c.t AND u.id=ANY(p_users)
 ), judged AS (
  SELECT x.*,
   x.g OR NOT (
    EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.tenant_id=x.t AND r.app_user_id=x.id AND
     (r.role='super_admin' OR (r.role='hr_admin' AND r.company_id IS NULL) OR (r.company_id IS NOT NULL AND NOT app.is_admin_for(r.company_id))))
    OR x.person_id IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=x.t AND e.person_id=x.person_id)
    OR EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=x.t AND e.person_id=x.person_id AND NOT app.is_admin_for(e.company_id))
   ) AS in_scope
  FROM target x
 )
 SELECT j.id,
  CASE WHEN j.internal_live THEN CASE WHEN j.in_scope THEN 'ok' ELSE 'out_of_scope' END
   WHEN j.other_live THEN 'other_provider' ELSE 'no_login' END,
  j.person_id,
  NOT j.internal_live AND NOT j.other_live AND j.g AND j.person_id IS NOT NULL
   AND app.is_placeholder_subject(j.workos_user_id) AND NOT app.login_blocked(j.id)
   AND NOT EXISTS(SELECT 1 FROM public.app_external_identity i WHERE i.app_user_id=j.id)
   AND (SELECT count(*) FROM public.app_user u2 WHERE u2.tenant_id=j.t AND u2.person_id=j.person_id)=1
   AND (NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.person_id=j.person_id AND e.tenant_id=j.t)
    OR EXISTS(SELECT 1 FROM public.employment e WHERE e.person_id=j.person_id AND e.tenant_id=j.t AND e.blacklisted_at IS NULL
     AND (LEAST(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL
      OR LEAST(e.resignation_date,e.last_working_date,e.terminated_on)>=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))),
  CASE WHEN j.internal_live AND NOT j.in_scope THEN coalesce((SELECT array_agg(DISTINCT co.legal_name ORDER BY co.legal_name)
   FROM public.company co WHERE co.tenant_id=j.t AND NOT app.is_admin_for(co.id) AND co.id IN (
    SELECT e.company_id FROM public.employment e WHERE e.tenant_id=j.t AND e.person_id=j.person_id
    UNION SELECT r.company_id FROM public.role_assignment r WHERE r.tenant_id=j.t AND r.app_user_id=j.id AND r.company_id IS NOT NULL)),'{}') END
 FROM judged j;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.account_access_reasons(uuid[],text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.account_access_reasons(uuid[],text) TO ai_hr_app;
