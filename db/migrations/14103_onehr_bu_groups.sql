-- Calibration groups inside one business unit. A named set of the unit's people is calibrated by a named calibrator at
-- the BU tier instead of by the unit's BU CEO; everyone else stays with the BU CEO, who reads the group's people and
-- moves none of them. Append-only: a group is retired and a membership is ended, never deleted, and ending is at once.
CREATE TABLE performance_onehr_bu_group (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenant(id),
 company_id uuid NOT NULL REFERENCES company(id),
 name text NOT NULL CHECK (name=btrim(name) AND length(name) BETWEEN 1 AND 60),
 calibrator_employment_id uuid NOT NULL REFERENCES employment(id),
 created_by uuid NOT NULL REFERENCES app_user(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 retired_by uuid REFERENCES app_user(id),
 retired_at timestamptz,
 CONSTRAINT performance_onehr_bu_group_retired CHECK ((retired_at IS NULL)=(retired_by IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX performance_onehr_bu_group_name_uq ON performance_onehr_bu_group (tenant_id,company_id,lower(name)) WHERE retired_at IS NULL;
--> statement-breakpoint
CREATE INDEX performance_onehr_bu_group_calibrator_idx ON performance_onehr_bu_group (calibrator_employment_id) WHERE retired_at IS NULL;
--> statement-breakpoint
CREATE TABLE performance_onehr_bu_group_member (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenant(id),
 group_id uuid NOT NULL REFERENCES performance_onehr_bu_group(id),
 employment_id uuid NOT NULL REFERENCES employment(id),
 created_by uuid NOT NULL REFERENCES app_user(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 ended_by uuid REFERENCES app_user(id),
 ended_at timestamptz,
 CONSTRAINT performance_onehr_bu_group_member_ended CHECK ((ended_at IS NULL)=(ended_by IS NULL))
);
--> statement-breakpoint
-- A person sits in one group.
CREATE UNIQUE INDEX performance_onehr_bu_group_member_one_uq ON performance_onehr_bu_group_member (employment_id) WHERE ended_at IS NULL;
--> statement-breakpoint
CREATE INDEX performance_onehr_bu_group_member_group_idx ON performance_onehr_bu_group_member (group_id) WHERE ended_at IS NULL;
--> statement-breakpoint

-- Who reads the rows. The caller as the unit's BU CEO today; the caller as a group's calibrator today.
CREATE FUNCTION app.onehr_own_unit_seat(wanted_company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_leader_seat st JOIN employment e ON e.id=st.holder_employment_id AND e.tenant_id=st.tenant_id
  WHERE st.tenant_id=app.current_tenant_id() AND st.seat_type='bu_ceo' AND st.company_id=wanted_company
   AND st.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (st.valid_to IS NULL OR st.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND app.onehr_own_employment(e.id))
$$;
--> statement-breakpoint
CREATE FUNCTION app.onehr_own_live_employment(wanted_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_own_employment(wanted_employment) AND EXISTS(SELECT 1 FROM employment e WHERE e.id=wanted_employment AND e.tenant_id=app.current_tenant_id()
  AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
$$;
--> statement-breakpoint
CREATE FUNCTION app.onehr_bu_group_viewer(wanted_group uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_onehr_bu_group g WHERE g.id=wanted_group AND g.tenant_id=app.current_tenant_id() AND g.retired_at IS NULL
  AND (app.onehr_own_live_employment(g.calibrator_employment_id) OR app.onehr_own_unit_seat(g.company_id)))
$$;
--> statement-breakpoint
ALTER TABLE performance_onehr_bu_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE performance_onehr_bu_group FORCE ROW LEVEL SECURITY;
ALTER TABLE performance_onehr_bu_group_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE performance_onehr_bu_group_member FORCE ROW LEVEL SECURITY;
REVOKE ALL ON performance_onehr_bu_group,performance_onehr_bu_group_member FROM ai_hr_app;
GRANT SELECT, INSERT, UPDATE ON performance_onehr_bu_group,performance_onehr_bu_group_member TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY performance_onehr_bu_group_read ON performance_onehr_bu_group FOR SELECT USING (tenant_id=app.current_tenant_id() AND (app.onehr_admin_anywhere() OR app.assessment_dispatcher_scope()
 OR retired_at IS NULL AND (app.onehr_own_live_employment(calibrator_employment_id) OR app.onehr_own_unit_seat(company_id))));
CREATE POLICY performance_onehr_bu_group_insert ON performance_onehr_bu_group FOR INSERT WITH CHECK (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer());
CREATE POLICY performance_onehr_bu_group_update ON performance_onehr_bu_group FOR UPDATE USING (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer()) WITH CHECK (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer());
CREATE POLICY performance_onehr_bu_group_member_read ON performance_onehr_bu_group_member FOR SELECT USING (tenant_id=app.current_tenant_id() AND (app.onehr_admin_anywhere() OR app.assessment_dispatcher_scope()
 OR ended_at IS NULL AND app.onehr_bu_group_viewer(group_id)));
CREATE POLICY performance_onehr_bu_group_member_insert ON performance_onehr_bu_group_member FOR INSERT WITH CHECK (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer());
CREATE POLICY performance_onehr_bu_group_member_update ON performance_onehr_bu_group_member FOR UPDATE USING (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer()) WITH CHECK (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer());
--> statement-breakpoint

-- What a row may say. The calibrator is an active employee, never one of the group's people, and never the unit's own BU CEO.
CREATE FUNCTION app.onehr_bu_group_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; k employment;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR NEW.created_by IS DISTINCT FROM app.current_user_id() OR NEW.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Invalid calibration group'; END IF;
  IF NOT EXISTS(SELECT 1 FROM company c WHERE c.id=NEW.company_id AND c.tenant_id=NEW.tenant_id AND c.parent_company_id IS NOT NULL) THEN RAISE EXCEPTION 'A calibration group sits inside one business unit'; END IF;
 ELSE
  IF OLD.retired_at IS NOT NULL THEN RAISE EXCEPTION 'A retired calibration group is immutable'; END IF;
  IF (to_jsonb(NEW)-ARRAY['name','calibrator_employment_id','retired_by','retired_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['name','calibrator_employment_id','retired_by','retired_at']) THEN RAISE EXCEPTION 'Calibration group identity is immutable'; END IF;
  IF NEW.retired_at IS NOT NULL THEN
   IF NEW.retired_by IS DISTINCT FROM app.current_user_id() OR NEW.name<>OLD.name OR NEW.calibrator_employment_id<>OLD.calibrator_employment_id
    OR EXISTS(SELECT 1 FROM performance_onehr_bu_group_member m WHERE m.group_id=NEW.id AND m.ended_at IS NULL) THEN RAISE EXCEPTION 'Invalid calibration group retirement'; END IF;
   RETURN NEW;
  END IF;
  IF NEW.calibrator_employment_id=OLD.calibrator_employment_id THEN RETURN NEW; END IF;
 END IF;
 SELECT * INTO k FROM employment WHERE id=NEW.calibrator_employment_id AND tenant_id=NEW.tenant_id;
 IF k.id IS NULL OR k.terminated_on IS NOT NULL AND k.terminated_on<=today THEN RAISE EXCEPTION 'Pick the calibrator from the list.'; END IF;
 IF EXISTS(SELECT 1 FROM performance_onehr_bu_group_member m JOIN employment e ON e.id=m.employment_id AND e.tenant_id=m.tenant_id
  WHERE m.group_id=NEW.id AND m.ended_at IS NULL AND e.person_id=k.person_id) THEN RAISE EXCEPTION 'A calibrator can''t calibrate themselves: take them off their own people first.'; END IF;
 IF EXISTS(SELECT 1 FROM performance_leader_seat st JOIN employment e ON e.id=st.holder_employment_id AND e.tenant_id=st.tenant_id
  WHERE st.tenant_id=NEW.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=NEW.company_id AND e.person_id=k.person_id
   AND st.valid_from<=today AND (st.valid_to IS NULL OR st.valid_to>today)) THEN RAISE EXCEPTION 'The unit''s BU CEO calibrates it already: leave those people with them.'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER performance_onehr_bu_group_validate BEFORE INSERT OR UPDATE ON performance_onehr_bu_group FOR EACH ROW EXECUTE FUNCTION app.onehr_bu_group_validate();
--> statement-breakpoint
CREATE FUNCTION app.onehr_bu_group_member_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; g performance_onehr_bu_group; m employment;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.ended_by IS DISTINCT FROM app.current_user_id()
   OR (to_jsonb(NEW)-ARRAY['ended_by','ended_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['ended_by','ended_at']) THEN RAISE EXCEPTION 'A calibration group membership can only be ended, once'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR NEW.created_by IS DISTINCT FROM app.current_user_id() OR NEW.ended_at IS NOT NULL THEN RAISE EXCEPTION 'Invalid calibration group membership'; END IF;
 SELECT * INTO g FROM performance_onehr_bu_group WHERE id=NEW.group_id AND tenant_id=NEW.tenant_id AND retired_at IS NULL FOR UPDATE;
 IF g.id IS NULL THEN RAISE EXCEPTION 'That calibration group isn''t there any more.'; END IF;
 SELECT * INTO m FROM employment WHERE id=NEW.employment_id AND tenant_id=NEW.tenant_id;
 IF m.id IS NULL OR m.company_id IS DISTINCT FROM g.company_id OR m.terminated_on IS NOT NULL AND m.terminated_on<=today THEN RAISE EXCEPTION 'Only the unit''s own people can join its groups.'; END IF;
 IF EXISTS(SELECT 1 FROM employment k WHERE k.id=g.calibrator_employment_id AND k.tenant_id=g.tenant_id AND k.person_id=m.person_id) THEN RAISE EXCEPTION 'A calibrator can''t calibrate themselves: take them off their own people first.'; END IF;
 IF EXISTS(SELECT 1 FROM performance_leader_seat st JOIN employment e ON e.id=st.holder_employment_id AND e.tenant_id=st.tenant_id
  WHERE st.tenant_id=NEW.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=g.company_id AND e.person_id=m.person_id
   AND st.valid_from<=today AND (st.valid_to IS NULL OR st.valid_to>today)) THEN RAISE EXCEPTION 'The unit''s BU CEO can''t sit in one of its groups.'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER performance_onehr_bu_group_member_validate BEFORE INSERT OR UPDATE ON performance_onehr_bu_group_member FOR EACH ROW EXECUTE FUNCTION app.onehr_bu_group_member_validate();
--> statement-breakpoint
-- These rows decide calibration access, so their writes take the same source guard as the seats, scopes and joins.
CREATE TRIGGER performance_provider_source_row_v1 BEFORE INSERT OR UPDATE OR DELETE ON performance_onehr_bu_group FOR EACH ROW EXECUTE FUNCTION app.performance_provider_source_write_guard_v1();
CREATE TRIGGER performance_provider_source_truncate_v1 BEFORE TRUNCATE ON performance_onehr_bu_group FOR EACH STATEMENT EXECUTE FUNCTION app.performance_provider_source_write_guard_v1();
CREATE TRIGGER performance_provider_source_row_v1 BEFORE INSERT OR UPDATE OR DELETE ON performance_onehr_bu_group_member FOR EACH ROW EXECUTE FUNCTION app.performance_provider_source_write_guard_v1();
CREATE TRIGGER performance_provider_source_truncate_v1 BEFORE TRUNCATE ON performance_onehr_bu_group_member FOR EACH STATEMENT EXECUTE FUNCTION app.performance_provider_source_write_guard_v1();
--> statement-breakpoint

-- The anchor kind: a BU-tier scope under the unit, held by the group's calibrator.
ALTER TABLE performance_onehr_calibration ADD COLUMN bu_group_id uuid REFERENCES performance_onehr_bu_group(id);
--> statement-breakpoint
ALTER TABLE performance_onehr_calibration DROP CONSTRAINT performance_onehr_calibration_anchor_kind_check, DROP CONSTRAINT performance_onehr_calibration_anchor;
--> statement-breakpoint
ALTER TABLE performance_onehr_calibration ADD CONSTRAINT performance_onehr_calibration_anchor_kind_check CHECK (anchor_kind IN ('hod','bu_ceo','bu_group','bg_ceo','group_chief')),
 ADD CONSTRAINT performance_onehr_calibration_anchor CHECK (
 (anchor_kind IS NULL AND anchor_employment_id IS NULL AND calibration_group_id IS NULL AND bu_group_id IS NULL)
 OR (anchor_kind='hod' AND tier='hod' AND anchor_employment_id IS NOT NULL AND calibration_group_id IS NULL AND bu_group_id IS NULL)
 OR (anchor_kind='bu_ceo' AND tier='bu' AND company_id IS NOT NULL AND anchor_employment_id IS NULL AND calibration_group_id IS NULL AND bu_group_id IS NULL)
 OR (anchor_kind='bu_group' AND tier='bu' AND company_id IS NOT NULL AND bu_group_id IS NOT NULL AND anchor_employment_id IS NULL AND calibration_group_id IS NULL)
 OR (anchor_kind='bg_ceo' AND tier='bg' AND company_id IS NOT NULL AND anchor_employment_id IS NULL AND calibration_group_id IS NULL AND bu_group_id IS NULL)
 OR (anchor_kind='group_chief' AND tier='group' AND calibration_group_id IS NOT NULL AND anchor_employment_id IS NULL AND bu_group_id IS NULL));
--> statement-breakpoint
DROP INDEX performance_onehr_calibration_anchor_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX performance_onehr_calibration_anchor_uq ON performance_onehr_calibration
 (tenant_id,cycle_id,anchor_kind,(coalesce(anchor_employment_id,calibration_group_id,bu_group_id,company_id))) WHERE anchor_kind IS NOT NULL;
--> statement-breakpoint
-- Restates app.onehr_calibration_anchor_validate (0663) with the group kind.
CREATE OR REPLACE FUNCTION app.onehr_calibration_anchor_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE h employment;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.anchor_kind IS DISTINCT FROM OLD.anchor_kind OR NEW.anchor_employment_id IS DISTINCT FROM OLD.anchor_employment_id OR NEW.calibration_group_id IS DISTINCT FROM OLD.calibration_group_id
   OR NEW.bu_group_id IS DISTINCT FROM OLD.bu_group_id THEN
   RAISE EXCEPTION 'Calibration scope anchor is immutable'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.anchor_kind='hod' THEN
  SELECT * INTO h FROM employment WHERE id=NEW.anchor_employment_id AND tenant_id=NEW.tenant_id;
  IF h.id IS NULL OR NEW.company_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM app.onehr_business_group_node(h.company_id) THEN RAISE EXCEPTION 'Invalid department review anchor'; END IF;
 ELSIF NEW.anchor_kind='group_chief' THEN
  IF NEW.company_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM performance_calibration_group g WHERE g.id=NEW.calibration_group_id AND g.tenant_id=NEW.tenant_id AND g.retired_at IS NULL) THEN
   RAISE EXCEPTION 'Invalid group calibration anchor'; END IF;
 ELSIF NEW.anchor_kind='bu_group' THEN
  IF NOT EXISTS(SELECT 1 FROM performance_onehr_bu_group g WHERE g.id=NEW.bu_group_id AND g.tenant_id=NEW.tenant_id AND g.company_id=NEW.company_id AND g.retired_at IS NULL) THEN
   RAISE EXCEPTION 'Invalid unit group calibration anchor'; END IF;
 ELSIF NEW.anchor_kind='bg_ceo' AND NOT EXISTS(SELECT 1 FROM company c WHERE c.parent_company_id=NEW.company_id AND c.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'Invalid business group calibration anchor';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Restates app.onehr_calibration_seat_users (0667): a group's scope is held by its calibrator, and by nobody once it is retired.
CREATE OR REPLACE FUNCTION app.onehr_calibration_seat_users(wanted_session uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 s AS (SELECT c.* FROM performance_onehr_calibration c WHERE c.id=wanted_session AND c.tenant_id=app.current_tenant_id() AND c.anchor_kind IS NOT NULL AND c.tier<>'final'),
 holder AS (
  SELECT s.anchor_employment_id AS employment_id FROM s WHERE s.anchor_kind='hod'
  UNION
  SELECT g.calibrator_employment_id FROM s JOIN performance_onehr_bu_group g ON g.id=s.bu_group_id AND g.tenant_id=s.tenant_id AND g.retired_at IS NULL WHERE s.anchor_kind='bu_group'
  UNION
  SELECT st.holder_employment_id FROM s CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=s.tenant_id AND st.seat_type=s.anchor_kind
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   AND (s.anchor_kind='group_chief' AND st.calibration_group_id=s.calibration_group_id OR s.anchor_kind IN ('bu_ceo','bg_ceo') AND st.company_id=s.company_id)
 )
 SELECT coalesce(array_agg(DISTINCT u.id ORDER BY u.id),'{}'::uuid[])
 FROM holder h CROSS JOIN today CROSS JOIN s
 JOIN employment e ON e.id=h.employment_id AND e.tenant_id=s.tenant_id
 JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id
 WHERE u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND (e.terminated_on IS NULL OR e.terminated_on>today.d)
  AND NOT app.assessment_unit_excluded(s.cycle_id,e.id)
$$;
--> statement-breakpoint
-- A calibrator's hold on a scope reaches the group's people of today only. Administrators and every other scope pass.
CREATE FUNCTION app.onehr_bu_group_entry_open(wanted_session uuid, wanted_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM performance_onehr_calibration s WHERE s.id=wanted_session AND s.tenant_id=app.current_tenant_id() AND s.anchor_kind='bu_group'
  AND NOT app.onehr_admin(s.company_id) AND NOT app.assessment_dispatcher_scope()
  AND NOT EXISTS(SELECT 1 FROM performance_onehr_bu_group_member m WHERE m.tenant_id=s.tenant_id AND m.group_id=s.bu_group_id AND m.employment_id=wanted_employment AND m.ended_at IS NULL))
$$;
--> statement-breakpoint
CREATE POLICY onehr_calibration_entry_bu_group ON performance_onehr_calibration_entry AS RESTRICTIVE FOR ALL
 USING (app.onehr_bu_group_entry_open(session_id,employment_id)) WITH CHECK (app.onehr_bu_group_entry_open(session_id,employment_id));
--> statement-breakpoint
-- A person who joins or leaves a group mid-cycle changes BU-tier scope. Only an entry nobody has moved or locked leaves.
DO $$
DECLARE c text;
BEGIN
 SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid='performance_onehr_calibration_entry_retired'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%hod_changed%';
 EXECUTE format('ALTER TABLE performance_onehr_calibration_entry_retired DROP CONSTRAINT %I',c);
END $$;
--> statement-breakpoint
ALTER TABLE performance_onehr_calibration_entry_retired ADD CONSTRAINT performance_onehr_calibration_entry_retired_reason CHECK (retired_reason IN ('hod_changed','bu_group_changed'));
--> statement-breakpoint
CREATE FUNCTION app.onehr_retire_bu_group_entry(wanted_entry uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE e performance_onehr_calibration_entry; s performance_onehr_calibration; held uuid;
BEGIN
 IF NOT app.onehr_hod_writer() THEN RAISE EXCEPTION 'Calibration group administrator access is required' USING ERRCODE='42501'; END IF;
 SELECT * INTO e FROM performance_onehr_calibration_entry WHERE id=wanted_entry AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF e.id IS NULL THEN RAISE EXCEPTION 'Calibration entry not found'; END IF;
 SELECT * INTO s FROM performance_onehr_calibration WHERE id=e.session_id AND tenant_id=e.tenant_id FOR UPDATE;
 SELECT m.group_id INTO held FROM performance_onehr_bu_group_member m JOIN performance_onehr_bu_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id
  WHERE m.tenant_id=e.tenant_id AND m.employment_id=e.employment_id AND m.ended_at IS NULL AND g.company_id=s.company_id;
 IF s.anchor_kind IS NULL OR s.anchor_kind NOT IN ('bu_ceo','bu_group')
  OR s.anchor_kind='bu_ceo' AND held IS NULL OR s.anchor_kind='bu_group' AND held IS NOT DISTINCT FROM s.bu_group_id
  OR e.performance IS NOT NULL OR e.potential IS NOT NULL OR e.pip OR e.promotion OR e.special_reward
  OR e.locked_at IS NOT NULL OR e.performance_locked_at IS NOT NULL OR e.potential_locked_at IS NOT NULL
  OR s.locked_at IS NOT NULL OR s.performance_locked_at IS NOT NULL OR s.potential_locked_at IS NOT NULL
  OR NOT EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=s.cycle_id AND c.tenant_id=s.tenant_id AND c.status IN ('open','calibration'))
  OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=e.review_id AND f.tenant_id=e.tenant_id) THEN
  RAISE EXCEPTION 'This person has to stay where they are this cycle'; END IF;
 INSERT INTO performance_onehr_calibration_entry_retired SELECT * FROM jsonb_populate_record(NULL::performance_onehr_calibration_entry_retired,
  to_jsonb(e)||jsonb_build_object('retired_at',now(),'retired_by',app.current_user_id(),'retired_reason','bu_group_changed'));
 DELETE FROM performance_onehr_calibration_entry WHERE id=e.id AND tenant_id=e.tenant_id;
END $$;
--> statement-breakpoint
-- The unit's BU CEO reads each group's people and the bands called there: no move, lock or detail, and never their own row.
CREATE FUNCTION app.onehr_unit_group_people() RETURNS TABLE(session_id uuid, cycle_name text, unit_name text, group_name text, calibrator_name text, performance_locked boolean, potential_locked boolean, employment_id uuid, full_name text, performance text, potential text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT s.id,c.name,u.legal_name,g.name,kp.full_name,coalesce(s.performance_locked_at,s.locked_at) IS NOT NULL,coalesce(s.potential_locked_at,s.locked_at) IS NOT NULL,
  e.id,p.full_name,ce.performance,ce.potential
 FROM performance_onehr_calibration s JOIN review_cycle c ON c.id=s.cycle_id AND c.tenant_id=s.tenant_id AND c.status IN ('open','calibration')
 JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id AND coalesce((oc.policy->'modules'->>'calibration')::boolean,true)
 JOIN performance_onehr_bu_group g ON g.id=s.bu_group_id AND g.tenant_id=s.tenant_id AND g.retired_at IS NULL
 JOIN company u ON u.id=s.company_id AND u.tenant_id=s.tenant_id
 JOIN employment k ON k.id=g.calibrator_employment_id AND k.tenant_id=g.tenant_id JOIN person kp ON kp.id=k.person_id AND kp.tenant_id=k.tenant_id
 JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.tenant_id=s.tenant_id
 JOIN performance_onehr_bu_group_member m ON m.group_id=g.id AND m.tenant_id=g.tenant_id AND m.employment_id=ce.employment_id AND m.ended_at IS NULL
 JOIN employment e ON e.id=ce.employment_id AND e.tenant_id=ce.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 WHERE s.tenant_id=app.current_tenant_id() AND s.anchor_kind='bu_group' AND NOT app.is_self_person(e.person_id) AND app.assessment_review_eligible(ce.review_id)
  AND EXISTS(SELECT 1 FROM performance_leader_seat st JOIN employment h ON h.id=st.holder_employment_id AND h.tenant_id=st.tenant_id
   WHERE st.tenant_id=s.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=s.company_id AND app.onehr_own_live_employment(h.id)
    AND st.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (st.valid_to IS NULL OR st.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    AND NOT app.assessment_unit_excluded(s.cycle_id,h.id))
$$;
--> statement-breakpoint
-- A join's units, and its name on a status card: the lead first, then the others by name.
CREATE FUNCTION app.onehr_join_label(wanted_cycle uuid, wanted_lead uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH n AS (SELECT array_agg(c.legal_name ORDER BY (c.id<>wanted_lead),lower(c.legal_name),c.id) AS names FROM company c
  WHERE c.tenant_id=app.current_tenant_id() AND (c.id=wanted_lead OR EXISTS(SELECT 1 FROM performance_onehr_unit_join j
   WHERE j.tenant_id=c.tenant_id AND j.cycle_id=wanted_cycle AND j.lead_company_id=wanted_lead AND j.company_id=c.id)))
 SELECT CASE WHEN cardinality(names)<2 THEN names[1] ELSE array_to_string(names[1:cardinality(names)-1],', ')||' and '||names[cardinality(names)] END FROM n
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_own_unit_seat(uuid),app.onehr_own_live_employment(uuid),app.onehr_bu_group_viewer(uuid),app.onehr_bu_group_validate(),app.onehr_bu_group_member_validate(),
 app.onehr_bu_group_entry_open(uuid,uuid),app.onehr_retire_bu_group_entry(uuid),app.onehr_unit_group_people(),app.onehr_join_label(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.onehr_own_unit_seat(uuid),app.onehr_own_live_employment(uuid),app.onehr_bu_group_viewer(uuid),app.onehr_bu_group_entry_open(uuid,uuid),
 app.onehr_retire_bu_group_entry(uuid),app.onehr_unit_group_people() TO ai_hr_app;
