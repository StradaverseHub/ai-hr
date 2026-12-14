-- Board 0015f666 — Organisation & route: an editable cycle timeline (docs/adr/2026-12-08-reward-cycle-timeline.md).
-- Applies as the restricted ai_hr_owner. Builds on 7960 (cycle settings, company route dates), 8270 (the settings
-- check) and 8870 (the Companies grid). Renumbered from 8580 on 10 December 2026 (owner decision of 8 December 2026);
-- its restated bodies are unchanged on main 897b778ff8.
--  1. reward_calendar gains nullable planned start dates per step (bu_start .. payroll_start): a company's own start,
--     NULL = the cycle's start (settings.start), else the previous step's due date. No existing row is written.
--  2. reward_cycle_timeline_item: the cycle's own activities and milestones, and the display name and place of the six
--     approval steps (their dates stay owned by reward_cycle_setting / reward_calendar). RLS on, no policy, no
--     application privilege: definers only (the 7630 pattern). At most 200 live items per cycle.
--  3. The step-to-step order no longer blocks a save (it is shown as a warning): app.reward_cycle_setting_valid (the
--     reward_cycle_setting CHECK), app.reward_cycle_setting_save and app.reward_route_company_due_save keep every date
--     present, start on or before end, the PIP / ER date before the Company CEO date and the resubmission date after it.
--  4. Definers: item save, delete (never an approval step), reorder (the steps keep their route order), mark done, copy
--     from last year, the read for the page / Cycle readiness and the viewer's reminders (Home).
--> statement-breakpoint
ALTER TABLE public.reward_calendar ADD COLUMN bu_start date, ADD COLUMN bg_start date, ADD COLUMN gr_start date,
 ADD COLUMN ctro_start date, ADD COLUMN ec_start date, ADD COLUMN payroll_start date;
