-- Board 4972accf (API Builder, stage 1: send chosen employee data to another system, on request). Number 10660, journal index
-- 14060, timestamp 1795495010660, given by the release coordinator on 24 December 2026 (built as 10600, which can no longer
-- be used: 10630 is applied on staging and a lower number would be skipped). Applies as the restricted owner.
-- Additive: no existing row or policy changes; app.access_install_defaults is restated (point 1) and company gains a
-- delete guard (point 5). Carries no deployment authority.
--
-- What it adds.
--  1. Three permissions, company scope, held by nobody when this applies (plan: an administrator grants them in Roles):
--     integration.api_view (see connections, actions and run history), integration.api_manage (create and change them,
--     set sign-in secrets, test, ask for approval, Run now) and integration.api_approve (approve or reject another
--     person's change). No grant row is written for any existing customer, and app.access_install_defaults is restated
--     so a customer whose access is set up later does not give them to its System Administrators either (every other
--     permission is still given as before; the predecessor body is md5 checked).
--  2. app.api_builder_company_ids(permission): the companies of the session's tenant where the signed-in person holds
--     one of the three, as app.access_allowed_for_tenant decides one company, set-wise, once per statement (the
--     10150 recipe for support.ticket.answer, without its not-configured fallback: nobody holds these until granted).
--     A connection or an action lists its companies; a person reaches it only when it holds the permission in EVERY
--     one of them (company_ids <@ ...).
--  3. Tables, all with row security for the application (not forced: the owner-run checks below, the secret
--     definers and the company delete guard, must see every row), the 9520 person-only guard (no assistant step
--     writes them; the secrets table has no application grant, and its definers refuse an agent's step themselves)
--     and no DELETE for the application:
--      api_connection, api_connection_version      where to send and how to sign in; versions are immutable.
--      api_connection_secret                        sign-in secrets, sealed by the application (AES-256-GCM, bound to
--                                                   tenant, connection, slot and row). No application grant at all:
--                                                   written and read only through definers that require
--                                                   integration.api_manage in every company of the connection.
--      api_action, api_action_version              what to send (companies, fields, path, body shape); immutable versions.
--      api_approval                                 a request and its decision, bound to a digest of the action version
--                                                   and the connection version. The decider is never the requester nor
--                                                   the version's author (a CHECK, and the policy).
--      api_run, api_run_batch                       history: who ran it, what was sent and how the receiver answered.
--                                                   A batch keeps its sealed body only until the run ends (a retry
--                                                   resends the same bytes under the same delivery id).
--  4. A bulk job kind, api_delivery_run, for Run now: reading and sending happen in the worker, never in a request.
--  5. Company retention: a company named by a live connection or action is kept (the 8990 recipe for UUID arrays).
--
-- Locks: catalogue locks for the new objects; CREATE TRIGGER on company takes SHARE ROW EXCLUSIVE for a moment;
-- inserts into access_capability and bulk_job_kind take ROW EXCLUSIVE.
DO $api_builder_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid='app.access_install_defaults(uuid,uuid)'::regprocedure;
 IF pg_catalog.md5(p.prosrc) IS DISTINCT FROM '8e7296586e656c2d5063214a2ad9e6d4'
  OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='plpgsql')
  OR NOT p.prosecdef OR p.provolatile<>'v'
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp'] THEN
  RAISE EXCEPTION 'Unexpected app.access_install_defaults(uuid,uuid) predecessor' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.access_capability c WHERE c.id LIKE 'integration.%') THEN
  RAISE EXCEPTION 'integration permissions already registered' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.bulk_job_kind k WHERE k.kind='api_delivery_run') THEN
  RAISE EXCEPTION 'api_delivery_run already registered' USING ERRCODE='55000';
 END IF;
