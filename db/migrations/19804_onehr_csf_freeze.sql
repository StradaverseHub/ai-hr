-- OneHR CSF port: a signature stamps its plans, the status follows the stamps, and the last one needed freezes the plan.
-- Source: OneHR, source_module_commit (sign, _settle, _settle_freeze) and source_module_admin (_freeze_body). The same rule is in csf-signing.ts; change both
-- together. Only a signature's own insert runs this: the app has no way to set a status, a stamp or target_signed.

-- The freeze's own marks (target_signed, the original dates) are no line change, and the app has no grant on them: the line
-- guard and the Changes log are for the columns a person fills.
DROP TRIGGER onehr_csf_kpi_guard ON public.onehr_csf_kpi;--> statement-breakpoint
CREATE TRIGGER onehr_csf_kpi_guard BEFORE INSERT ON public.onehr_csf_kpi FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_guard('kpi');--> statement-breakpoint
CREATE TRIGGER onehr_csf_kpi_guard_change BEFORE UPDATE ON public.onehr_csf_kpi FOR EACH ROW
  WHEN (to_jsonb(NEW) - 'target_signed' IS DISTINCT FROM to_jsonb(OLD) - 'target_signed') EXECUTE FUNCTION app.onehr_csf_line_guard('kpi');--> statement-breakpoint
DROP TRIGGER onehr_csf_kpi_log ON public.onehr_csf_kpi;--> statement-breakpoint
CREATE TRIGGER onehr_csf_kpi_log AFTER INSERT ON public.onehr_csf_kpi FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('kpi');--> statement-breakpoint
CREATE TRIGGER onehr_csf_kpi_log_change AFTER UPDATE ON public.onehr_csf_kpi FOR EACH ROW
  WHEN (to_jsonb(NEW) - 'target_signed' IS DISTINCT FROM to_jsonb(OLD) - 'target_signed') EXECUTE FUNCTION app.onehr_csf_line_log('kpi');--> statement-breakpoint
DROP TRIGGER onehr_csf_action_guard ON public.onehr_csf_action;--> statement-breakpoint
CREATE TRIGGER onehr_csf_action_guard BEFORE INSERT ON public.onehr_csf_action FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_guard('ap');--> statement-breakpoint
CREATE TRIGGER onehr_csf_action_guard_change BEFORE UPDATE ON public.onehr_csf_action FOR EACH ROW
  WHEN (to_jsonb(NEW) - '{original_start_on,original_end_on}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{original_start_on,original_end_on}'::text[]) EXECUTE FUNCTION app.onehr_csf_line_guard('ap');--> statement-breakpoint
DROP TRIGGER onehr_csf_action_log ON public.onehr_csf_action;--> statement-breakpoint
CREATE TRIGGER onehr_csf_action_log AFTER INSERT ON public.onehr_csf_action FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('ap');--> statement-breakpoint
CREATE TRIGGER onehr_csf_action_log_change AFTER UPDATE ON public.onehr_csf_action FOR EACH ROW
  WHEN (to_jsonb(NEW) - '{original_start_on,original_end_on}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{original_start_on,original_end_on}'::text[]) EXECUTE FUNCTION app.onehr_csf_line_log('ap');--> statement-breakpoint

CREATE FUNCTION app.onehr_csf_sign_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p record;
  ec record;
  no_bg boolean := app.onehr_csf_bg_skipped(NEW.group_id, NEW.fy);
  no_bu boolean;
  want text;
  dated integer;
BEGIN
  SELECT s.person_id, s.user_id INTO ec FROM public.onehr_csf_sign s WHERE s.tenant_id = NEW.tenant_id AND s.group_id = NEW.group_id AND s.fy = NEW.fy AND s.role = 'ec' AND s.cleared_at IS NULL;
  FOR p IN SELECT g.id, g.company_id, g.status FROM app.onehr_csf_group_plans(NEW.group_id, NEW.fy) g WHERE g.status <> 'frozen' ORDER BY g.company_id LOOP
    -- a signature stamps its own unit, or every unit still open in its group; another unit moves only once the approver has signed
    CONTINUE WHEN NEW.company_id IS NOT NULL AND NEW.company_id <> p.company_id AND ec.person_id IS NULL;
    -- a line being changed finishes first, so what is signed is what is frozen
    PERFORM 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = NEW.tenant_id AND x.id = p.id FOR UPDATE;
    IF NEW.company_id IS NULL OR NEW.company_id = p.company_id THEN
      UPDATE public.onehr_csf_plan x SET
        signed_bu_by = CASE NEW.role WHEN 'bu' THEN NEW.person_id ELSE x.signed_bu_by END, signed_bu_at = CASE NEW.role WHEN 'bu' THEN now() ELSE x.signed_bu_at END,
        signed_gceo_by = CASE NEW.role WHEN 'gceo' THEN NEW.person_id ELSE x.signed_gceo_by END, signed_gceo_at = CASE NEW.role WHEN 'gceo' THEN now() ELSE x.signed_gceo_at END,
        signed_ec_by = CASE NEW.role WHEN 'ec' THEN NEW.person_id ELSE x.signed_ec_by END, signed_ec_at = CASE NEW.role WHEN 'ec' THEN now() ELSE x.signed_ec_at END,
        updated_at = now()
      WHERE x.tenant_id = NEW.tenant_id AND x.id = p.id;
    END IF;
    no_bu := NOT app.onehr_csf_bu_step(NEW.group_id, p.company_id, NEW.fy);
    SELECT CASE WHEN (x.signed_bu_at IS NOT NULL OR no_bu) AND (x.signed_gceo_at IS NOT NULL OR no_bg) AND x.signed_ec_at IS NOT NULL THEN 'signed' ELSE 'draft' END
      INTO want FROM public.onehr_csf_plan x WHERE x.tenant_id = NEW.tenant_id AND x.id = p.id;
    IF want <> p.status THEN
      UPDATE public.onehr_csf_plan x SET status = want, updated_at = now() WHERE x.tenant_id = NEW.tenant_id AND x.id = p.id;
      INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
        VALUES (NEW.tenant_id, NEW.person_id, 'csf_plan_status', format('plan:%s · status: %s -> %s', p.id, p.status, want));
    END IF;
    -- the approver's signature alone, with no CEO below to sign, freezes nothing
    CONTINUE WHEN want <> 'signed' OR ec.person_id IS NULL OR (no_bg AND no_bu);
    UPDATE public.onehr_csf_action a SET original_start_on = a.start_on, original_end_on = a.end_on WHERE a.tenant_id = NEW.tenant_id AND a.plan_id = p.id;
    GET DIAGNOSTICS dated = ROW_COUNT;
    UPDATE public.onehr_csf_kpi k SET target_signed = CASE WHEN k.target IS NULL THEN 0 ELSE 1 END WHERE k.tenant_id = NEW.tenant_id AND k.plan_id = p.id;
    UPDATE public.onehr_csf_plan x SET status = 'frozen', frozen_by = ec.user_id, frozen_at = now(), updated_at = now() WHERE x.tenant_id = NEW.tenant_id AND x.id = p.id;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      VALUES (NEW.tenant_id, NEW.person_id, 'csf_plan_status', format('plan:%s · status: signed -> frozen · frozen by the commitment signing; %s action plan(s): start and end dates kept as their original dates', p.id, dated));
  END LOOP;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_sign_settle() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_csf_sign_settle AFTER INSERT ON public.onehr_csf_sign FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_settle();