--> statement-breakpoint
CREATE TABLE public.reward_cycle_timeline_item(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('step','activity','milestone')),
 step_key text CHECK(step_key IN('bu','bg','gr','ctro','ec','payroll')),
 name text CHECK(name IS NULL OR (name=btrim(name) AND char_length(name) BETWEEN 1 AND 120)),
 owner_role text CHECK(owner_role IN('bu','bg','gr','ctro','ec','pbp','payroll')),
 start_on date,
 end_on date,
 applies jsonb NOT NULL DEFAULT '{"all":true}'::jsonb CHECK(jsonb_typeof(applies)='object' AND octet_length(applies::text)<=4096),
 note text CHECK(note IS NULL OR char_length(note)<=500),
 position integer NOT NULL CHECK(position BETWEEN 0 AND 1000000),
 done_at timestamp with time zone,
 done_by uuid REFERENCES public.app_user(id),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 deleted_at timestamp with time zone,
 created_by uuid NOT NULL REFERENCES public.app_user(id),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 updated_by uuid NOT NULL REFERENCES public.app_user(id),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 CHECK((kind='step')=(step_key IS NOT NULL)),
 CHECK(kind='step' OR name IS NOT NULL),
 CHECK(kind<>'step' OR (deleted_at IS NULL AND start_on IS NULL AND end_on IS NULL AND done_at IS NULL)),
 CHECK(kind<>'activity' OR (start_on IS NOT NULL AND end_on IS NOT NULL AND start_on<=end_on)),
 CHECK(kind<>'milestone' OR (start_on IS NOT NULL AND end_on=start_on))
);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_cycle_timeline_item_step ON public.reward_cycle_timeline_item(tenant_id,cycle_id,step_key) WHERE kind='step';
--> statement-breakpoint
CREATE INDEX reward_cycle_timeline_item_cycle ON public.reward_cycle_timeline_item(tenant_id,cycle_id,position) WHERE deleted_at IS NULL;
--> statement-breakpoint
ALTER TABLE public.reward_cycle_timeline_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_cycle_timeline_item FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 3a. 8270 body with the marked 0015f666 changes: the step-to-step order is a warning (removed here); an optional
--     `start` object (a date or null per step) whose dates are on or before that step's due date.
CREATE OR REPLACE FUNCTION app.reward_cycle_setting_valid(s jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_typeof(s)='object' AND jsonb_typeof(s->'due')='object'
  AND (SELECT bool_and(coalesce(s->>k ~ '^\d{4}-\d{2}-\d{2}$',false)) FROM unnest(ARRAY['joinedBefore','confirmedBy','confirmationPayChangeFrom','blockedFrom','blockedTo',
   'offcycleBlockedFrom','offcycleBlockedTo','performanceYearFrom','performanceYearTo','snapshotDate','caseDecisionBy']) k)
  AND (SELECT bool_and(coalesce(s->'due'->>k ~ '^\d{4}-\d{2}-\d{2}$',false)) FROM unnest(ARRAY['bu','bg','gr','ctro','ec','payroll']) k)
  AND (s->'due'->'returned' IS NULL OR jsonb_typeof(s->'due'->'returned')='null' OR coalesce(s->'due'->>'returned' ~ '^\d{4}-\d{2}-\d{2}$',false))
  AND s->>'blockedFrom'<=s->>'blockedTo' AND s->>'offcycleBlockedFrom'<=s->>'offcycleBlockedTo' AND s->>'performanceYearFrom'<=s->>'performanceYearTo'
  -- 0015f666: no step-to-step order (a warning on the timeline).
  AND (s->'due'->>'returned' IS NULL OR s->'due'->>'returned'>s->'due'->>'bu')
  AND s->>'caseDecisionBy'<s->'due'->>'bu'
  AND coalesce(s->>'offcycleEcGrade' ~ '^\d{1,2}$',false)
  AND (s->'windowOpens' IS NULL OR jsonb_typeof(s->'windowOpens')='null'
   OR (coalesce(s->>'windowOpens' ~ '^\d{4}-\d{2}-\d{2}$',false) AND s->>'windowOpens'<s->'due'->>'bu'))
  AND coalesce(s->>'snapshotDate' ~ '^\d{4}-12-31$',false)
  -- 0015f666: each step's planned start, optional, on or before its due date.
  AND (s->'start' IS NULL OR jsonb_typeof(s->'start')='null' OR (jsonb_typeof(s->'start')='object'
   AND NOT EXISTS(SELECT 1 FROM jsonb_each(s->'start') e WHERE e.key NOT IN('bu','bg','gr','ctro','ec','payroll')
    OR (jsonb_typeof(e.value)<>'null' AND (jsonb_typeof(e.value)<>'string' OR NOT (e.value#>>'{}') ~ '^\d{4}-\d{2}-\d{2}$' OR (e.value#>>'{}')>s->'due'->>e.key)))))
$$;
--> statement-breakpoint
-- 3b. 7960 body with the marked 0015f666 change: a company's dates need not be in step order (a warning); the
--     resubmission and PIP / ER rules stay.
CREATE OR REPLACE FUNCTION app.reward_cycle_setting_save(p_cycle uuid,p_expected integer,p_settings jsonb,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); cur_rev integer; prev jsonb; is_first boolean; s jsonb:=p_settings; d jsonb; od jsonb; units jsonb; calendars integer:=0; n integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_settings IS NULL OR NOT coalesce(app.reward_cycle_setting_valid(p_settings),false) THEN RAISE EXCEPTION 'invalid-settings' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT x.revision,x.settings INTO cur_rev,prev FROM public.reward_cycle_setting x WHERE x.tenant_id=t AND x.cycle_id=p_cycle FOR UPDATE;
 IF coalesce(cur_rev,0)<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 is_first:=prev IS NULL; d:=s->'due'; od:=coalesce(prev->'due','{}'::jsonb);
 INSERT INTO public.reward_calendar(tenant_id,cycle_id,company_id,bu_due,returned_due,bg_due,gr_due,ctro_due,ec_due,payroll_due,case_due,updated_by)
 SELECT DISTINCT t,p_cycle,u.company_id,(d->>'bu')::date,(d->>'returned')::date,(d->>'bg')::date,(d->>'gr')::date,(d->>'ctro')::date,(d->>'ec')::date,(d->>'payroll')::date,(s->>'caseDecisionBy')::date,actor
 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
  AND NOT EXISTS(SELECT 1 FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle AND k.company_id=u.company_id);
 GET DIAGNOSTICS n=ROW_COUNT; calendars:=n;
 WITH nv AS (SELECT k.id,
   CASE WHEN is_first OR k.bu_due IS NULL OR k.bu_due=(od->>'bu')::date THEN (d->>'bu')::date ELSE k.bu_due END AS bu,
   CASE WHEN is_first OR k.returned_due IS NULL OR k.returned_due=(od->>'returned')::date THEN (d->>'returned')::date ELSE k.returned_due END AS returned,
   CASE WHEN is_first OR k.bg_due IS NULL OR k.bg_due=(od->>'bg')::date THEN (d->>'bg')::date ELSE k.bg_due END AS bg,
   CASE WHEN is_first OR k.gr_due IS NULL OR k.gr_due=(od->>'gr')::date THEN (d->>'gr')::date ELSE k.gr_due END AS gr,
   CASE WHEN is_first OR k.ctro_due IS NULL OR k.ctro_due=(od->>'ctro')::date THEN (d->>'ctro')::date ELSE k.ctro_due END AS ctro,
   CASE WHEN is_first OR k.ec_due IS NULL OR k.ec_due=(od->>'ec')::date THEN (d->>'ec')::date ELSE k.ec_due END AS ec,
   CASE WHEN is_first OR k.payroll_due IS NULL OR k.payroll_due=(od->>'payroll')::date THEN (d->>'payroll')::date ELSE k.payroll_due END AS payroll,
   CASE WHEN is_first OR k.case_due IS NULL OR k.case_due=(prev->>'caseDecisionBy')::date THEN (s->>'caseDecisionBy')::date ELSE k.case_due END AS case_due
   FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle
    AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=k.company_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')))
 UPDATE public.reward_calendar k SET bu_due=nv.bu,returned_due=nv.returned,bg_due=nv.bg,gr_due=nv.gr,ctro_due=nv.ctro,ec_due=nv.ec,payroll_due=nv.payroll,case_due=nv.case_due,
  revision=k.revision+1,updated_by=actor,updated_at=now()
 FROM nv WHERE k.id=nv.id AND (k.bu_due,k.returned_due,k.bg_due,k.gr_due,k.ctro_due,k.ec_due,k.payroll_due,k.case_due) IS DISTINCT FROM (nv.bu,nv.returned,nv.bg,nv.gr,nv.ctro,nv.ec,nv.payroll,nv.case_due);
 GET DIAGNOSTICS n=ROW_COUNT; calendars:=calendars+n;
 -- 0015f666: every date present and the resubmission after the Company CEO date; the step order is a warning only.
 IF EXISTS(SELECT 1 FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle
   AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=k.company_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))
   AND NOT coalesce(k.bu_due IS NOT NULL AND k.bg_due IS NOT NULL AND k.gr_due IS NOT NULL AND k.ctro_due IS NOT NULL AND k.ec_due IS NOT NULL AND k.payroll_due IS NOT NULL
    AND (k.returned_due IS NULL OR k.returned_due>k.bu_due),false)) THEN
  RAISE EXCEPTION 'company-route-order' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle AND k.case_due IS NOT NULL AND k.bu_due IS NOT NULL AND k.case_due>=k.bu_due
   AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=k.company_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))) THEN
  RAISE EXCEPTION 'company-case-after-bu' USING ERRCODE='23514'; END IF;
 WITH np AS (SELECT u.id,u.company_id,u.status,u.policy AS before,
   u.policy||jsonb_build_object('joinedBefore',s->>'joinedBefore','confirmedBy',s->>'confirmedBy','blockedFrom',s->>'blockedFrom','blockedTo',s->>'blockedTo')
    ||CASE WHEN u.policy ? 'confirmationPayChangeFrom' OR s->>'confirmationPayChangeFrom'<>s->>'blockedFrom' THEN jsonb_build_object('confirmationPayChangeFrom',s->>'confirmationPayChangeFrom') ELSE '{}'::jsonb END
    ||CASE WHEN u.policy ? 'performanceYearFrom' OR u.policy ? 'performanceYearTo' OR s->>'performanceYearFrom'<>(u.policy->>'year')||'-01-01' OR s->>'performanceYearTo'<>(u.policy->>'year')||'-12-31'
     THEN jsonb_build_object('performanceYearFrom',s->>'performanceYearFrom','performanceYearTo',s->>'performanceYearTo') ELSE '{}'::jsonb END AS after
   FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec') FOR UPDATE OF u),
 changed AS (UPDATE public.reward_unit u SET policy=np.after,revision=u.revision+1,updated_at=now() FROM np WHERE u.id=np.id AND np.after IS DISTINCT FROM np.before
   RETURNING u.id,u.company_id,u.status)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',changed.id,'companyId',changed.company_id,'company',c.legal_name,'stage',changed.status) ORDER BY c.legal_name,changed.id),'[]'::jsonb) INTO units
 FROM changed LEFT JOIN public.company c ON c.id=changed.company_id AND c.tenant_id=t;
 INSERT INTO public.reward_cycle_setting(tenant_id,cycle_id,settings,revision,updated_by) VALUES(t,p_cycle,s,1,actor)
 ON CONFLICT(tenant_id,cycle_id) DO UPDATE SET settings=EXCLUDED.settings,revision=public.reward_cycle_setting.revision+1,updated_by=EXCLUDED.updated_by,updated_at=now();
 RETURN jsonb_build_object('revision',coalesce(cur_rev,0)+1,'previous',prev,'units',units,'calendars',calendars);
END $$;
--> statement-breakpoint
-- 3c. 7960 body with the marked 0015f666 changes: no step order; an optional p_due->'start' object (a date or null per
--     step, on or before that step's due date) saved as the company's own planned starts.
CREATE OR REPLACE FUNCTION app.reward_route_company_due_save(p_cycle uuid,p_company uuid,p_expected integer,p_due jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); k public.reward_calendar%ROWTYPE; label text; saved public.reward_calendar%ROWTYPE; st jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_due)<>'object' OR NOT (SELECT bool_and(coalesce(p_due->>x ~ '^\d{4}-\d{2}-\d{2}$',false)) FROM unnest(ARRAY['bu','bg','gr','ctro','ec','payroll']) x) THEN
  RAISE EXCEPTION 'route-order' USING ERRCODE='23514'; END IF;
 st:=CASE WHEN jsonb_typeof(p_due->'start')='object' THEN p_due->'start' ELSE '{}'::jsonb END;
 IF EXISTS(SELECT 1 FROM jsonb_each(st) e WHERE e.key NOT IN('bu','bg','gr','ctro','ec','payroll')
   OR (jsonb_typeof(e.value)<>'null' AND (jsonb_typeof(e.value)<>'string' OR NOT (e.value#>>'{}') ~ '^\d{4}-\d{2}-\d{2}$' OR (e.value#>>'{}')>p_due->>e.key))) THEN
  RAISE EXCEPTION 'start-after-end' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT c.legal_name INTO label FROM public.company c WHERE c.id=p_company AND c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'));
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid-company' USING ERRCODE='22023'; END IF;
 SELECT * INTO k FROM public.reward_calendar x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.company_id=p_company FOR UPDATE;
 IF coalesce(k.revision,0)<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 IF (k.returned_due IS NOT NULL AND k.returned_due<=(p_due->>'bu')::date) OR (k.case_due IS NOT NULL AND k.case_due>=(p_due->>'bu')::date) THEN
  RAISE EXCEPTION 'company-case-after-bu' USING ERRCODE='23514'; END IF;
 IF k.id IS NULL THEN
  INSERT INTO public.reward_calendar(tenant_id,cycle_id,company_id,bu_due,bg_due,gr_due,ctro_due,ec_due,payroll_due,
   bu_start,bg_start,gr_start,ctro_start,ec_start,payroll_start,updated_by)
  VALUES(t,p_cycle,p_company,(p_due->>'bu')::date,(p_due->>'bg')::date,(p_due->>'gr')::date,(p_due->>'ctro')::date,(p_due->>'ec')::date,(p_due->>'payroll')::date,
   (st->>'bu')::date,(st->>'bg')::date,(st->>'gr')::date,(st->>'ctro')::date,(st->>'ec')::date,(st->>'payroll')::date,actor) RETURNING * INTO saved;
 ELSE
  UPDATE public.reward_calendar x SET bu_due=(p_due->>'bu')::date,bg_due=(p_due->>'bg')::date,gr_due=(p_due->>'gr')::date,ctro_due=(p_due->>'ctro')::date,
   ec_due=(p_due->>'ec')::date,payroll_due=(p_due->>'payroll')::date,
   -- 0015f666: a start not sent is kept.
   bu_start=CASE WHEN st ? 'bu' THEN (st->>'bu')::date ELSE x.bu_start END,bg_start=CASE WHEN st ? 'bg' THEN (st->>'bg')::date ELSE x.bg_start END,
   gr_start=CASE WHEN st ? 'gr' THEN (st->>'gr')::date ELSE x.gr_start END,ctro_start=CASE WHEN st ? 'ctro' THEN (st->>'ctro')::date ELSE x.ctro_start END,
   ec_start=CASE WHEN st ? 'ec' THEN (st->>'ec')::date ELSE x.ec_start END,payroll_start=CASE WHEN st ? 'payroll' THEN (st->>'payroll')::date ELSE x.payroll_start END,
   revision=x.revision+1,updated_by=actor,updated_at=now() WHERE x.id=k.id RETURNING * INTO saved;
 END IF;
 RETURN jsonb_build_object('label',label,'revision',saved.revision,
  'before',CASE WHEN k.id IS NULL THEN NULL ELSE jsonb_build_object('bu',k.bu_due,'bg',k.bg_due,'gr',k.gr_due,'ctro',k.ctro_due,'ec',k.ec_due,'payroll',k.payroll_due,
   'bu_start',k.bu_start,'bg_start',k.bg_start,'gr_start',k.gr_start,'ctro_start',k.ctro_start,'ec_start',k.ec_start,'payroll_start',k.payroll_start) END,
  'after',jsonb_build_object('bu',saved.bu_due,'bg',saved.bg_due,'gr',saved.gr_due,'ctro',saved.ctro_due,'ec',saved.ec_due,'payroll',saved.payroll_due,
   'bu_start',saved.bu_start,'bg_start',saved.bg_start,'gr_start',saved.gr_start,'ctro_start',saved.ctro_start,'ec_start',saved.ec_start,'payroll_start',saved.payroll_start));
END $$;
--> statement-breakpoint
-- 4a. One item's fields as the change log shows them.
CREATE FUNCTION app.reward_timeline_item_json(i public.reward_cycle_timeline_item) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('id',i.id,'kind',i.kind,'stepKey',i.step_key,'name',i.name,'ownerRole',i.owner_role,'start',i.start_on,'end',i.end_on,'applies',i.applies,
  'note',i.note,'position',i.position,'doneAt',i.done_at,'revision',i.revision)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_item_json(public.reward_cycle_timeline_item) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 4b. Who an item applies to: {"all":true}, {"units":[...]} (Business Units of the tenant) or {"companies":[...]}
--     (companies of the tenant), at most 100 ids. NULL when not valid.
CREATE FUNCTION app.reward_timeline_applies(p jsonb) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE
  WHEN p IS NULL OR p='{"all":true}'::jsonb THEN '{"all":true}'::jsonb
  WHEN jsonb_typeof(p)='object' AND (SELECT count(*) FROM jsonb_object_keys(p))=1 AND jsonb_typeof(p->'units')='array' AND jsonb_array_length(p->'units') BETWEEN 1 AND 100
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'units') x WHERE x !~ '^[0-9a-fA-F-]{36}$'
    OR NOT EXISTS(SELECT 1 FROM public.business_unit b WHERE b.id=x::uuid AND b.tenant_id=app.current_tenant_id()))
   THEN jsonb_build_object('units',(SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(p->'units') x))
  WHEN jsonb_typeof(p)='object' AND (SELECT count(*) FROM jsonb_object_keys(p))=1 AND jsonb_typeof(p->'companies')='array' AND jsonb_array_length(p->'companies') BETWEEN 1 AND 100
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'companies') x WHERE x !~ '^[0-9a-fA-F-]{36}$'
    OR NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=x::uuid AND c.tenant_id=app.current_tenant_id()))
   THEN jsonb_build_object('companies',(SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(p->'companies') x))
 END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_applies(jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 4c. Add an activity or milestone (p_id NULL, p_expected 0), change one, or rename an approval step (kind step with
--     its stepKey; only the name). Group Rewards configuration authority, serialised per cycle, expected revision.
--     Returns the item before and after for the change log.
CREATE FUNCTION app.reward_timeline_item_save(p_cycle uuid,p_id uuid,p_expected integer,p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); cur public.reward_cycle_timeline_item%ROWTYPE; saved public.reward_cycle_timeline_item%ROWTYPE;
 kind text:=p_item->>'kind'; nm text:=nullif(btrim(coalesce(p_item->>'name','')),''); role text:=nullif(p_item->>'ownerRole',''); s date; e date; ap jsonb; nt text:=nullif(btrim(coalesce(p_item->>'note','')),'');
 step text:=p_item->>'stepKey'; pos integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_item)<>'object' OR kind IS NULL OR kind NOT IN('step','activity','milestone') THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 IF kind='step' THEN
  IF step IS NULL OR step NOT IN('bu','bg','gr','ctro','ec','payroll') OR (nm IS NOT NULL AND char_length(nm)>120) THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END IF;
  SELECT * INTO cur FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.kind='step' AND x.step_key=step FOR UPDATE;
  IF coalesce(cur.revision,0)<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
  IF cur.id IS NULL THEN
   INSERT INTO public.reward_cycle_timeline_item(tenant_id,cycle_id,kind,step_key,name,position,created_by,updated_by)
   VALUES(t,p_cycle,'step',step,nm,(array_position(ARRAY['bu','bg','gr','ctro','ec','payroll'],step))*1000,actor,actor) RETURNING * INTO saved;
  ELSE
   UPDATE public.reward_cycle_timeline_item x SET name=nm,revision=x.revision+1,updated_by=actor,updated_at=now() WHERE x.id=cur.id RETURNING * INTO saved;
  END IF;
 ELSE
  BEGIN s:=(p_item->>'start')::date; e:=coalesce((p_item->>'end')::date,s); EXCEPTION WHEN others THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END;
  IF kind='milestone' THEN e:=s; END IF;
  ap:=app.reward_timeline_applies(p_item->'applies');
  IF nm IS NULL OR char_length(nm)>120 OR s IS NULL OR e IS NULL OR e<s OR ap IS NULL OR (role IS NOT NULL AND role NOT IN('bu','bg','gr','ctro','ec','pbp','payroll'))
   OR (nt IS NOT NULL AND char_length(nt)>500) THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END IF;
  IF p_id IS NULL THEN
   IF coalesce(p_expected,-1)<>0 THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
   IF (SELECT count(*) FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL AND x.kind<>'step')>=200 THEN
    RAISE EXCEPTION 'too-many-items' USING ERRCODE='22023'; END IF;
   pos:=CASE WHEN coalesce(p_item->>'position','') ~ '^\d{1,7}$' THEN (p_item->>'position')::integer END;
   IF pos IS NULL OR pos>1000000 THEN
    pos:=least(1000000,greatest(6000,coalesce((SELECT max(x.position) FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL),0))+10);
   END IF;
   INSERT INTO public.reward_cycle_timeline_item(tenant_id,cycle_id,kind,name,owner_role,start_on,end_on,applies,note,position,created_by,updated_by)
   VALUES(t,p_cycle,kind,nm,role,s,e,ap,nt,pos,actor,actor) RETURNING * INTO saved;
  ELSE
   SELECT * INTO cur FROM public.reward_cycle_timeline_item x WHERE x.id=p_id AND x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL AND x.kind<>'step' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END IF;
   IF cur.revision<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
   UPDATE public.reward_cycle_timeline_item x SET kind=p_item->>'kind',name=nm,owner_role=role,start_on=s,end_on=e,applies=ap,note=nt,
    revision=x.revision+1,updated_by=actor,updated_at=now() WHERE x.id=cur.id RETURNING * INTO saved;
  END IF;
 END IF;
 RETURN jsonb_build_object('before',CASE WHEN cur.id IS NULL THEN NULL ELSE app.reward_timeline_item_json(cur) END,'after',app.reward_timeline_item_json(saved));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_item_save(uuid,uuid,integer,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_item_save(uuid,uuid,integer,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- 4d. Delete an added item (kept as history: deleted_at). An approval step is never deleted.
CREATE FUNCTION app.reward_timeline_item_delete(p_cycle uuid,p_id uuid,p_expected integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); cur public.reward_cycle_timeline_item%ROWTYPE;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO cur FROM public.reward_cycle_timeline_item x WHERE x.id=p_id AND x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END IF;
 IF cur.kind='step' THEN RAISE EXCEPTION 'step-fixed' USING ERRCODE='22023'; END IF;
 IF cur.revision<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 UPDATE public.reward_cycle_timeline_item x SET deleted_at=now(),revision=x.revision+1,updated_by=actor,updated_at=now() WHERE x.id=cur.id;
 RETURN jsonb_build_object('before',app.reward_timeline_item_json(cur),'after',NULL);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_item_delete(uuid,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_item_delete(uuid,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- 4e. Mark an activity or milestone done (or not done again).
CREATE FUNCTION app.reward_timeline_item_done(p_cycle uuid,p_id uuid,p_expected integer,p_done boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); cur public.reward_cycle_timeline_item%ROWTYPE; saved public.reward_cycle_timeline_item%ROWTYPE;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO cur FROM public.reward_cycle_timeline_item x WHERE x.id=p_id AND x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL AND x.kind<>'step' FOR UPDATE;
 IF NOT FOUND OR p_done IS NULL THEN RAISE EXCEPTION 'invalid-item' USING ERRCODE='22023'; END IF;
 IF cur.revision<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 UPDATE public.reward_cycle_timeline_item x SET done_at=CASE WHEN p_done THEN now() END,done_by=CASE WHEN p_done THEN actor END,
  revision=x.revision+1,updated_by=actor,updated_at=now() WHERE x.id=cur.id RETURNING * INTO saved;
 RETURN jsonb_build_object('before',app.reward_timeline_item_json(cur),'after',app.reward_timeline_item_json(saved));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_item_done(uuid,uuid,integer,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_item_done(uuid,uuid,integer,boolean) TO ai_hr_app;
--> statement-breakpoint
-- 4f. The order of the whole timeline: every live item (its id) and every approval step ('step:bu' .. 'step:payroll')
--     exactly once, the steps in route order. Positions are rewritten in one statement (10, 20, ...).
CREATE FUNCTION app.reward_timeline_item_reorder(p_cycle uuid,p_order jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); n integer; stepped integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_order)<>'array' OR jsonb_array_length(p_order)>220
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_order) x WHERE jsonb_typeof(x)<>'string')
  OR (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_order) x)<>jsonb_array_length(p_order) THEN RAISE EXCEPTION 'invalid-order' USING ERRCODE='22023'; END IF;
 -- Exactly the live added items and the six steps.
 IF (SELECT array_agg(x ORDER BY x) FROM jsonb_array_elements_text(p_order) x)
   IS DISTINCT FROM (SELECT array_agg(k ORDER BY k) FROM (SELECT x.id::text AS k FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL AND x.kind<>'step'
    UNION ALL SELECT 'step:'||s FROM unnest(ARRAY['bu','bg','gr','ctro','ec','payroll']) s) z) THEN RAISE EXCEPTION 'invalid-order' USING ERRCODE='22023'; END IF;
 IF (SELECT array_agg(substr(x,6) ORDER BY o) FROM jsonb_array_elements_text(p_order) WITH ORDINALITY q(x,o) WHERE x LIKE 'step:%')<>ARRAY['bu','bg','gr','ctro','ec','payroll'] THEN
  RAISE EXCEPTION 'step-order' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reward_cycle_timeline_item(tenant_id,cycle_id,kind,step_key,position,created_by,updated_by)
 SELECT t,p_cycle,'step',substr(q.x,6),q.o*10,actor,actor FROM jsonb_array_elements_text(p_order) WITH ORDINALITY q(x,o) WHERE q.x LIKE 'step:%'
 ON CONFLICT(tenant_id,cycle_id,step_key) WHERE kind='step' DO UPDATE SET position=EXCLUDED.position,revision=public.reward_cycle_timeline_item.revision+1,updated_by=EXCLUDED.updated_by,updated_at=now()
  WHERE public.reward_cycle_timeline_item.position<>EXCLUDED.position;
 GET DIAGNOSTICS stepped=ROW_COUNT;
 UPDATE public.reward_cycle_timeline_item x SET position=q.o*10,revision=x.revision+1,updated_by=actor,updated_at=now()
 FROM jsonb_array_elements_text(p_order) WITH ORDINALITY q(x,o)
 WHERE q.x NOT LIKE 'step:%' AND x.id=q.x::uuid AND x.tenant_id=t AND x.cycle_id=p_cycle AND x.position<>q.o*10;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN jsonb_build_object('moved',n+stepped);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_item_reorder(uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_item_reorder(uuid,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- 4g. Copy from last year: the previous reward year's added items (dates moved on by one year; 29 February becomes 28
--     February) and its step names and places, in one INSERT ... SELECT each. Refused when this cycle already has added
--     items or there is no previous year. Returns the count and the previous year's settings (the service moves its
--     step dates on by one year and saves them through app.reward_cycle_setting_save in the same transaction).
CREATE FUNCTION app.reward_timeline_copy_previous_year(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); y integer; prev uuid; n integer; s integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 SELECT c.year INTO y FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 prev:=app.reward_year_cycle_of(y-1);
 IF prev IS NULL OR prev=p_cycle THEN RAISE EXCEPTION 'no-previous' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.deleted_at IS NULL AND x.kind<>'step') THEN
  RAISE EXCEPTION 'has-items' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reward_cycle_timeline_item(tenant_id,cycle_id,kind,name,owner_role,start_on,end_on,applies,note,position,created_by,updated_by)
 SELECT t,p_cycle,x.kind,x.name,x.owner_role,(x.start_on+interval '1 year')::date,(x.end_on+interval '1 year')::date,x.applies,x.note,x.position,actor,actor
 FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=prev AND x.deleted_at IS NULL AND x.kind<>'step' ORDER BY x.position LIMIT 200;
 GET DIAGNOSTICS n=ROW_COUNT;
 INSERT INTO public.reward_cycle_timeline_item(tenant_id,cycle_id,kind,step_key,name,position,created_by,updated_by)
 SELECT t,p_cycle,'step',x.step_key,x.name,x.position,actor,actor FROM public.reward_cycle_timeline_item x WHERE x.tenant_id=t AND x.cycle_id=prev AND x.kind='step'
 ON CONFLICT(tenant_id,cycle_id,step_key) WHERE kind='step' DO UPDATE SET name=EXCLUDED.name,position=EXCLUDED.position,revision=public.reward_cycle_timeline_item.revision+1,
  updated_by=EXCLUDED.updated_by,updated_at=now();
 GET DIAGNOSTICS s=ROW_COUNT;
 RETURN jsonb_build_object('items',n,'steps',s,'year',y-1,
  'settings',(SELECT x.settings FROM public.reward_cycle_setting x WHERE x.tenant_id=t AND x.cycle_id=prev),
  'current',(SELECT jsonb_build_object('settings',x.settings,'revision',x.revision) FROM public.reward_cycle_setting x WHERE x.tenant_id=t AND x.cycle_id=p_cycle));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_copy_previous_year(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_copy_previous_year(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 4h. The cycle's timeline for Organisation & route and Cycle readiness (one call in their page statement): every live
--     item and step row, each company's own planned starts, and whether last year has a cycle to copy. NULL without
--     the Organisation & route view or Cycle readiness authority.
CREATE FUNCTION app.reward_timeline_items(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN app.current_tenant_id() IS NOT NULL AND (coalesce(app.reward_org_view_allowed(),false) OR coalesce(app.reward_cycle_readiness_allowed(),false))
  AND EXISTS(SELECT 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=app.current_tenant_id()) THEN jsonb_build_object(
  'items',(SELECT coalesce(jsonb_agg(app.reward_timeline_item_json(x) ORDER BY x.position,x.created_at,x.id),'[]'::jsonb) FROM public.reward_cycle_timeline_item x
    WHERE x.tenant_id=app.current_tenant_id() AND x.cycle_id=p_cycle AND x.deleted_at IS NULL),
  'starts',(SELECT coalesce(jsonb_object_agg(k.company_id,jsonb_build_object('bu',k.bu_start,'bg',k.bg_start,'gr',k.gr_start,'ctro',k.ctro_start,'ec',k.ec_start,'payroll',k.payroll_start)),'{}'::jsonb)
    FROM public.reward_calendar k WHERE k.tenant_id=app.current_tenant_id() AND k.cycle_id=p_cycle
     AND num_nonnulls(k.bu_start,k.bg_start,k.gr_start,k.ctro_start,k.ec_start,k.payroll_start)>0),
  'previous',(SELECT app.reward_year_cycle_of(c.year-1) IS NOT NULL FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=app.current_tenant_id()))
 END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_items(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_items(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 4i. The viewer's timeline reminders (Rewards Home): activities and milestones of the reward years from last year on,
--     not done, from 7 days before they start, whose owner role the viewer holds: through a whole-group role or a
--     whole-group set-up grant (every company), a company set-up grant (items for all companies or that company), or a
--     Reward Desk seat on a review of that year in a company or Business Unit the item applies to. One set-based read;
--     at most 50, earliest first.
CREATE FUNCTION app.reward_timeline_reminders(p_today date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH me AS (SELECT app.current_tenant_id() AS t,app.current_user_id() AS u),
 grp AS (SELECT r AS role FROM app.reward_current_group_roles() r
   UNION SELECT g.role FROM me JOIN public.reward_setup_grant g ON g.tenant_id=me.t AND g.user_id=me.u AND g.active AND g.company_id IS NULL
    AND g.valid_from<=p_today AND (g.valid_to IS NULL OR g.valid_to>=p_today)),
 cgr AS (SELECT DISTINCT g.role,g.company_id FROM me JOIN public.reward_setup_grant g ON g.tenant_id=me.t AND g.user_id=me.u AND g.active AND g.company_id IS NOT NULL
    AND g.valid_from<=p_today AND (g.valid_to IS NULL OR g.valid_to>=p_today)),
 seat AS (SELECT DISTINCT m.role,c.year,u.company_id,u.business_unit_id FROM me JOIN public.reward_member m ON m.tenant_id=me.t AND m.user_id=me.u
   AND m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)
   JOIN public.reward_unit u ON u.id=m.unit_id AND u.tenant_id=me.t AND u.deleted_at IS NULL AND u.kind='annual' AND u.status NOT IN('withdrawn','rejected')
   JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=me.t),
 it AS (SELECT x.*,c.year FROM me JOIN public.reward_cycle_timeline_item x ON x.tenant_id=me.t JOIN public.reward_cycle c ON c.id=x.cycle_id AND c.tenant_id=me.t
   WHERE me.u IS NOT NULL AND x.deleted_at IS NULL AND x.kind IN('activity','milestone') AND x.owner_role IS NOT NULL AND x.done_at IS NULL
    AND x.start_on-7<=p_today AND c.year>=extract(year FROM p_today)::integer-1)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.id,'cycleId',z.cycle_id,'year',z.year,'kind',z.kind,'name',z.name,'ownerRole',z.owner_role,'start',z.start_on,'end',z.end_on,
   'overdue',z.end_on<p_today) ORDER BY z.start_on,z.name,z.id),'[]'::jsonb)
 FROM (SELECT it.* FROM it WHERE it.owner_role IN(SELECT grp.role FROM grp)
   OR EXISTS(SELECT 1 FROM cgr WHERE cgr.role=it.owner_role AND (it.applies ? 'all' OR (it.applies ? 'companies' AND it.applies->'companies' ? cgr.company_id::text)))
   OR EXISTS(SELECT 1 FROM seat WHERE seat.role=it.owner_role AND seat.year=it.year AND (it.applies ? 'all'
    OR (it.applies ? 'companies' AND it.applies->'companies' ? seat.company_id::text) OR (it.applies ? 'units' AND it.applies->'units' ? seat.business_unit_id::text)))
  ORDER BY it.start_on,it.name,it.id LIMIT 50) z
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_timeline_reminders(date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_timeline_reminders(date) TO ai_hr_app;