END;
$api_builder_predecessor$;
--> statement-breakpoint
INSERT INTO public.access_capability(id,scope,supported,bindings) VALUES
 ('integration.api_view','company',true,
  '[{"owner":"app.api_builder_company_ids","operation":"read"},{"owner":"app/admin/settings/api-builder/page.tsx","operation":"page"}]'),
 ('integration.api_manage','company',true,
  '[{"owner":"app.api_builder_company_ids","operation":"write"},{"owner":"app.api_connection_secret_put","operation":"seal"},{"owner":"app.api_connection_secrets","operation":"unseal"},{"owner":"core/api-builder/run.ts","operation":"run"}]'),
 ('integration.api_approve','company',true,
  '[{"owner":"app.api_builder_company_ids","operation":"approve"},{"owner":"core/api-builder/approval.ts","operation":"decide"}]');
--> statement-breakpoint
-- 10150's body, except that System Administrators receive every permission but the three API Builder ones.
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
  SELECT t,root_group,c.id FROM public.access_capability c WHERE c.id NOT LIKE 'integration.%';
 INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
  SELECT t,hr_group,c.id FROM public.access_capability c WHERE c.id IN ('workforce.view','workforce.maintain','profile.review','support.ticket.answer');
 -- Role-derived memberships are a live view. Existing organizational-manager authority is not copied
 -- into a manager role or a new permission row; its actual owner remains the reporting graph.
 UPDATE public.access_configuration SET initialized=true,revision=gen_random_uuid(),updated_at=now() WHERE tenant_id=t;
 PERFORM app.access_assert_administrator_for(t);
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'access-configuration',t,'access-configuration.initialized','user',u,'{"defaultsCreated":true,"legacyRolesChanged":false}'::jsonb);
 RETURN true;
