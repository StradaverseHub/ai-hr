-- What a unit's signing document reads besides the plan, its Budget and its signatures: the names on its lines and in its boxes, and what a frozen plan was
-- frozen with. Source: OneHR, source_module_commit_pdf (unit_doc_parts) and source_module_admin (frozen_open_gaps). For whoever reads that plan as a signer, and
-- the super admin; anyone else gets no row. Functions only.
-- What the plan check reads of one plan: its live lines only, in the check's order. The freeze (19828) and the signing document share it; no one calls it alone.
CREATE FUNCTION app.onehr_csf_plan_facts(plan integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'plan', jsonb_build_object('id', p.id, 'businessGroup', g.legal_name, 'company', c.legal_name, 'fy', p.fy, 'status', p.status,
      'signedBuAt', p.signed_bu_at, 'signedGceoAt', p.signed_gceo_at, 'signedEcAt', p.signed_ec_at),
    'facs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'number', f.number, 'name', f.name, 'weight', f.weight, 'groupStdFy', f.group_std_fy)
      ORDER BY f.sort, f.number), '[]') FROM public.onehr_csf_factor f WHERE f.tenant_id = p.tenant_id AND f.plan_id = p.id AND f.archived_at IS NULL),
    'kpis', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'factorId', k.factor_id, 'number', k.number, 'name', k.name, 'direction', k.direction, 'isGate', k.is_gate,
      'threshold', k.threshold, 'target', k.target, 'stretch', k.stretch, 'weight', k.weight, 'ownerUserId', k.owner_person_id, 'unit', k.unit, 'baseline', k.baseline,
      'definition', k.definition, 'sourceSystem', k.source_system, 'groupStdOrd', k.group_std_ord, 'baselineCheckedAt', k.baseline_checked_at,
      'groupUnitWeight', k.group_unit_weight, 'groupUnitOwn', k.group_unit_own::integer, 'ownerRoleText', k.owner_role_text)
      ORDER BY k.sort, k.number COLLATE "C"), '[]') FROM public.onehr_csf_kpi k
      WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.parent_kpi_id IS NULL AND k.archived_at IS NULL),
    'aps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'factorId', a.factor_id, 'number', a.number, 'name', a.name, 'ownerUserId', a.owner_person_id,
      'startOn', a.start_on, 'endOn', a.end_on, 'kpiId', a.kpi_id, 'weight', a.weight) ORDER BY a.sort, a.id), '[]') FROM public.onehr_csf_action a
      WHERE a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL),
    'inds', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'ownerUserId', i.owner_person_id, 'escalateToUserId', i.escalate_person_id)
      ORDER BY i.sort, i.id), '[]') FROM public.onehr_csf_indicator i WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND i.archived_at IS NULL),
    -- a KPI made of parts also carries the months of the parts that count
    'phased', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_array(coalesce(k.parent_kpi_id, k.id), m.month)), '[]') FROM public.onehr_csf_kpi k
      JOIN public.onehr_csf_kpi_month m ON m.tenant_id = k.tenant_id AND m.kpi_id = k.id AND m.plan_month IS NOT NULL
      WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL AND (k.parent_kpi_id IS NULL OR k.part_role IN ('scored', 'total'))),
    'active', (SELECT coalesce(jsonb_agg(o.id), '[]') FROM public.onehr_ye_person o WHERE o.tenant_id = p.tenant_id AND o.left_at IS NULL AND (
      EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL AND k.owner_person_id = o.id)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_action a WHERE a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL AND a.owner_person_id = o.id)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_indicator i WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND i.archived_at IS NULL AND i.owner_person_id = o.id))))
  FROM public.onehr_csf_plan p JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id
  JOIN public.company g ON g.tenant_id = c.tenant_id AND g.id = coalesce(c.parent_company_id, c.id)
  WHERE p.tenant_id = app.current_tenant_id() AND p.id = $1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_just_frozen() RETURNS TABLE (id integer, data jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, app.onehr_csf_plan_facts(p.id) FROM public.onehr_csf_plan p
  WHERE p.tenant_id = app.current_tenant_id() AND p.status = 'frozen' AND p.frozen_at >= now() AND p.updated_at = now() AND p.frozen_gaps IS NULL
  ORDER BY p.id
$$;--> statement-breakpoint
-- people: the owners on the plan's live lines, whoever agreed or signed it (a co-signer, a branch's manager and the group's own signers too), and who holds its
-- BU CEO seats now. gaps: the list kept at the freeze; facts: what the plan check reads today, only where that list has something in it.
CREATE FUNCTION app.onehr_csf_unit_doc(plan integer) RETURNS TABLE (people jsonb, gaps jsonb, facts jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH p AS MATERIALIZED (SELECT x.*, coalesce(c.parent_company_id, c.id) AS grp FROM public.onehr_csf_plan x JOIN public.company c ON c.tenant_id = x.tenant_id AND c.id = x.company_id
    WHERE x.tenant_id = app.current_tenant_id() AND x.id = $1 AND app.onehr_csf_flag('onehr_csf') AND (app.onehr_ye_super() OR x.id = ANY (app.onehr_csf_signer_plans())
      -- a branch manager's own copy is a narrower one: this is for whoever signs for the whole unit, its group or the company
      AND (NOT EXISTS (SELECT 1 FROM public.onehr_csf_branch_manager b WHERE b.tenant_id = x.tenant_id AND b.company_id = x.company_id AND b.person_id = app.onehr_csf_signer())
        OR app.onehr_csf_flag('onehr_csf_seats') AND (coalesce(app.onehr_csf_signer() = app.onehr_csf_approver(), false)
          OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', coalesce(c.parent_company_id, c.id)))
          OR EXISTS (SELECT 1 FROM (SELECT x.company_id AS id UNION SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = x.tenant_id AND s.plan_company_id = x.company_id
              AND app.onehr_csf_plan_unit(s.group_id, s.member_company_id, x.fy) = x.company_id) m WHERE app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', m.id))))))),
  -- a co-signer with a plan of its own signs that one, so what it agreed or signed is not this document's
  unit AS MATERIALIZED (SELECT p.company_id AS id, true AS ours FROM p UNION SELECT s.member_company_id, app.onehr_csf_plan_unit(p.grp, s.member_company_id, p.fy) = p.company_id
    FROM p JOIN public.onehr_csf_cosigner s ON s.tenant_id = p.tenant_id AND s.group_id = p.grp AND s.plan_company_id = p.company_id),
  who AS (
    SELECT unnest(ARRAY[f.owner_person_id, f.co_owner_person_id]) AS id FROM p JOIN public.onehr_csf_factor f ON f.tenant_id = p.tenant_id AND f.plan_id = p.id AND f.archived_at IS NULL
    UNION SELECT k.owner_person_id FROM p JOIN public.onehr_csf_kpi k ON k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL
    UNION SELECT a.owner_person_id FROM p JOIN public.onehr_csf_action a ON a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL
    UNION SELECT t.person_id FROM p JOIN public.onehr_csf_tick t ON t.tenant_id = p.tenant_id AND t.group_id = p.grp AND t.fy = p.fy AND t.cleared_at IS NULL AND (t.company_id IS NULL OR t.company_id IN (SELECT id FROM unit WHERE ours))
    UNION SELECT s.person_id FROM p JOIN public.onehr_csf_sign s ON s.tenant_id = p.tenant_id AND s.group_id = p.grp AND s.fy = p.fy AND s.cleared_at IS NULL AND (s.company_id IS NULL OR s.company_id IN (SELECT id FROM unit WHERE ours))
    UNION SELECT b.person_id FROM p JOIN public.onehr_csf_branch_commit b ON b.tenant_id = p.tenant_id AND b.company_id = p.company_id AND b.fy = p.fy AND b.cleared_at IS NULL
    UNION SELECT unnest(app.onehr_csf_seated('bu_ceo', unit.id)) FROM unit)
  SELECT (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.full_name, 'title', o.job_title) ORDER BY o.id), '[]')
      FROM public.onehr_ye_person o WHERE o.tenant_id = p.tenant_id AND o.id IN (SELECT id FROM who)),
    kept.gaps, CASE WHEN jsonb_array_length(kept.gaps) > 0 THEN app.onehr_csf_plan_facts(p.id) END
  FROM p CROSS JOIN LATERAL (SELECT CASE WHEN p.status = 'frozen' THEN coalesce(p.frozen_gaps, '[]') ELSE '[]' END AS gaps) kept
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_plan_facts(integer), app.onehr_csf_unit_doc(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_unit_doc(integer) TO ai_hr_app;
