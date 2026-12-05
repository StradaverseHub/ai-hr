-- Board 02e2e6f6 (approved plan, part 1): the closed-run change log.
-- A payroll input that changes while a run is CLOSED cannot mark the run (the 0011 trigger freezes a closed batch row,
-- and Close is final until Unlock). The marking paths that skip closed runs (core/payroll.ts markBatchNeedsRecalc,
-- markBatchesNeedRecalcTx, markRunsAffectedByEmploymentChangeTx and its windows variant) record each affected employee of
-- each closed run here instead, in the save's own transaction, without touching the closed batch row. Unlock
-- (unlockClosedBatchTx) marks exactly those employees Reprocess Required on the reopened run and stamps the rows consumed
-- in the same transaction. Everyone else keeps their result.
-- Append and consume only: the application inserts rows and stamps consumed_at once (column grant; the update rule
-- admits only an unconsumed row becoming consumed). No DELETE grant; rows go with their run or employment (cascade).
-- One unconsumed row per run, employee and source (the partial unique index), so repeated saves do not grow the log.
-- Reads never take the Access lock. No existing table, row, policy or function changes; the new table starts empty, so
-- changes made before this migration cannot be detected (the plan's "Good to know").
CREATE TABLE app.payroll_closed_run_change(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 employment_id uuid NOT NULL,
 source text NOT NULL,
 recorded_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
 recorded_by uuid,
 consumed_at timestamp with time zone,
 consumed_by_history_id uuid,
 CONSTRAINT payroll_closed_run_change_tenant_fk FOREIGN KEY(tenant_id) REFERENCES public.tenant(id),
 CONSTRAINT payroll_closed_run_change_batch_fk FOREIGN KEY(batch_id) REFERENCES public.payroll_batch(id) ON DELETE CASCADE,
 CONSTRAINT payroll_closed_run_change_employment_fk FOREIGN KEY(employment_id) REFERENCES public.employment(id) ON DELETE CASCADE,
 CONSTRAINT payroll_closed_run_change_source CHECK(source ~ '^[a-z0-9_]{1,40}$'),
 CONSTRAINT payroll_closed_run_change_consumed CHECK((consumed_at IS NULL)=(consumed_by_history_id IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX payroll_closed_run_change_open_uq ON app.payroll_closed_run_change(batch_id,employment_id,source) WHERE consumed_at IS NULL;
--> statement-breakpoint
CREATE INDEX payroll_closed_run_change_employment_idx ON app.payroll_closed_run_change(employment_id);
--> statement-breakpoint
ALTER TABLE app.payroll_closed_run_change ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.payroll_closed_run_change FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.payroll_closed_run_change FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT,INSERT ON app.payroll_closed_run_change TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE(consumed_at,consumed_by_history_id) ON app.payroll_closed_run_change TO ai_hr_app;
--> statement-breakpoint
-- Visible exactly where the run is: the EXISTS reads payroll_batch under the reader's own row security.
CREATE POLICY payroll_closed_run_change_read ON app.payroll_closed_run_change FOR SELECT TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id));
--> statement-breakpoint
-- Recorded only for a CLOSED native run, by a payroll administrator of the run's company (the marking paths run under
-- one; anyone else's save is recorded in payroll_recalc_pending and reaches here through the list refresh).
CREATE POLICY payroll_closed_run_change_insert ON app.payroll_closed_run_change FOR INSERT TO ai_hr_app
 WITH CHECK(tenant_id=app.current_tenant_id() AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND b.status='closed'
   AND b.history_import_attempt_id IS NULL AND app.can_admin_payroll_for(b.company_id)));
--> statement-breakpoint
-- Consumed once, by Unlock: an unconsumed row of a run the caller administers becomes consumed; nothing else changes.
CREATE POLICY payroll_closed_run_change_consume ON app.payroll_closed_run_change FOR UPDATE TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND app.can_admin_payroll_for(b.company_id)))
 WITH CHECK(tenant_id=app.current_tenant_id() AND consumed_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND app.can_admin_payroll_for(b.company_id)));