END;
$$;
--> statement-breakpoint
-- The companies where the signed-in person holds one API Builder permission (header, point 2). Called as
-- (SELECT app.api_builder_company_ids('integration.api_view')) it is an InitPlan: one answer per statement. Its only
-- argument is a constant naming the permission; any other permission id is refused.
CREATE FUNCTION app.api_builder_company_ids(p_capability text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH me AS MATERIALIZED (
  SELECT u.id AS user_id,u.tenant_id
  FROM public.app_user u
  WHERE p_capability IN ('integration.api_view','integration.api_manage','integration.api_approve')
   AND u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   AND app.current_agent_principal() IS NULL
   AND EXISTS(SELECT 1 FROM public.access_configuration s WHERE s.tenant_id=u.tenant_id AND s.initialized)
 ),
 permission AS MATERIALIZED (
  SELECT c.id FROM me CROSS JOIN LATERAL app.access_capability_effective(me.tenant_id) c
  WHERE c.id=p_capability AND c.scope='company' AND c.supported AND jsonb_array_length(c.bindings)>0
 ),
 allow_scope AS MATERIALIZED (
  SELECT o.company_id AS held,NULL::uuid AS granted FROM me JOIN permission p ON true
   JOIN public.access_user_override o ON o.tenant_id=me.tenant_id AND o.user_id=me.user_id AND o.capability_id=p.id
    AND o.effect='allow' AND o.retired_at IS NULL
  UNION
  SELECT m.company_id,a.company_id FROM me JOIN permission p ON true
   JOIN public.access_effective_membership m ON m.tenant_id=me.tenant_id AND m.user_id=me.user_id
   JOIN public.access_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN public.access_group_grant a ON a.group_id=g.id AND a.tenant_id=g.tenant_id AND a.capability_id=p.id AND a.retired_at IS NULL
 ),
 deny_scope AS MATERIALIZED (
  SELECT DISTINCT o.company_id AS denied FROM me JOIN permission p ON true
   JOIN public.access_user_override o ON o.tenant_id=me.tenant_id AND o.user_id=me.user_id AND o.capability_id=p.id
    AND o.effect='deny' AND o.retired_at IS NULL
 ),
 cover AS MATERIALIZED (
  SELECT k.ancestor_id AS scope,k.descendant_id AS company_id FROM me CROSS JOIN LATERAL app.access_company_closure_compute(me.tenant_id) k
  WHERE EXISTS(SELECT 1 FROM allow_scope)
  UNION ALL
  SELECT '00000000-0000-0000-0000-000000000000'::uuid,c.id FROM me JOIN public.company c ON c.tenant_id=me.tenant_id
  WHERE EXISTS(SELECT 1 FROM allow_scope)
 ),
 allowed AS (
  SELECT h.company_id FROM allow_scope s
   JOIN cover h ON h.scope=coalesce(s.held,'00000000-0000-0000-0000-000000000000'::uuid)
   JOIN cover g ON g.scope=coalesce(s.granted,'00000000-0000-0000-0000-000000000000'::uuid) AND g.company_id=h.company_id
  EXCEPT
  SELECT d.company_id FROM deny_scope x JOIN cover d ON d.scope=coalesce(x.denied,'00000000-0000-0000-0000-000000000000'::uuid)
 )
 SELECT coalesce(array_agg(DISTINCT x.company_id ORDER BY x.company_id),'{}'::uuid[]) FROM allowed x;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_builder_company_ids(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.api_builder_company_ids(text) TO ai_hr_app;
--> statement-breakpoint
CREATE TABLE public.api_connection (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
 company_ids uuid[] NOT NULL CHECK (cardinality(company_ids) BETWEEN 1 AND 500 AND array_position(company_ids,NULL) IS NULL),
 current_version_id uuid,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 archived_at timestamptz,
 CONSTRAINT api_connection_tenant_uq UNIQUE (id, tenant_id),
 CONSTRAINT api_connection_creator_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX api_connection_name_uq ON public.api_connection (tenant_id, lower(btrim(name))) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE TABLE public.api_connection_version (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 connection_id uuid NOT NULL,
 version_no integer NOT NULL CHECK (version_no >= 1),
 base_url text NOT NULL CHECK (base_url ~ '^https://' AND char_length(base_url) <= 2000),
 receiver_name text NOT NULL CHECK (char_length(btrim(receiver_name)) BETWEEN 1 AND 200),
 receiver_country text NOT NULL CHECK (receiver_country ~ '^[A-Z]{2}$'),
 purpose text NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 2000),
 sign_in_kind text NOT NULL CHECK (sign_in_kind IN ('none','fixed','basic','oauth2','custom')),
 sign_in_settings jsonb NOT NULL CHECK (jsonb_typeof(sign_in_settings) = 'object' AND pg_column_size(sign_in_settings) <= 32768),
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT api_connection_version_tenant_uq UNIQUE (id, tenant_id),
 CONSTRAINT api_connection_version_no_uq UNIQUE (connection_id, version_no),
 CONSTRAINT api_connection_version_connection_fk FOREIGN KEY (connection_id, tenant_id) REFERENCES public.api_connection(id, tenant_id),
 CONSTRAINT api_connection_version_creator_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
ALTER TABLE public.api_connection ADD CONSTRAINT api_connection_current_version_fk
 FOREIGN KEY (current_version_id, tenant_id) REFERENCES public.api_connection_version(id, tenant_id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE TABLE public.api_connection_secret (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 connection_id uuid NOT NULL,
 slot text NOT NULL CHECK (slot ~ '^(value|password|clientSecret|body|header:[0-9]{1,2})$'),
 sealed text NOT NULL CHECK (char_length(sealed) BETWEEN 1 AND 65536),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 replaced_at timestamptz,
 CONSTRAINT api_connection_secret_connection_fk FOREIGN KEY (connection_id, tenant_id) REFERENCES public.api_connection(id, tenant_id),
 CONSTRAINT api_connection_secret_creator_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX api_connection_secret_current_uq ON public.api_connection_secret (connection_id, slot) WHERE replaced_at IS NULL;
--> statement-breakpoint
CREATE TABLE public.api_action (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
 -- Every company of the current and the approved version (the service keeps it so): who may see or change the action.
 company_ids uuid[] NOT NULL CHECK (cardinality(company_ids) BETWEEN 1 AND 500 AND array_position(company_ids,NULL) IS NULL),
 record_salt text NOT NULL CHECK (record_salt ~ '^[0-9a-f]{64}$'),
 current_version_id uuid,
 approved_version_id uuid,
 approved_connection_version_id uuid,
 paused_at timestamptz,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 CONSTRAINT api_action_tenant_uq UNIQUE (id, tenant_id),
 CONSTRAINT api_action_creator_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT api_action_approved_pair CHECK ((approved_version_id IS NULL) = (approved_connection_version_id IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX api_action_name_uq ON public.api_action (tenant_id, lower(btrim(name))) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE public.api_action_version (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 action_id uuid NOT NULL,
 version_no integer NOT NULL CHECK (version_no >= 1),
 connection_id uuid NOT NULL,
 company_ids uuid[] NOT NULL CHECK (cardinality(company_ids) BETWEEN 1 AND 500 AND array_position(company_ids,NULL) IS NULL),
 dataset text NOT NULL CHECK (dataset = 'employees'),
 population text NOT NULL CHECK (population IN ('current','current_and_leavers')),
 fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) BETWEEN 1 AND 60),
 method text NOT NULL CHECK (method IN ('POST','PUT')),
 path text NOT NULL CHECK (path ~ '^/' AND char_length(path) <= 1000),
 headers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(headers) = 'array' AND jsonb_array_length(headers) <= 20),
 shape text NOT NULL CHECK (shape IN ('envelope','list')),
 batch_size integer NOT NULL CHECK (batch_size BETWEEN 1 AND 1000),
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT api_action_version_tenant_uq UNIQUE (id, tenant_id),
 CONSTRAINT api_action_version_no_uq UNIQUE (action_id, version_no),
 CONSTRAINT api_action_version_action_fk FOREIGN KEY (action_id, tenant_id) REFERENCES public.api_action(id, tenant_id),
 CONSTRAINT api_action_version_connection_fk FOREIGN KEY (connection_id, tenant_id) REFERENCES public.api_connection(id, tenant_id),
 CONSTRAINT api_action_version_creator_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
ALTER TABLE public.api_action ADD CONSTRAINT api_action_current_version_fk
 FOREIGN KEY (current_version_id, tenant_id) REFERENCES public.api_action_version(id, tenant_id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE public.api_action ADD CONSTRAINT api_action_approved_version_fk
 FOREIGN KEY (approved_version_id, tenant_id) REFERENCES public.api_action_version(id, tenant_id);
--> statement-breakpoint
ALTER TABLE public.api_action ADD CONSTRAINT api_action_approved_connection_version_fk
 FOREIGN KEY (approved_connection_version_id, tenant_id) REFERENCES public.api_connection_version(id, tenant_id);
--> statement-breakpoint
CREATE TABLE public.api_approval (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 action_id uuid NOT NULL,
 action_version_id uuid NOT NULL,
 connection_version_id uuid NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 version_author uuid NOT NULL,
 requested_by uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),
 request_note text CHECK (char_length(request_note) <= 2000),
 outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending','approved','rejected','withdrawn')),
 decided_by uuid,
 decided_at timestamptz,
 decision_note text CHECK (char_length(decision_note) <= 2000),
 CONSTRAINT api_approval_action_fk FOREIGN KEY (action_id, tenant_id) REFERENCES public.api_action(id, tenant_id),
 CONSTRAINT api_approval_action_version_fk FOREIGN KEY (action_version_id, tenant_id) REFERENCES public.api_action_version(id, tenant_id),
 CONSTRAINT api_approval_connection_version_fk FOREIGN KEY (connection_version_id, tenant_id) REFERENCES public.api_connection_version(id, tenant_id),
 CONSTRAINT api_approval_author_fk FOREIGN KEY (version_author, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT api_approval_requester_fk FOREIGN KEY (requested_by, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT api_approval_decider_fk FOREIGN KEY (decided_by, tenant_id) REFERENCES public.app_user(id, tenant_id),
 -- A second person decides: never whoever asked, never whoever wrote the version. Withdrawing is the requester's own.
 CONSTRAINT api_approval_second_person CHECK (outcome NOT IN ('approved','rejected') OR (decided_by <> requested_by AND decided_by <> version_author)),
 CONSTRAINT api_approval_withdrawn_by_requester CHECK (outcome <> 'withdrawn' OR decided_by = requested_by),
 CONSTRAINT api_approval_decided_shape CHECK ((outcome = 'pending') = (decided_by IS NULL) AND (outcome = 'pending') = (decided_at IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX api_approval_one_pending ON public.api_approval (action_id) WHERE outcome = 'pending';
--> statement-breakpoint
CREATE INDEX api_approval_action_history ON public.api_approval (action_id, requested_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX api_approval_tenant_pending ON public.api_approval (tenant_id, requested_at DESC, id DESC) WHERE outcome = 'pending';
--> statement-breakpoint
CREATE TABLE public.api_run (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 action_id uuid NOT NULL,
 action_version_id uuid NOT NULL,
 connection_version_id uuid NOT NULL,
 company_ids uuid[] NOT NULL CHECK (cardinality(company_ids) BETWEEN 1 AND 500),
 kind text NOT NULL CHECK (kind IN ('run_now','test')),
 started_by uuid NOT NULL,
 bulk_job_id uuid,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','succeeded','partial','failed')),
 records integer NOT NULL DEFAULT 0 CHECK (records >= 0),
 batches integer NOT NULL DEFAULT 0 CHECK (batches >= 0),
 accepted_batches integer NOT NULL DEFAULT 0 CHECK (accepted_batches >= 0 AND accepted_batches <= batches),
 failed_step text CHECK (failed_step IN ('access','read','token','data')),
 reason_code text CHECK (reason_code ~ '^[a-z][a-z0-9_]{1,60}$'),
 status_code integer CHECK (status_code BETWEEN 100 AND 599),
 created_at timestamptz NOT NULL DEFAULT now(),
 started_at timestamptz,
 finished_at timestamptz,
 CONSTRAINT api_run_tenant_uq UNIQUE (id, tenant_id),
 CONSTRAINT api_run_action_fk FOREIGN KEY (action_id, tenant_id) REFERENCES public.api_action(id, tenant_id),
 CONSTRAINT api_run_action_version_fk FOREIGN KEY (action_version_id, tenant_id) REFERENCES public.api_action_version(id, tenant_id),
 CONSTRAINT api_run_connection_version_fk FOREIGN KEY (connection_version_id, tenant_id) REFERENCES public.api_connection_version(id, tenant_id),
 CONSTRAINT api_run_starter_fk FOREIGN KEY (started_by, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT api_run_finished_shape CHECK ((state IN ('succeeded','partial','failed')) = (finished_at IS NOT NULL))
);
--> statement-breakpoint
-- One run at a time per action (a test is not a run of the approved version and is not limited here).
CREATE UNIQUE INDEX api_run_one_active ON public.api_run (action_id) WHERE kind = 'run_now' AND state IN ('queued','running');
--> statement-breakpoint
CREATE INDEX api_run_action_history ON public.api_run (action_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX api_run_tenant_history ON public.api_run (tenant_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE TABLE public.api_run_batch (
 run_id uuid NOT NULL,
 batch_no integer NOT NULL CHECK (batch_no >= 1),
 tenant_id uuid NOT NULL,
 delivery_id uuid NOT NULL,
 records integer NOT NULL CHECK (records >= 0),
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
 status_code integer CHECK (status_code BETWEEN 100 AND 599),
 reason_code text CHECK (reason_code ~ '^[a-z][a-z0-9_]{1,60}$'),
 sealed_body text CHECK (char_length(sealed_body) <= 8000000),
 sealed_until timestamptz,
 sent_at timestamptz,
 PRIMARY KEY (run_id, batch_no),
 CONSTRAINT api_run_batch_delivery_uq UNIQUE (delivery_id),
 CONSTRAINT api_run_batch_run_fk FOREIGN KEY (run_id, tenant_id) REFERENCES public.api_run(id, tenant_id),
 CONSTRAINT api_run_batch_body_shape CHECK ((sealed_body IS NULL) = (sealed_until IS NULL))
);
--> statement-breakpoint
CREATE INDEX api_run_batch_sealed_due ON public.api_run_batch (sealed_until) WHERE sealed_body IS NOT NULL;
--> statement-breakpoint
-- deploy/bootstrap-db.sql gives every new table all four rights by default privilege; take them away first, then grant
-- exactly what the application does (the 0313/0722 recipe). Nothing here is deleted by the application.
REVOKE ALL ON public.api_connection, public.api_connection_version, public.api_connection_secret, public.api_action,
 public.api_action_version, public.api_approval, public.api_run, public.api_run_batch FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.api_connection, public.api_action, public.api_approval, public.api_run, public.api_run_batch TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.api_connection_version, public.api_action_version TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.api_connection ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_connection_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_connection_secret ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_action ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_action_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_approval ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.api_run_batch ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Connections. Read: view in every company. Write: manage in every company, before and after the change, as a person.
CREATE POLICY api_connection_read ON public.api_connection FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view')));
--> statement-breakpoint
CREATE POLICY api_connection_insert ON public.api_connection FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND created_by = (SELECT app.current_user_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')));
--> statement-breakpoint
CREATE POLICY api_connection_update ON public.api_connection FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')));
--> statement-breakpoint
-- A version is read and added through its connection's own rules (the subquery is itself under them).
CREATE POLICY api_connection_version_read ON public.api_connection_version FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_connection c WHERE c.id = api_connection_version.connection_id));
--> statement-breakpoint
CREATE POLICY api_connection_version_insert ON public.api_connection_version FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND created_by = (SELECT app.current_user_id())
  AND EXISTS (SELECT 1 FROM public.api_connection c WHERE c.id = api_connection_version.connection_id
   AND c.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))));
--> statement-breakpoint
CREATE POLICY api_action_read ON public.api_action FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view')));
--> statement-breakpoint
CREATE POLICY api_action_insert ON public.api_action FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND created_by = (SELECT app.current_user_id()) AND approved_version_id IS NULL
  AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')));
--> statement-breakpoint
-- A manager changes an action; an approver may only move its approved pair (the service sets nothing else then).
CREATE POLICY api_action_update ON public.api_action FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND (company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))
   OR company_ids <@ (SELECT app.api_builder_company_ids('integration.api_approve'))))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND (company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))
   OR company_ids <@ (SELECT app.api_builder_company_ids('integration.api_approve'))));
--> statement-breakpoint
CREATE POLICY api_action_version_read ON public.api_action_version FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_action_version.action_id));
--> statement-breakpoint
CREATE POLICY api_action_version_insert ON public.api_action_version FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND created_by = (SELECT app.current_user_id())
  AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))
  AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_action_version.action_id
   AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))
  AND EXISTS (SELECT 1 FROM public.api_connection c WHERE c.id = api_action_version.connection_id AND c.archived_at IS NULL
   AND c.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))));
