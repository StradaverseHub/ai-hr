-- KPI score parity with OneHR (pm_pct_b_transform, the Mechanism B clamps and the overall average): a negative target
-- measures achievement the other way round, and a score never goes below 0. Scores are double precision, worked in OneHR's
-- order of operations, so the figure and the band agree to the last digit. Self scores wait for submission: the capture
-- leaves them empty until then, and the last statements clear them from unfrozen records of unsubmitted results.
-- No other stored row changes.
DROP FUNCTION app.assessment_kpi_score(numeric,jsonb);
--> statement-breakpoint
CREATE FUNCTION app.assessment_kpi_score(actual numeric,scoring jsonb) RETURNS double precision LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE result double precision:=1; rate record; value double precision:=actual; threshold double precision; target double precision; raw double precision; ceiling double precision; flip boolean;
BEGIN
 IF actual IS NULL THEN RETURN NULL; END IF;
 IF scoring->>'mechanism'='A' THEN
  -- A rating scale with a rate still missing gives no score, as in OneHR and the app.
  IF jsonb_typeof(scoring->'rates') IS DISTINCT FROM 'array' OR (SELECT count(v) FROM jsonb_array_elements_text(scoring->'rates') q(v))<>5 THEN RETURN NULL; END IF;
  FOR rate IN SELECT v::double precision threshold,i FROM jsonb_array_elements_text(scoring->'rates') WITH ORDINALITY q(v,i) LOOP
   IF scoring->>'method'='more' AND value>=rate.threshold OR scoring->>'method'='less' AND value<=rate.threshold THEN result:=rate.i; END IF;
  END LOOP;
  RETURN result;
 END IF;
 threshold:=(scoring->>'threshold')::double precision;target:=(scoring->>'target')::double precision;
 -- A scale with a figure still missing gives no score, never 0.
 IF threshold IS NULL OR target IS NULL OR target=0 OR scoring->>'variant'='excellence' AND scoring->>'excellence' IS NULL THEN RETURN NULL; END IF;
 IF scoring->>'method'='more' AND value<=threshold OR scoring->>'method'='less' AND value>=threshold THEN RETURN 0; END IF;
 -- Lower is better and a negative target each turn the ratio round; both together turn it back.
 flip:=(scoring->>'method'<>'more')<>(target<0);
 raw:=CASE WHEN flip THEN (1+(1-value/target))*100 ELSE value/target*100 END;
 IF scoring->>'variant'='excellence' THEN
  ceiling:=(scoring->>'excellence')::double precision;
  ceiling:=CASE WHEN flip THEN (1+(1-ceiling/target))*100 ELSE ceiling/target*100 END;
  RETURN greatest(0,least(raw,ceiling));
 END IF;
 IF raw<=0 THEN RETURN 0; END IF;
 RETURN CASE WHEN raw<=100 THEN raw ELSE 100+(raw-100)*(coalesce((scoring->>'multiple')::double precision,0)/100) END;