--> statement-breakpoint
-- 02e2e6f6 (owner approval 5 December 2026, "Yes, widen it"): the multi-select Revert of a combined "By Import" row
-- removes several imports in ONE reviewed removal (one maintenance attempt, one job, one transaction). The 6690 state
-- binding accepted only the request's `attemptId`; it now accepts `attemptId` plus `alsoAttemptIds`. Every other check
-- is unchanged. The 6690 single-import legacy proof stays as it is; this array form excludes every removed import.
CREATE FUNCTION app.payroll_history_maintenance_legacy_proven(record_ uuid,previous_ uuid,state_ jsonb,new_owner_ uuid,removed_ uuid[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE original_ record; projected_ jsonb; line_ jsonb; path_ uuid[]; baseline_ uuid;
BEGIN
 WITH RECURSIVE history AS(
  SELECT r.*,ARRAY[r.id] visited FROM public.payroll_history_import_revision r WHERE r.id=previous_ AND r.record_id=record_ AND r.tenant_id=app.current_tenant_id()
  UNION ALL
  SELECT parent.*,history.visited||parent.id FROM history JOIN LATERAL(
   SELECT p.* FROM public.payroll_history_import_revision p WHERE p.record_id=record_ AND p.tenant_id=app.current_tenant_id()
   AND p.id=CASE WHEN history.kind='revert' THEN(SELECT origin.id FROM public.payroll_history_import_revision origin WHERE origin.record_id=record_ AND origin.tenant_id=app.current_tenant_id() AND origin.snapshot_id=history.snapshot_id AND origin.kind IN('adopted','import','correction') AND origin.ordinal<history.ordinal ORDER BY origin.ordinal LIMIT 1) ELSE history.previous_revision_id END
  ) parent ON NOT(parent.id=ANY(history.visited))
 ) SELECT array_agg(id) INTO path_ FROM history WHERE kind<>'revert';
 baseline_:=nullif(state_->>'baselineSnapshotId','')::uuid;
 -- Every retained old entry must belong to this active path, never a reverted-away attempt.
 IF EXISTS(SELECT 1 FROM jsonb_each(state_->'chains') chain CROSS JOIN LATERAL jsonb_array_elements(chain.value) entry WHERE entry->>'attemptId' IS NOT NULL AND entry->>'attemptId'<>new_owner_::text AND NOT EXISTS(SELECT 1 FROM public.payroll_history_import_revision r WHERE r.id=ANY(path_) AND r.attempt_id=(entry->>'attemptId')::uuid)) THEN RETURN false;END IF;
 FOR original_ IN SELECT r.*,s."values" FROM public.payroll_history_import_revision r JOIN public.payroll_history_import_snapshot s ON s.id=r.snapshot_id AND s.record_id=r.record_id AND s.tenant_id=r.tenant_id WHERE r.id=ANY(path_) AND (removed_ IS NULL OR r.attempt_id<>ALL(removed_)) ORDER BY r.ordinal LOOP
  SELECT jsonb_build_object('version',1,'baselineSnapshotId',baseline_,'chains',coalesce(jsonb_object_agg(key,retained) FILTER(WHERE jsonb_array_length(retained)>0),'{}'::jsonb)) INTO projected_ FROM(
   SELECT key,coalesce((SELECT jsonb_agg(entry.value ORDER BY entry.ordinal) FROM jsonb_array_elements(chain.value) WITH ORDINALITY entry(value,ordinal) WHERE entry.value->>'attemptId' IS NULL OR(entry.value->>'attemptId'<>new_owner_::text AND EXISTS(SELECT 1 FROM public.payroll_history_import_revision r WHERE r.id=ANY(path_) AND r.attempt_id=(entry.value->>'attemptId')::uuid AND r.ordinal<=original_.ordinal))),'[]'::jsonb) retained FROM jsonb_each(state_->'chains') chain
  ) chains;
  IF NOT app.payroll_history_maintenance_state_matches(projected_,original_."values") THEN RETURN false;END IF;
  FOR line_ IN SELECT value FROM jsonb_array_elements(coalesce(original_."values"->'statutory'->'importedLines',original_."values"->'statutory'->'componentLines','[]'::jsonb)) LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_each(projected_->'chains') chain CROSS JOIN LATERAL jsonb_array_elements(chain.value) entry WHERE (CASE WHEN original_.kind='adopted' THEN entry->>'attemptId' IS NULL ELSE entry->>'attemptId'=original_.attempt_id::text END) AND entry->'item'<>'null'::jsonb AND entry->'item'->>'key'='component:'||app.payroll_history_maintenance_code_owner(line_->>'code')::text) THEN RETURN false;END IF;
  END LOOP;
 END LOOP;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_history_maintenance_legacy_proven(uuid,uuid,jsonb,uuid,uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- Replaced in place: owner, SECURITY DEFINER, search path, the 6690 ACL and the trigger on
-- payroll_history_import_revision stay as 6690 declared them.
CREATE OR REPLACE FUNCTION app.payroll_history_maintenance_state_bind() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE previous_ public.payroll_history_import_revision; state_ jsonb; prior_ jsonb; expected_ jsonb; baseline_ uuid; first_baseline_ uuid; mode_ text; request_ jsonb; target_ uuid; targets_ uuid[]; chain_ record; entry_ jsonb; tail_ jsonb; item_ jsonb; count_ integer; old_ jsonb; prior_values_ jsonb; source_owner_ uuid; legacy_before_ jsonb; last_ordinal_ integer; ordinal_ integer; saved_values_ jsonb; financial_items_ jsonb; owned_items_ jsonb;
BEGIN
 SELECT * INTO previous_ FROM public.payroll_history_import_revision WHERE id=NEW.previous_revision_id AND record_id=NEW.record_id AND tenant_id=NEW.tenant_id;
 IF previous_.maintenance IS NOT NULL AND NEW.maintenance IS NULL THEN RAISE EXCEPTION 'Payroll history maintenance cannot downgrade its immutable lineage' USING ERRCODE='23514';END IF;
 IF NEW.maintenance IS NULL THEN RETURN NEW;END IF;
 state_:=NEW.maintenance->'state';mode_:=NEW.maintenance->>'operation';
 IF mode_ IS NULL OR mode_ NOT IN ('replace','update_listed','edit','remove_items','remove_batch') OR NOT(state_?&ARRAY['version','baselineSnapshotId','chains']) THEN RAISE EXCEPTION 'Payroll history maintenance version or operation unavailable' USING ERRCODE='23514';END IF;
 SELECT a.plan->'maintenance'->'request' INTO request_ FROM public.payroll_history_import_attempt a WHERE a.id=NEW.attempt_id AND a.tenant_id=NEW.tenant_id;
 SELECT r.snapshot_id INTO first_baseline_ FROM public.payroll_history_import_revision r WHERE r.record_id=NEW.record_id AND r.tenant_id=NEW.tenant_id AND r.ordinal=1 AND r.kind='adopted';
 baseline_:=nullif(state_->>'baselineSnapshotId','')::uuid;
 IF baseline_ IS DISTINCT FROM first_baseline_ THEN RAISE EXCEPTION 'Payroll history maintenance baseline identity changed' USING ERRCODE='23514';END IF;
 IF mode_ IN ('edit','remove_items') AND ((request_->>'recordId')::uuid IS DISTINCT FROM NEW.record_id OR(request_->>'expectedRevisionId')::uuid IS DISTINCT FROM NEW.previous_revision_id) THEN RAISE EXCEPTION 'Payroll history maintenance request revision changed' USING ERRCODE='23514';END IF;
 IF mode_='remove_batch' THEN
  target_:=(request_->>'attemptId')::uuid;
  -- 02e2e6f6 (owner approval 5 December 2026): one reviewed removal may revert several imports of one combined row,
  -- `attemptId` and then `alsoAttemptIds`. Every one must be confirmed and none may be the removal itself; the record
  -- must hold a revision of at least one of them; the transition below removes every one of them, and only them.
  IF request_ ? 'alsoAttemptIds' AND jsonb_typeof(request_->'alsoAttemptIds') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Payroll history maintenance removal ownership unavailable' USING ERRCODE='23514';END IF;
  targets_:=ARRAY[target_]||coalesce((SELECT array_agg(value::uuid ORDER BY ordinal) FROM jsonb_array_elements_text(coalesce(request_->'alsoAttemptIds','[]'::jsonb)) WITH ORDINALITY also(value,ordinal)),'{}'::uuid[]);
  IF target_ IS NULL OR array_position(targets_,NULL) IS NOT NULL OR NEW.attempt_id=ANY(targets_) OR(SELECT count(DISTINCT id) FROM unnest(targets_) t(id))<>cardinality(targets_)
   OR EXISTS(SELECT 1 FROM unnest(targets_) t(id) WHERE NOT EXISTS(SELECT 1 FROM public.payroll_history_import_event event WHERE event.attempt_id=t.id AND event.tenant_id=NEW.tenant_id AND event.kind='confirmed'))
   OR NOT EXISTS(SELECT 1 FROM public.payroll_history_import_revision r WHERE r.record_id=NEW.record_id AND r.tenant_id=NEW.tenant_id AND r.attempt_id=ANY(targets_)) THEN RAISE EXCEPTION 'Payroll history maintenance removal ownership unavailable' USING ERRCODE='23514';END IF;
 END IF;
 FOR chain_ IN SELECT key,value FROM jsonb_each(state_->'chains') LOOP
  IF jsonb_typeof(chain_.value) IS DISTINCT FROM 'array' OR jsonb_array_length(chain_.value)<1 THEN RAISE EXCEPTION 'Payroll history maintenance chain unavailable' USING ERRCODE='23514';END IF;
  count_:=0;last_ordinal_:=2147483647;
  FOR entry_ IN SELECT value FROM jsonb_array_elements(chain_.value) LOOP
   item_:=entry_->'item';
   IF jsonb_typeof(entry_) IS DISTINCT FROM 'object' OR NOT(entry_?&ARRAY['attemptId','item']) OR (item_<>'null'::jsonb AND (jsonb_typeof(item_) IS DISTINCT FROM 'object' OR item_->>'key' IS DISTINCT FROM chain_.key OR coalesce(item_->>'amount','')!~'^[0-9]+\.[0-9]{2}$' OR length(item_->>'amount')>13 OR coalesce(item_->>'direction','') NOT IN ('earning','deduction','noncash','statutory'))) THEN RAISE EXCEPTION 'Payroll history maintenance item identity unavailable' USING ERRCODE='23514';END IF;
   IF item_<>'null'::jsonb AND NOT(CASE item_->>'destination'
    WHEN 'basic' THEN item_->>'direction'='earning' AND chain_.key='destination:basic'
    WHEN 'allowance' THEN item_->>'direction'='earning' AND chain_.key LIKE 'component:%'
    WHEN 'overtime' THEN item_->>'direction'='earning' AND chain_.key LIKE 'component:%'
    WHEN 'bonus' THEN item_->>'direction'='earning' AND chain_.key LIKE 'component:%'
    WHEN 'other_deduction' THEN item_->>'direction'='deduction' AND chain_.key LIKE 'component:%'
    WHEN 'noncash' THEN item_->>'direction'='noncash' AND chain_.key LIKE 'component:%'
    ELSE item_->>'direction'='statutory' AND chain_.key='statutory:'||(item_->>'destination') AND item_->>'destination'=ANY(ARRAY['epf_employee','epf_employer','socso_employee','socso_employer','socso_skbbk','eis_employee','eis_employer','pcb','cp38','zakat','lp','hrdf']) END)
   THEN RAISE EXCEPTION 'Payroll history maintenance monetary kind changed' USING ERRCODE='23514';END IF;
   IF entry_->>'attemptId'=NEW.attempt_id::text THEN
    IF item_<>'null'::jsonb AND item_->>'destination' IS DISTINCT FROM app.payroll_history_maintenance_new_destination(item_->>'code') THEN RAISE EXCEPTION 'Payroll history maintenance Pay Item mapping changed' USING ERRCODE='23514';END IF;
    IF item_<>'null'::jsonb AND item_->>'direction'<>'statutory' AND item_->>'destination'<>'basic' AND chain_.key IS DISTINCT FROM 'component:'||app.payroll_history_maintenance_code_owner(item_->>'code')::text THEN RAISE EXCEPTION 'Payroll history maintenance configured Pay Item identity changed' USING ERRCODE='23514';END IF;
    IF count_<>0 THEN RAISE EXCEPTION 'Payroll history maintenance cannot rewrite an earlier owner' USING ERRCODE='23514';END IF;
   ELSE
    IF NOT app.payroll_history_maintenance_item_proven(NEW.record_id,baseline_,entry_) THEN RAISE EXCEPTION 'Payroll history maintenance original item proof unavailable' USING ERRCODE='23514';END IF;
    IF entry_->>'attemptId' IS NOT NULL THEN
     SELECT max(r.ordinal) INTO ordinal_ FROM public.payroll_history_import_revision r WHERE r.record_id=NEW.record_id AND r.tenant_id=NEW.tenant_id AND r.attempt_id=(entry_->>'attemptId')::uuid AND r.kind IN ('import','correction');
     IF ordinal_ IS NULL OR ordinal_>=last_ordinal_ THEN RAISE EXCEPTION 'Payroll history maintenance source order changed' USING ERRCODE='23514';END IF;last_ordinal_:=ordinal_;
    ELSE last_ordinal_:=0;END IF;
   END IF;count_:=count_+1;
  END LOOP;
 END LOOP;
 SELECT s."values" INTO saved_values_ FROM public.payroll_history_import_snapshot s WHERE s.id=NEW.snapshot_id AND s.record_id=NEW.record_id AND s.tenant_id=NEW.tenant_id;
 IF saved_values_->'statutory' ? 'historyMaintenance' THEN
  IF saved_values_->'statutory'->'historyMaintenance'->>'version' IS DISTINCT FROM '1' OR jsonb_typeof(saved_values_->'statutory'->'historyMaintenance'->'items') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Payroll history financial item evidence is unavailable' USING ERRCODE='23514';END IF;
  SELECT coalesce(jsonb_object_agg(item->>'key',item),'{}'::jsonb) INTO financial_items_ FROM jsonb_array_elements(saved_values_->'statutory'->'historyMaintenance'->'items') item;
  SELECT coalesce(jsonb_object_agg(chain.key,chain.value->0->'item') FILTER(WHERE chain.value->0->'item'<>'null'::jsonb),'{}'::jsonb) INTO owned_items_ FROM jsonb_each(state_->'chains') chain;
  IF financial_items_ IS DISTINCT FROM owned_items_ OR jsonb_array_length(saved_values_->'statutory'->'historyMaintenance'->'items')<>(SELECT count(*) FROM jsonb_each(owned_items_)) THEN RAISE EXCEPTION 'Payroll history financial items do not match their proven ownership' USING ERRCODE='23514';END IF;
 END IF;
 IF NOT app.payroll_history_maintenance_state_matches(state_,saved_values_) THEN RAISE EXCEPTION 'Payroll history maintenance item totals do not match its snapshot' USING ERRCODE='23514';END IF;
 prior_:=previous_.maintenance->'state';
 IF prior_ IS NOT NULL THEN
  IF state_=prior_ THEN RETURN NEW;END IF;
  IF mode_='remove_batch' THEN
   SELECT jsonb_build_object('version',1,'baselineSnapshotId',prior_->'baselineSnapshotId','chains',coalesce(jsonb_object_agg(key,kept) FILTER(WHERE jsonb_array_length(kept)>0),'{}'::jsonb)) INTO expected_ FROM(SELECT key,coalesce((SELECT jsonb_agg(value ORDER BY ordinal) FROM jsonb_array_elements(chain.value) WITH ORDINALITY entry(value,ordinal) WHERE value->>'attemptId' IS NULL OR NOT(value->>'attemptId'=ANY(targets_::text[]))),'[]'::jsonb) kept FROM jsonb_each(prior_->'chains') chain) filtered;
  ELSIF mode_='remove_items' THEN
   expected_:=prior_;FOR chain_ IN SELECT key,value FROM jsonb_each(prior_->'chains') LOOP IF(request_->'itemKeys')?chain_.key THEN expected_:=jsonb_set(expected_,ARRAY['chains',chain_.key],jsonb_build_array(jsonb_build_object('attemptId',NEW.attempt_id,'item',NULL))||chain_.value);END IF;END LOOP;
  ELSE
   expected_:=prior_;
   FOR chain_ IN SELECT key,value FROM jsonb_each(state_->'chains') LOOP
    old_:=prior_->'chains'->chain_.key;
    IF chain_.value->0->>'attemptId'=NEW.attempt_id::text THEN
     tail_:=chain_.value-0;IF tail_ IS DISTINCT FROM coalesce(old_,'[]'::jsonb) THEN RAISE EXCEPTION 'Payroll history maintenance changed an earlier contribution' USING ERRCODE='23514';END IF;
     IF mode_='edit' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(request_->'items') change WHERE change->>'key'=chain_.key AND change->>'amount'=chain_.value->0->'item'->>'amount') THEN RAISE EXCEPTION 'Payroll history maintenance edit does not match its reviewed item' USING ERRCODE='23514';END IF;
     expected_:=jsonb_set(expected_,ARRAY['chains',chain_.key],chain_.value,true);
    ELSIF chain_.value IS DISTINCT FROM old_ THEN RAISE EXCEPTION 'Payroll history maintenance lost or forged an original owner' USING ERRCODE='23514';END IF;
   END LOOP;
  END IF;
  -- If all imported contributions are removed, restoration is the retained native owner only.
  IF NOT EXISTS(SELECT 1 FROM jsonb_each(expected_->'chains') chain WHERE chain.value->0->'item'<>'null'::jsonb AND chain.value->0->>'attemptId' IS NOT NULL) THEN
   SELECT jsonb_build_object('version',1,'baselineSnapshotId',prior_->'baselineSnapshotId','chains',coalesce(jsonb_object_agg(key,jsonb_build_array(native)) FILTER(WHERE native IS NOT NULL),'{}'::jsonb)) INTO expected_ FROM(SELECT key,(SELECT value FROM jsonb_array_elements(chain.value) WITH ORDINALITY entry(value,ordinal) WHERE value->>'attemptId' IS NULL AND value->'item'<>'null'::jsonb ORDER BY ordinal LIMIT 1) native FROM jsonb_each(prior_->'chains') chain) baseline;
  END IF;
  IF state_ IS DISTINCT FROM expected_ THEN RAISE EXCEPTION 'Payroll history maintenance transition does not preserve its original lineage' USING ERRCODE='23514';END IF;
 ELSE
  IF NEW.kind='revert' THEN
   -- Full withdrawal/restoration cannot keep hidden imported owners to resurrect later.
   IF EXISTS(SELECT 1 FROM jsonb_each(state_->'chains') chain CROSS JOIN LATERAL jsonb_array_elements(chain.value) entry WHERE entry->>'attemptId' IS NOT NULL) OR NEW.snapshot_id IS DISTINCT FROM baseline_ THEN RAISE EXCEPTION 'Payroll history maintenance withdrawal baseline changed' USING ERRCODE='23514';END IF;
  ELSIF NOT app.payroll_history_maintenance_legacy_proven(NEW.record_id,NEW.previous_revision_id,state_,NEW.attempt_id,targets_) THEN RAISE EXCEPTION 'Payroll history maintenance original chain does not match accepted legacy history' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'Payroll history maintenance source identity unavailable' USING ERRCODE='23514';
END $$;