--> statement-breakpoint
CREATE POLICY api_approval_read ON public.api_approval FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id));
--> statement-breakpoint
CREATE POLICY api_approval_insert ON public.api_approval FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND requested_by = (SELECT app.current_user_id()) AND outcome = 'pending'
  AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id
   AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))));
--> statement-breakpoint
-- Deciding: an approver in every company of the action, never the requester or the author (also a CHECK). Withdrawing:
-- the requester, still a manager.
CREATE POLICY api_approval_decide ON public.api_approval FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND outcome = 'pending')
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND decided_by = (SELECT app.current_user_id()) AND (
  (outcome IN ('approved','rejected') AND requested_by <> (SELECT app.current_user_id()) AND version_author <> (SELECT app.current_user_id())
   AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id
    AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_approve'))))
  OR (outcome = 'withdrawn' AND requested_by = (SELECT app.current_user_id())
   AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id
    AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))))));
--> statement-breakpoint
CREATE POLICY api_run_read ON public.api_run FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view')));
--> statement-breakpoint
-- Runs are started and recorded by managers in every company of the run (Run now's worker runs as its starter).
CREATE POLICY api_run_insert ON public.api_run FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND started_by = (SELECT app.current_user_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')));
--> statement-breakpoint
-- A run is recorded by its starter's worker; any manager of every company of the run may close one left abandoned.
CREATE POLICY api_run_update ON public.api_run FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')));
--> statement-breakpoint
CREATE POLICY api_run_batch_read ON public.api_run_batch FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_run r WHERE r.id = api_run_batch.run_id));
--> statement-breakpoint
CREATE POLICY api_run_batch_write ON public.api_run_batch FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_run r WHERE r.id = api_run_batch.run_id
  AND r.started_by = (SELECT app.current_user_id()) AND r.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))));
