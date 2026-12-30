-- The email to someone whose part opened again because Group People added a competency. The caller names the event, the
-- cycle and the subject only: the recipient and what changed are worked out here, and nothing about the queue comes back.

-- Whom it would go to: an active account with an address, never an administrator, a leaver or someone not taking part.
CREATE FUNCTION app.onehr_redo_recipient(p_review uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id FROM public.performance_onehr_review r
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
    JOIN public.app_user u ON u.person_id = p.id AND u.tenant_id = p.tenant_id AND u.archived_at IS NULL
    WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND btrim(coalesce(p.primary_email, '')) <> ''
      AND app.assessment_review_participates(r.review_id)
      AND NOT EXISTS (SELECT 1 FROM public.app_user a JOIN public.role_assignment g ON g.app_user_id = a.id AND g.tenant_id = a.tenant_id
        WHERE a.person_id = p.id AND a.tenant_id = p.tenant_id
          AND g.role::text IN ('super_admin', 'hr_admin', 'performance_comp_partner', 'performance_partner', 'bg_admin', 'bu_admin'))
    ORDER BY u.created_at, u.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_redo_recipient(uuid) FROM PUBLIC;--> statement-breakpoint

-- Of these added competencies, the ones the person still has to answer: none once a result is released.
CREATE FUNCTION app.onehr_redo_waiting(p_review uuid, p_ids text[]) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.item->>'id', 'title', coalesce(c.item->>'skillTitle', c.item->>'text')) ORDER BY c.i), '[]'::jsonb)
  FROM public.performance_onehr_review r, jsonb_array_elements(r.competencies) WITH ORDINALITY c(item, i)
  WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND app.onehr_cycle_admin(r.cycle_id)
    AND c.item->>'id' = ANY (p_ids) AND (r.competency_status = 'pending' OR c.item->>'addedOpen' = 'true')
    AND app.onehr_competency_add_open(r.review_id) AND app.onehr_redo_recipient(r.review_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id = r.review_id AND f.tenant_id = r.tenant_id AND f.performance_released_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.performance_assessment_release x WHERE x.review_id = r.review_id AND x.tenant_id = r.tenant_id
      AND (x.performance_released_at IS NOT NULL OR x.performance_leader_released_at IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y
      JOIN public.onehr_ye_cycle k ON k.tenant_id = y.tenant_id AND k.is_active = 1
      WHERE y.tenant_id = r.tenant_id AND y.employment_id = r.employment_id AND (
        EXISTS (SELECT 1 FROM public.onehr_ye_result_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = k.id AND z.subject_id = y.id AND z.kind = 'pm')
        OR EXISTS (SELECT 1 FROM public.onehr_ye_leader_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = k.id AND z.subject_id = y.id AND z.kind = 'pm')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_redo_waiting(uuid, text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_redo_waiting(uuid, text[]) TO ai_hr_app;--> statement-breakpoint

-- Whether the caller may make this change and it would email the person: the kind is on and they have started.
CREATE FUNCTION app.onehr_redo_email_goes(p_kind text, p_cycle uuid, p_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_kind = 'tc_add' AND EXISTS (SELECT 1 FROM public.performance_onehr_review r
    JOIN public.onehr_email_setting s ON s.tenant_id = r.tenant_id AND s.kind = 'redo_notice' AND s.is_on
    WHERE r.cycle_id = p_cycle AND r.employment_id = p_employment AND r.tenant_id = app.current_tenant_id()
      AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id) AND app.onehr_admin_ticked('competency.add', r.employment_id)
      AND app.assessment_competency_started(r.review_id) AND app.onehr_redo_recipient(r.review_id) IS NOT NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_redo_email_goes(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_redo_email_goes(text, uuid, uuid) TO ai_hr_app;--> statement-breakpoint

-- One email for what the caller added in this transaction, read from its own trail and the list itself. Its words are
-- laid out from the template when the queue is read and again just before it goes.
CREATE FUNCTION app.onehr_queue_redo_email(p_kind text, p_cycle uuid, p_employment uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_review uuid; v_items jsonb;
BEGIN
  IF NOT app.onehr_redo_email_goes(p_kind, p_cycle, p_employment) THEN RETURN; END IF;
  SELECT r.review_id INTO v_review FROM public.performance_onehr_review r
    WHERE r.cycle_id = p_cycle AND r.employment_id = p_employment AND r.tenant_id = app.current_tenant_id() FOR UPDATE;
  SELECT app.onehr_redo_waiting(v_review, array_agg(a->>'id')) INTO v_items
    FROM public.domain_event d, jsonb_array_elements(d.payload->'added') a
    WHERE d.tenant_id = app.current_tenant_id() AND d.aggregate_type = 'onehr' AND d.aggregate_id = v_review
      AND d.event_type = 'onehr.competency-added' AND d.actor_id = app.current_user_id() AND d.occurred_at = transaction_timestamp();
  IF coalesce(jsonb_array_length(v_items), 0) = 0 OR EXISTS (SELECT 1 FROM public.onehr_email_queue q
    WHERE q.tenant_id = app.current_tenant_id() AND q.kind = 'redo_notice' AND q.created_at = transaction_timestamp() AND q.detail->>'reviewId' = v_review::text) THEN RETURN; END IF;
  INSERT INTO public.onehr_email_queue (tenant_id, kind, recipient_user_id, subject, body_html, detail, batch, created_by)
  VALUES (app.current_tenant_id(), 'redo_notice', app.onehr_redo_recipient(v_review), '', '', jsonb_build_object('reviewId', v_review, 'event', p_kind, 'items', v_items),
    'redo_notice ' || to_char(transaction_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), app.current_user_id());
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_queue_redo_email(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_queue_redo_email(text, uuid, uuid) TO ai_hr_app;
