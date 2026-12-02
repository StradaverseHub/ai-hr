-- Boards 44c00a5d, df0567ea, e87723c4, c0085e6b (approved 2026-12): one authority predicate for full Rewards set-up
-- rights. Group Rewards, CTRO and HR Admin for the WHOLE GROUP may create, edit and delete everything in the Rewards
-- module for every company, with no scope assignment (owner plan 44c00a5d, GOOD TO KNOW: company-scoped HR Admins and
-- company-scoped setup grants keep today's bounded rights).
--
-- True when the current principal is a live, not-viewing-as user of this tenant and either holds an active whole-group
-- Group Rewards / CTRO / (Rewards-only) HR Admin grant (app.reward_current_group_roles(), which already applies
-- principal freshness, view-as and person eligibility), or is a group administrator (super_admin or null-scoped
-- hr_admin, app.is_group_admin()). 'hr_admin' is listed for the Rewards-only grant kind board df0567ea adds to
-- reward_group_role_grant; until that CHECK is widened no such row can exist.
--
-- Only this function is created here. Callers OR it into their own authority checks in later migrations; nothing in
-- this migration changes an existing policy, function, grant or row. SECURITY DEFINER with a pinned search path so
-- row-security predicates evaluated by any role may call it; it answers only about the current principal.
CREATE FUNCTION app.reward_full_config_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false)
 AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id()
  AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 AND (EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role IN('gr','ctro','hr_admin'))
  OR coalesce(app.is_group_admin(),false))
$$;
REVOKE ALL ON FUNCTION app.reward_full_config_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_full_config_admin() TO PUBLIC;