--> statement-breakpoint
CREATE POLICY api_run_batch_update ON public.api_run_batch FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_run r WHERE r.id = api_run_batch.run_id
  AND r.started_by = (SELECT app.current_user_id()) AND r.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_connection
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_connection_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_action
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_action_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_run
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.api_run_batch
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
-- Every listed company belongs to the row's own tenant (a UUID array cannot carry a foreign key).
CREATE FUNCTION app.api_builder_companies_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (SELECT count(DISTINCT x) FROM unnest(NEW.company_ids) x) <> cardinality(NEW.company_ids)
  OR EXISTS(SELECT 1 FROM unnest(NEW.company_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=x AND c.tenant_id=NEW.tenant_id)) THEN
  RAISE EXCEPTION 'API Builder companies must be distinct companies of the tenant' USING ERRCODE='23503';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_builder_companies_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER api_builder_companies_guard BEFORE INSERT OR UPDATE OF company_ids, tenant_id ON public.api_connection
 FOR EACH ROW EXECUTE FUNCTION app.api_builder_companies_guard();
--> statement-breakpoint
CREATE TRIGGER api_builder_companies_guard BEFORE INSERT OR UPDATE OF company_ids, tenant_id ON public.api_action
 FOR EACH ROW EXECUTE FUNCTION app.api_builder_companies_guard();
