-- Board 55958aa0 (API Builder - Accessibility, plan revision 1). PROVISIONAL number chosen by the builder on 28 December
-- 2026 above main's journal (ends at 10780_overtime_claim_condition, index 14180), every open pull request's claim and
-- 10790 (held for board b0cdd1da and left unused); journal index 14200, timestamp 1795495010800. The release coordinator
-- re-checks it at integration. Applies after
-- 10660_api_builder, whose app.access_install_defaults it restates. Applies as the restricted owner. Must reach
-- production in the same release as 10660, or before API Builder is switched on.
--
-- The fault. 10660 registered integration.api_view, integration.api_manage and integration.api_approve with no holder,
-- so that an administrator would grant them in Roles and User Groups. But Roles lets a person give only what that person
-- already holds (the grant ceiling, lib/access-permission-model.ts), and the System Administrators role cannot be edited.
-- Nobody held the three permissions, so nobody could give them, and API Builder could not be opened by anyone.
--
-- What changes (owner decisions D1 to D4 of the plan).
--  1. Existing customers. The System Administrators and HR Administrators roles of every customer receive the three
--     permissions for every company (company_id NULL; a member's own role scope still narrows it, so an HR
--     Administrator for one company holds them for that company only). A group that already holds an active global row
--     is skipped, and retired groups receive nothing, so the statement adds nothing when it runs again. Each customer
--     that received a row gets one system event on access-configuration naming the two roles and the three permissions,
--     and a new access configuration revision: a Roles edit prepared before the upgrade is refused as changed rather
--     than saved over the new rows.
--  2. New customers. app.access_install_defaults is restated: System Administrators receive every permission again
--     (10660 left the three out), and the three join the HR Administrators' default list. Nothing else in the body
--     changes; its predecessor (10660's body) is md5 checked.
-- Not changed: app.api_builder_company_ids, row security, the grant ceiling, any other role, permission, membership or
-- override. Approval still needs a second person: holding all three permissions does not let anyone approve their own
-- change. A customer may clear the permissions from HR Administrators in Roles, or deny one person.
--
-- Locks: ROW EXCLUSIVE on access_group_grant, access_configuration and domain_event for the insert and update;
-- a catalogue lock for the function.
DO $api_builder_admin_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid='app.access_install_defaults(uuid,uuid)'::regprocedure;
 IF pg_catalog.md5(p.prosrc) IS DISTINCT FROM '218dd6aefde23f038631d4d4e05febb8'
  OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='plpgsql')
  OR NOT p.prosecdef OR p.provolatile<>'v'
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp'] THEN
  RAISE EXCEPTION 'Unexpected app.access_install_defaults(uuid,uuid) predecessor' USING ERRCODE='55000';
 END IF;
 IF (SELECT count(*) FROM public.access_capability c
     WHERE c.id IN ('integration.api_view','integration.api_manage','integration.api_approve') AND c.scope='company')<>3 THEN
  RAISE EXCEPTION 'API Builder permissions are not registered as 10660 left them' USING ERRCODE='55000';
 END IF;
END;
$api_builder_admin_predecessor$;
--> statement-breakpoint
-- Point 1: the rows, then per customer a new revision and one system event, in one statement.
WITH granted AS (
 INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
 SELECT g.tenant_id,g.id,c.id
 FROM public.access_group g
 CROSS JOIN (VALUES ('integration.api_view'),('integration.api_manage'),('integration.api_approve')) AS c(id)
 WHERE g.legacy_key IN ('system_administrator','hr_admin') AND g.retired_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM public.access_group_grant a
   WHERE a.tenant_id=g.tenant_id AND a.group_id=g.id AND a.capability_id=c.id AND a.company_id IS NULL AND a.retired_at IS NULL)
 ORDER BY g.tenant_id,g.id,c.id
 RETURNING tenant_id,group_id
),
customers AS (
 SELECT x.tenant_id,
  jsonb_agg(DISTINCT g.legacy_key ORDER BY g.legacy_key) AS roles
 FROM granted x JOIN public.access_group g ON g.id=x.group_id AND g.tenant_id=x.tenant_id
 GROUP BY x.tenant_id
),
revised AS (
 UPDATE public.access_configuration s SET revision=gen_random_uuid(),updated_at=now()
 FROM customers k WHERE s.tenant_id=k.tenant_id
 RETURNING s.tenant_id
)
INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
SELECT k.tenant_id,'access-configuration',k.tenant_id,'access-configuration.api-builder-administrators-granted','system',NULL,
 jsonb_build_object('capabilityIds',jsonb_build_array('integration.api_view','integration.api_manage','integration.api_approve'),
  'roles',k.roles,'scope','all-companies','board','55958aa0','migration','10800_api_builder_administrator_access')
FROM customers k
ORDER BY k.tenant_id;
--> statement-breakpoint
-- Point 2: 10660's body, except that System Administrators receive every permission again and the three API Builder
-- permissions join the HR Administrators' list.
CREATE OR REPLACE FUNCTION app.access_install_defaults(t uuid,u uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE root_group uuid; hr_group uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
 IF EXISTS(SELECT 1 FROM public.access_configuration s WHERE s.tenant_id=t AND s.initialized) THEN RETURN false; END IF;
 -- Bootstrap is based on real role rows and current login availability, never GUC role text.
 IF NOT app._access_bootstrap_eligible(t,u) THEN
  RETURN false;
 END IF;
 INSERT INTO public.access_configuration(tenant_id) VALUES(t) ON CONFLICT(tenant_id) DO NOTHING;
 INSERT INTO public.access_group(tenant_id,name,legacy_key,system_administrator) VALUES
  (t,'System Administrators','system_administrator',true),(t,'HR Administrators','hr_admin',false),
  (t,'Managers','manager',false),(t,'Employees','employee',false),
  (t,'Payroll Partners','payroll_partner',false),(t,'Performance and Compensation Partners','performance_comp_partner',false);
 SELECT id INTO root_group FROM public.access_group WHERE tenant_id=t AND legacy_key='system_administrator';
 SELECT id INTO hr_group FROM public.access_group WHERE tenant_id=t AND legacy_key='hr_admin';
 INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
  SELECT t,root_group,c.id FROM public.access_capability c;
 INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
  SELECT t,hr_group,c.id FROM public.access_capability c WHERE c.id IN ('workforce.view','workforce.maintain','profile.review','support.ticket.answer',
   'integration.api_view','integration.api_manage','integration.api_approve');
 -- Role-derived memberships are a live view. Existing organizational-manager authority is not copied
 -- into a manager role or a new permission row; its actual owner remains the reporting graph.
 UPDATE public.access_configuration SET initialized=true,revision=gen_random_uuid(),updated_at=now() WHERE tenant_id=t;
 PERFORM app.access_assert_administrator_for(t);
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'access-configuration',t,'access-configuration.initialized','user',u,'{"defaultsCreated":true,"legacyRolesChanged":false}'::jsonb);
 RETURN true;
END;
$$;