END $$;
REVOKE ALL ON FUNCTION app.assessment_kpi_score(numeric,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- OneHR pm_overall_mechanism_a and _b, and _kpi_lines_held: the weighted average of the scored lines, weights as percentages
-- and added line by line, OneHR's own order. Lines on more than one framework are never totalled.
CREATE FUNCTION app.assessment_kpi_overall(kpis jsonb) RETURNS double precision LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN count(DISTINCT mechanism)=1 AND sum(weight ORDER BY i) FILTER(WHERE score IS NOT NULL)>0
  THEN sum(score*weight ORDER BY i)/sum(weight ORDER BY i) FILTER(WHERE score IS NOT NULL) END
 FROM (SELECT i,k->'scoring'->>'mechanism' mechanism,(k->>'weightBp')::double precision/100 weight,app.assessment_kpi_score((k->>'actual')::numeric,k->'scoring') score
  FROM jsonb_array_elements(kpis) WITH ORDINALITY q(k,i)) l;
$$;
REVOKE ALL ON FUNCTION app.assessment_kpi_overall(jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- OneHR pm_label_for_value: the highest band whose start the score has met. No bands set, or a score below the first, is no band.
-- A score and a band's start are compared at 9 decimals, as OneHR does; the stored score is not rounded.
-- The score goes through text with every digit kept: a direct cast to numeric keeps only 15.
CREATE FUNCTION app.assessment_band_for(score double precision,minima jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp SET extra_float_digits=1 AS $$
 SELECT (ARRAY['UA','BE','ME','AE','OU'])[max(i)] FROM jsonb_array_elements_text(minima) WITH ORDINALITY q(v,i) WHERE round(score::text::numeric,9)>=round(v::numeric,9);
$$;
REVOKE ALL ON FUNCTION app.assessment_band_for(double precision,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The rating record as 0540 wrote it, with the self score and its band worked in double precision.
CREATE OR REPLACE FUNCTION app.assessment_rating_record_capture(wanted_review uuid,event text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r performance_onehr_review; cfg jsonb; snapshot jsonb; identity jsonb; effective jsonb; tiers jsonb;
 self_score double precision; covered numeric; total numeric; self_band text; mech text; minima jsonb;
 submitted integer; maximum numeric; average_score numeric; tc_self numeric; tc_reviewed numeric; tc_max numeric;
 w numeric; pct360 numeric; pcttech numeric; pct numeric; combined_max numeric; combined_score numeric; computed_pot text; minimum integer; closed boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(wanted_review::text,0));
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 IF r.review_id IS NULL OR NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) OR EXISTS(SELECT 1 FROM performance_assessment_rating_record rr WHERE rr.review_id=r.review_id AND rr.frozen_at IS NOT NULL) THEN RETURN false; END IF;
 SELECT c.policy,rc.status='closed' INTO cfg,closed FROM performance_onehr_cycle c JOIN review_cycle rc ON rc.id=c.cycle_id AND rc.tenant_id=c.tenant_id WHERE c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id;
 SELECT jsonb_build_object('employeeId',coalesce(e.employee_code,e.id::text),'name',p.full_name,'businessGroup',coalesce(bg.legal_name,co.legal_name),'company',co.legal_name,'department',d.name,'grade',r.grade,'title',pos.title) INTO identity
 FROM employment e JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id JOIN company co ON co.id=e.company_id AND co.tenant_id=e.tenant_id LEFT JOIN company bg ON bg.id=co.parent_company_id AND bg.tenant_id=e.tenant_id
 LEFT JOIN LATERAL (SELECT a.* FROM assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC,a.id LIMIT 1) a ON true
 LEFT JOIN department d ON d.id=a.department_id AND d.tenant_id=e.tenant_id LEFT JOIN position pos ON pos.id=a.position_id AND pos.tenant_id=e.tenant_id WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id;
 mech:=r.kpis->0->'scoring'->>'mechanism';
 SELECT sum((k->>'weightBp')::numeric),sum((k->>'weightBp')::numeric) FILTER(WHERE k->>'actual' IS NOT NULL),
 app.assessment_kpi_overall(r.kpis)
 INTO total,covered,self_score FROM jsonb_array_elements(r.kpis) k;
 minima:=CASE WHEN mech='A' THEN cfg->'aBands' ELSE (SELECT b->'minima' FROM jsonb_array_elements(cfg->'bBands') b WHERE b->>'companyId'=r.company_id::text) END;
 self_band:=app.assessment_band_for(self_score,minima);
 -- Self scores wait for submission: a saved or HR-filled figure gives no self score, band or coverage until the person submits.
 IF r.results_submitted_at IS NULL THEN self_score:=NULL;self_band:=NULL;covered:=NULL; END IF;
 SELECT coalesce(sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END),0) INTO maximum FROM jsonb_array_elements(r.statements) s;
 SELECT count(*),avg(app.onehr_adjusted_score(a.request_id,(SELECT sum(CASE WHEN a.answers->>(s->>'id')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END) FROM jsonb_array_elements(r.statements) s),maximum))
 INTO submitted,average_score FROM performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL;
 SELECT sum(CASE WHEN s->>'self'='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END),
 sum(CASE WHEN coalesce(s->>'manager',s->>'self')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END),
 sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END) INTO tc_self,tc_reviewed,tc_max FROM jsonb_array_elements(r.competencies) s;
 IF r.competency_status<>'reviewed' THEN tc_reviewed:=NULL; END IF;
 w:=coalesce((cfg->'weights'->>regexp_replace(r.grade,'^JG\s*','','i'))::numeric,10000);
 pct360:=100*average_score/nullif(maximum,0);pcttech:=100*tc_reviewed/nullif(tc_max,0);
 pct:=CASE WHEN pcttech IS NOT NULL AND w<10000 THEN (pct360*w+pcttech*(10000-w))/10000 ELSE pct360 END;
 combined_max:=CASE WHEN pcttech IS NOT NULL AND w<10000 THEN maximum+tc_max ELSE maximum END;
 combined_score:=pct*combined_max/100;
 computed_pot:=CASE WHEN pct IS NULL THEN NULL WHEN pct<=(cfg->>'lowMaxPct')::numeric THEN 'Low' WHEN pct<=(cfg->>'midMaxPct')::numeric THEN 'Mid' ELSE 'High' END;
 minimum:=app.onehr_360_minimum(r.grade,cfg);
 effective:=app.assessment_working_result(r.review_id);
 SELECT coalesce(jsonb_object_agg(q.tier,q.value),'{}'::jsonb) INTO tiers FROM (
  SELECT cs.tier,jsonb_build_object('performance',CASE WHEN app.assessment_calibration_axis_confirmed(cs.tier,ce.performance_locked_at,cs.performance_locked_at) OR cs.tier='final' THEN ce.performance END,
   'potential',CASE WHEN app.assessment_calibration_axis_confirmed(cs.tier,ce.potential_locked_at,cs.potential_locked_at) OR cs.tier='final' THEN ce.potential END) value
  FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id AND cs.tenant_id=ce.tenant_id WHERE ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id AND NOT(cs.tier='group' AND cs.mode='blend')
 ) q;
 snapshot:=identity||jsonb_build_object('mechanism',mech,'selfScore',self_score,'selfBand',self_band,'weightCovered',covered,'weightTotal',total,'managerScore',r.manager_score,'managerBand',r.manager_performance,
 'performance',effective->'performance','performanceSource',effective->'performanceSource','leadershipScore',average_score,'leadershipMax',nullif(maximum,0),'submitted',submitted,'valid',submitted>=minimum,
 'competencyStatus',CASE WHEN jsonb_array_length(r.competencies)>0 THEN r.competency_status END,'competencySelf',tc_self,'competencyReviewed',tc_reviewed,'competencyMax',tc_max,
 'potentialScore',combined_score,'potentialMax',nullif(combined_max,0),'potential360Pct',pct360,'potentialCompetencyPct',pcttech,'potentialBasis',CASE WHEN average_score IS NULL THEN 'none' WHEN pcttech IS NOT NULL AND w<10000 THEN 'combined' ELSE '360_only' END,
 'computedPotential',computed_pot,'potential',effective->'potential','potentialSource',effective->'potentialSource','tiers',tiers,
 'configuration',jsonb_build_object('lowMaxPct',cfg->'lowMaxPct','midMaxPct',cfg->'midMaxPct','weight360',w));
 INSERT INTO performance_assessment_rating_record(review_id,tenant_id,snapshot,last_event,recorded_by,frozen_at)
 VALUES(r.review_id,r.tenant_id,snapshot,event,app.current_user_id(),CASE WHEN closed THEN now() END)
 ON CONFLICT(review_id) DO UPDATE SET snapshot=excluded.snapshot,last_event=excluded.last_event,recorded_by=excluded.recorded_by,recorded_at=now(),frozen_at=excluded.frozen_at WHERE performance_assessment_rating_record.frozen_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app.assessment_rating_record_capture(uuid,text) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- OneHR pm_scale_error: may this scale be set? Completeness is app.assessment_scoring_ready's check, so a missing figure passes.
CREATE FUNCTION app.assessment_scale_valid(s jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE previous double precision; rate double precision; more boolean:=s->>'method'='more';
 threshold double precision; target double precision; excellence double precision; reach double precision;
BEGIN
 IF s->>'mechanism'='A' THEN
  FOR rate IN SELECT v::double precision FROM jsonb_array_elements_text(s->'rates') WITH ORDINALITY q(v,i) ORDER BY i LOOP
   IF rate IS NULL THEN RETURN true; END IF;
   IF previous IS NOT NULL AND (CASE WHEN more THEN rate<=previous ELSE rate>=previous END) THEN RETURN false; END IF;
   previous:=rate;
  END LOOP;
  RETURN true;
 END IF;
 threshold:=(s->>'threshold')::double precision;target:=(s->>'target')::double precision;excellence:=(s->>'excellence')::double precision;
 IF target IS NULL THEN RETURN true; END IF;
 IF target=0 THEN RETURN false; END IF;
 IF threshold IS NOT NULL AND (CASE WHEN more THEN threshold>=target ELSE threshold<=target END) THEN RETURN false; END IF;
 IF s->>'variant'='excellence' AND excellence IS NOT NULL THEN
  reach:=CASE WHEN (NOT more)<>(target<0) THEN (1+(1-excellence/target))*100 ELSE excellence/target*100 END;
  IF reach<100-1e-9 THEN RETURN false; END IF;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION app.assessment_scale_valid(jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A bad scale is refused when it is set, proposed or approved. A KPI already holding one can still take a result, be returned
-- and be corrected: only a line whose scale or setting stage changes is checked.
CREATE FUNCTION app.assessment_scale_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE before_kpis jsonb:=CASE WHEN TG_OP='UPDATE' THEN OLD.kpis ELSE '[]'::jsonb END;
BEGIN
 IF NEW.kpis IS NOT DISTINCT FROM before_kpis THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.kpis) k
  LEFT JOIN LATERAL (SELECT p FROM jsonb_array_elements(before_kpis) p WHERE p->>'id'=k->>'id' LIMIT 1) old_k ON true
  WHERE k->>'setting' IN ('proposed','approved')
   AND (k->'scoring' IS DISTINCT FROM old_k.p->'scoring' OR k->>'setting' IS DISTINCT FROM old_k.p->>'setting')
   AND NOT app.assessment_scale_valid(k->'scoring'))
 THEN RAISE EXCEPTION 'A KPI scale is out of order: correct its figures before proposing or approving it'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.assessment_scale_guard() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER onehr_scale_guard BEFORE INSERT OR UPDATE OF kpis ON performance_onehr_review FOR EACH ROW EXECUTE FUNCTION app.assessment_scale_guard();
--> statement-breakpoint
-- Records written before this migration: an unfrozen one of a person who has not submitted loses the self score, band and
-- coverage now, not at its next capture. Frozen records are never rewritten.
ALTER TABLE public.performance_assessment_rating_record NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE performance_assessment_rating_record rr SET snapshot=rr.snapshot||'{"selfScore":null,"selfBand":null,"weightCovered":null}'
 FROM performance_onehr_review r WHERE r.review_id=rr.review_id AND r.tenant_id=rr.tenant_id AND rr.frozen_at IS NULL AND r.results_submitted_at IS NULL;
--> statement-breakpoint
ALTER TABLE public.performance_assessment_rating_record FORCE ROW LEVEL SECURITY;