--> statement-breakpoint
CREATE TRIGGER api_builder_companies_guard BEFORE INSERT ON public.api_action_version
 FOR EACH ROW EXECUTE FUNCTION app.api_builder_companies_guard();
--> statement-breakpoint
CREATE TRIGGER api_builder_companies_guard BEFORE INSERT ON public.api_run
 FOR EACH ROW EXECUTE FUNCTION app.api_builder_companies_guard();
--> statement-breakpoint
-- Seal a sign-in secret (header, point 3). The caller passes the row id it sealed under (the id is in the AAD); the
-- previous secret of the slot is marked replaced, never overwritten. Manage in every company of the connection.
CREATE FUNCTION app.api_connection_secret_put(p_connection uuid,p_id uuid,p_slot text,p_sealed text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE conn public.api_connection%ROWTYPE;
BEGIN
 IF app.current_agent_principal() IS NOT NULL OR app.principal_snapshot_current() IS NOT TRUE THEN
  RAISE EXCEPTION 'API Builder secrets are a person''s change' USING ERRCODE='42501';
 END IF;
 SELECT * INTO conn FROM public.api_connection c WHERE c.id=p_connection AND c.tenant_id=app.current_tenant_id() AND c.archived_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT conn.company_ids <@ app.api_builder_company_ids('integration.api_manage') THEN
  RAISE EXCEPTION 'Connection not found' USING ERRCODE='42501';
 END IF;
 UPDATE public.api_connection_secret s SET replaced_at=now() WHERE s.connection_id=p_connection AND s.slot=p_slot AND s.replaced_at IS NULL;
 INSERT INTO public.api_connection_secret(id,tenant_id,connection_id,slot,sealed,created_by)
 VALUES(p_id,conn.tenant_id,p_connection,p_slot,p_sealed,app.current_user_id());
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_connection_secret_put(uuid,uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.api_connection_secret_put(uuid,uuid,text,text) TO ai_hr_app;
--> statement-breakpoint
-- The current sealed secrets of a connection, for sending (Test token, Send test, a run). Manage in every company.
CREATE FUNCTION app.api_connection_secrets(p_connection uuid) RETURNS TABLE(id uuid,slot text,sealed text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.slot,s.sealed FROM public.api_connection c JOIN public.api_connection_secret s ON s.connection_id=c.id AND s.tenant_id=c.tenant_id
 WHERE c.id=p_connection AND c.tenant_id=app.current_tenant_id() AND s.replaced_at IS NULL
  AND app.current_agent_principal() IS NULL AND app.principal_snapshot_current() IS TRUE
  AND c.company_ids <@ app.api_builder_company_ids('integration.api_manage')
 ORDER BY s.slot;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_connection_secrets(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.api_connection_secrets(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Which slots are set and when (never the value), for anyone who may see the connection.
CREATE FUNCTION app.api_connection_secret_slots(p_connection uuid) RETURNS TABLE(slot text,set_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.slot,s.created_at FROM public.api_connection c JOIN public.api_connection_secret s ON s.connection_id=c.id AND s.tenant_id=c.tenant_id
 WHERE c.id=p_connection AND c.tenant_id=app.current_tenant_id() AND s.replaced_at IS NULL
  AND c.company_ids <@ app.api_builder_company_ids('integration.api_view')
 ORDER BY s.slot;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_connection_secret_slots(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.api_connection_secret_slots(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Company retention (header, point 5): the panel's in-use answer and the delete guard.
CREATE FUNCTION app.api_builder_company_in_use(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.is_admin_for(p_company) AND (
  EXISTS(SELECT 1 FROM public.api_connection c WHERE c.tenant_id=app.current_tenant_id() AND c.archived_at IS NULL AND p_company=ANY(c.company_ids))
  OR EXISTS(SELECT 1 FROM public.api_action a WHERE a.tenant_id=app.current_tenant_id() AND a.deleted_at IS NULL AND p_company=ANY(a.company_ids)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_builder_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.api_builder_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.api_builder_company_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.api_connection c WHERE c.tenant_id=OLD.tenant_id AND c.archived_at IS NULL AND OLD.id=ANY(c.company_ids))
  OR EXISTS(SELECT 1 FROM public.api_action a WHERE a.tenant_id=OLD.tenant_id AND a.deleted_at IS NULL AND OLD.id=ANY(a.company_ids)) THEN
  RAISE EXCEPTION 'Company is retained by an API Builder connection or action' USING ERRCODE='23503';
 END IF;
 RETURN OLD;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.api_builder_company_delete_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER api_builder_company_delete_guard BEFORE DELETE ON public.company
 FOR EACH ROW EXECUTE FUNCTION app.api_builder_company_delete_guard();
--> statement-breakpoint
-- Run now (header, point 4). One job per run; the run row itself keeps one active run per action.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('api_delivery_run',NULL,'none','{"runId":"string"}'::jsonb,1024,false);
