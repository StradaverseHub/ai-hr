-- Board 66b9acc6, stage 2 — READ-ONLY switch rehearsal for migration 10320, in plain SQL.
--
-- The release coordinator runs it on an installation BEFORE 10320 is applied, as the migration owner, with no
-- application session settings, over read-only psql:
--
--   ssh aihr-staging '. /opt/ai-hr/.env.production; psql "$MIGRATION_DATABASE_URL" -X -qtA' < scripts/rehearse-holiday-group-year-ticks.sql
--
-- It writes nothing: one REPEATABLE READ / READ ONLY transaction, ONE set-based SELECT, then ROLLBACK. No temporary
-- tables, no functions created, no settings changed.
--
-- WHAT IT COMPARES (the same as core/holiday-group-year-rehearsal.ts, which runs the TypeScript resolver itself; the DB
-- test test/holiday-group-year-ticks-sql-66b9acc6.test.ts proves both print the same lines on fixtures with and
-- without differences). For every employment (not voided) of every tenant, over every year holding a holiday row of
-- the tenant, it compares the holiday rows of:
--   BEFORE — the pre-Stage-2 resolver (core/holidays.ts as on main): per day, the company that day (dated assignment
--            history, gap-filled with the current company, clamped to the tenure) and the holiday calendar that day
--            (the dated employment_holiday_calendar row, else the employment's own work state / group); then
--            Step 1 a company-wide calendar (company-scoped rows of the company or an ancestor in that year) is the
--            calendar; else a Custom group is its extra days and ticks; an Extended group is the gazette of its
--            states plus those; otherwise the gazette of the group's states (else the work state, else the company's
--            default state, else National only) plus the group chain's extra days and ticks. A linked group reads
--            its parent's Kind and states; the chain is the group and its parent.
--   AFTER  — the Stage-2 resolver with 10320's own rows (the SELECT below, verbatim from
--            core/holiday-group-year-ticks.ts) overlaid as ticks: a year in which the group itself holds a tick of
--            the company's country is SAVED and is exactly its ticks plus its own extra days; under a company-wide
--            calendar it is that calendar plus its own extra days plus its ticks (for a stored Standard/Extended
--            group only the ticks that are company- or group-scoped); an unsaved year keeps the BEFORE path, the
--            parent's ticks read with the overlay.
-- The known residual counts as a difference: a Standard/Extended group's hand-ticked gazette row no longer reaches
-- through a company-wide calendar.
--
-- OUTPUT (plain lines): per tenant, the same lines the TypeScript rehearsal prints (formatHolidayGroupYearRehearsal);
-- then up to 20 sample differences (ids and dates only, no names); then the totals; the LAST line is exactly
-- "RESULT: ZERO DIFFERENCE" or "RESULT: DIFFERENCES FOUND". Any differing employment-year means: do not apply 10320.
begin transaction isolation level repeatable read read only;
-- REHEARSAL BODY START
with
tk_new as (
  SELECT g.tenant_id, g.id AS holiday_group_id, h.id AS holiday_id
  FROM holiday_group g
  LEFT JOIN holiday_group p ON p.id = g.parent_group_id
  JOIN holiday h ON h.tenant_id = g.tenant_id
  WHERE (
      h.holiday_group_id = g.id
      OR (p.id IS NOT NULL AND h.holiday_group_id = p.id)
      OR EXISTS (
        SELECT 1 FROM holiday_group_holiday j
        WHERE j.holiday_id = h.id AND (j.holiday_group_id = g.id OR (p.id IS NOT NULL AND j.holiday_group_id = p.id))
      )
      OR (
        (CASE WHEN g.parent_group_id IS NOT NULL THEN p.archetype ELSE g.archetype END) <> 'custom'
        AND h.company_id IS NULL AND h.holiday_group_id IS NULL
        AND (
          h.state IS NULL
          OR coalesce(
            (SELECT bool_or(s.value = h.state::text)
             FROM jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(CASE WHEN g.parent_group_id IS NOT NULL THEN p.states ELSE g.states END) = 'array'
                    THEN (CASE WHEN g.parent_group_id IS NOT NULL THEN p.states ELSE g.states END)
                    ELSE '[]'::jsonb END) AS s(value)),
            false)
        )
      )
    )
    AND (
      EXISTS (
        SELECT 1 FROM holiday gz
        WHERE gz.tenant_id = h.tenant_id AND gz.country = h.country
          AND gz.company_id IS NULL AND gz.holiday_group_id IS NULL
          AND gz.holiday_date >= date_trunc('year', h.holiday_date)::date
          AND gz.holiday_date < (date_trunc('year', h.holiday_date) + interval '1 year')::date
      )
      OR EXISTS (
        SELECT 1 FROM holiday_group_holiday oj JOIN holiday oh ON oh.id = oj.holiday_id
        WHERE oj.holiday_group_id = g.id AND oh.country = h.country
          AND oh.holiday_date >= date_trunc('year', h.holiday_date)::date
          AND oh.holiday_date < (date_trunc('year', h.holiday_date) + interval '1 year')::date
      )
    )
),
-- 10320's rows with what the counts need.
ov as (
  select t.tenant_id, t.holiday_group_id as gid, t.holiday_id as hid, h.country,
         extract(year from h.holiday_date)::int as y,
         exists (select 1 from holiday_group_holiday j
                 where j.holiday_group_id = t.holiday_group_id and j.holiday_id = t.holiday_id) as already
  from tk_new t join holiday h on h.id = t.holiday_id
),
-- Ticks today (tk0) and after the switch (tk1 = today's plus 10320's).
tk0 as (select holiday_group_id as gid, holiday_id as hid from holiday_group_holiday),
tk1 as (select gid, hid from tk0 union select gid, hid from ov),
-- (group, country, year) holding a tick after the switch: a SAVED year.
saved1 as (
  select distinct k.gid, h.country, extract(year from h.holiday_date)::int as y
  from tk1 k join holiday h on h.id = k.hid
),
yrs as (select tenant_id, extract(year from holiday_date)::int as y from holiday group by 1, 2),
span as (
  select tenant_id, make_date(min(y), 1, 1) as w_from, make_date(max(y), 12, 31) as w_to, count(*)::bigint as ny,
         string_agg(y::text, ', ' order by y) as ylist
  from yrs group by tenant_id
),
grp as (
  select g.tenant_id, g.id, g.parent_group_id as pid,
         case when g.parent_group_id is not null then p.archetype::text else g.archetype::text end as eff_arch,
         case when g.parent_group_id is not null then p.states else g.states end as eff_states
  from holiday_group g left join holiday_group p on p.id = g.parent_group_id
),
grp_kind as (
  select tenant_id, id, coalesce(eff_arch, 'standard') as arch, pid is not null as has_parent,
         case when jsonb_typeof(eff_states) = 'array' then jsonb_array_length(eff_states) > 0 else false end as has_states
  from grp
),
emp as (
  select e.tenant_id, e.id as eid, e.company_id as cur_co, e.work_state::text as ews, e.holiday_group_id as egid,
         s.w_from, s.w_to, greatest(s.w_from, e.hired_on) as c_from, least(s.w_to, e.terminated_on) as c_to
  from employment e join span s on s.tenant_id = e.tenant_id
  where e.voided_at is null
),
-- Every day the company or the holiday calendar can change starts a piece; inside a piece both are fixed.
bnd as (
  select eid, c_from as b from emp where c_from <= c_to
  union
  select e.eid, x.b
  from emp e
  cross join lateral (
    select a.valid_from as b from assignment a where a.employment_id = e.eid and a.superseded_at is null
    union all select a.valid_to from assignment a where a.employment_id = e.eid and a.superseded_at is null and a.valid_to is not null
    union all select c.valid_from from employment_holiday_calendar c where c.employment_id = e.eid and c.superseded_at is null
    union all select c.valid_to from employment_holiday_calendar c where c.employment_id = e.eid and c.superseded_at is null and c.valid_to is not null
  ) x
  where e.c_from <= e.c_to and x.b > e.c_from and x.b <= e.c_to
),
piece as (
  select b.eid, b.b as p_from, coalesce(lead(b.b) over (partition by b.eid order by b.b) - 1, e.c_to) as p_to
  from bnd b join emp e on e.eid = b.eid
),
piece_prof as (
  select e.tenant_id, pc.eid, pc.p_from, pc.p_to,
         coalesce(ac.company_id, e.cur_co) as co,
         case when cal.found then cal.work_state else e.ews end as ws,
         case when cal.found then cal.holiday_group_id else e.egid end as gid
  from piece pc join emp e on e.eid = pc.eid
  left join lateral (
    select a.company_id from assignment a
    where a.employment_id = pc.eid and a.superseded_at is null and a.company_id is not null
      and a.valid_from <= pc.p_from and (a.valid_to is null or a.valid_to > pc.p_from)
    order by a.valid_from limit 1
  ) ac on true
  left join lateral (
    select true as found, c.work_state::text as work_state, c.holiday_group_id from employment_holiday_calendar c
    where c.employment_id = pc.eid and c.superseded_at is null
      and c.valid_from <= pc.p_from and (c.valid_to is null or pc.p_from < c.valid_to)
    order by c.valid_from, c.id limit 1
  ) cal on true
),
-- One calendar per (company, work state, group): the resolver's inputs.
prof as (
  select d.*,
         case when d.eff_states is not null and jsonb_typeof(d.eff_states) <> 'null'
              then case when jsonb_typeof(d.eff_states) = 'array' then array(select jsonb_array_elements_text(d.eff_states)) else '{}'::text[] end
              when nullif(d.ws, '') is not null then array[d.ws]
              when nullif(d.cds, '') is not null then array[d.cds]
              else '{}'::text[] end as s2_states,
         case when jsonb_typeof(d.eff_states) = 'array' then array(select jsonb_array_elements_text(d.eff_states)) else '{}'::text[] end as ext_states
  from (
    select distinct pp.tenant_id, pp.co, pp.ws, pp.gid, c.country, c.default_work_state::text as cds,
           g.pid, g.eff_arch, g.eff_states
    from piece_prof pp join company c on c.id = pp.co
    left join grp g on g.id = pp.gid
  ) d
),
cos as (select distinct tenant_id, co, country from prof),
-- Company-scoped rows of the company or an ancestor (the owner's helper, with the tenant passed in, as
-- app.is_company_descendant does under a session).
co_rows as (
  select c.co, hc.id as hid, extract(year from hc.holiday_date)::int as y
  from cos c join holiday hc on hc.tenant_id = c.tenant_id and hc.country = c.country and hc.company_id is not null
  where app.company_org_descendant_for_tenant(c.tenant_id, c.co, hc.company_id)
),
ovr as (select distinct co, y from co_rows),
ev as (
  select p.tenant_id, p.co, p.ws, p.gid, h.id as hid, h.holiday_date as d, x.y,
         case
           when o.co is not null then x.isco or x.chain_extra or x.t0c
           when p.gid is not null and p.eff_arch = 'custom' then x.chain_extra or x.t0c
           when p.gid is not null and p.eff_arch = 'extended' then x.gaz_ext or x.chain_extra or x.t0c
           else x.gaz_s2 or x.chain_extra or x.t0c
         end as in_before,
         case
           when p.gid is not null and sv.gid is not null then
             case when o.co is not null
                  then x.isco or x.own_extra or (x.own1 and (coalesce(p.eff_arch = 'custom', false) or x.scoped))
                  else x.own1 or x.own_extra end
           when o.co is not null then x.isco or x.chain_extra or x.t1c
           when p.gid is not null and p.eff_arch = 'custom' then x.chain_extra or x.t1c
           when p.gid is not null and p.eff_arch = 'extended' then x.gaz_ext or x.chain_extra or x.t1c
           else x.gaz_s2 or x.chain_extra or x.t1c
         end as in_after
  from prof p
  join holiday h on h.tenant_id = p.tenant_id and h.country = p.country
  left join ovr o on o.co = p.co and o.y = extract(year from h.holiday_date)::int
  left join co_rows cr on cr.co = p.co and cr.hid = h.id
  left join tk0 a0 on a0.gid = p.gid and a0.hid = h.id
  left join tk0 b0 on b0.gid = p.pid and b0.hid = h.id
  left join tk1 a1 on a1.gid = p.gid and a1.hid = h.id
  left join tk1 b1 on b1.gid = p.pid and b1.hid = h.id
  left join saved1 sv on sv.gid = p.gid and sv.country = p.country and sv.y = extract(year from h.holiday_date)::int
  cross join lateral (
    select extract(year from h.holiday_date)::int as y,
           cr.hid is not null as isco,
           coalesce(h.holiday_group_id = p.gid or h.holiday_group_id = p.pid, false) as chain_extra,
           coalesce(h.holiday_group_id = p.gid, false) as own_extra,
           (a0.hid is not null or b0.hid is not null) as t0c,
           (a1.hid is not null or b1.hid is not null) as t1c,
           a1.hid is not null as own1,
           (h.company_id is not null or h.holiday_group_id is not null) as scoped,
           (h.company_id is null and h.holiday_group_id is null
             and (h.state is null or h.state::text = any(case when jsonb_typeof(p.eff_states) = 'array' then array(select jsonb_array_elements_text(p.eff_states)) else '{}'::text[] end))) as gaz_ext,
           (h.company_id is null and h.holiday_group_id is null and (h.state is null or h.state::text = any(p.s2_states))) as gaz_s2
  ) x
),
dif as (select * from ev where in_before <> in_after),
emp_dif as (
  select pp.tenant_id, pp.eid, d.y, d.hid, d.d, d.in_before, d.in_after
  from dif d
  join piece_prof pp on pp.tenant_id = d.tenant_id and pp.co = d.co and pp.ws is not distinct from d.ws
    and pp.gid is not distinct from d.gid and d.d between pp.p_from and pp.p_to
),
emp_year_dif as (
  select tenant_id, eid, y,
         count(*) filter (where in_before and not in_after) as missing,
         count(*) filter (where in_after and not in_before) as extra
  from emp_dif group by 1, 2, 3
),
emp_kind as (
  select e.tenant_id, e.eid, k.gnow,
         case when k.gnow is null then 'none'
              when gk.id is null then 'unknown'
              else gk.arch || case when gk.has_parent then '+parent' else '' end || case when gk.has_states then '+states' else '' end
         end as kind
  from emp e
  cross join lateral (
    select coalesce(e.egid, (
      select c.holiday_group_id from employment_holiday_calendar c
      where c.employment_id = e.eid and c.superseded_at is null and c.holiday_group_id is not null
        and c.valid_from <= e.w_to and (c.valid_to is null or c.valid_to > e.w_from)
      order by c.valid_from desc, c.id desc limit 1)) as gnow
  ) k
  left join grp_kind gk on gk.id = k.gnow and gk.tenant_id = e.tenant_id
),
per_tenant as (
  select t.id as tid, s.ylist, coalesce(s.ny, 0) as ny,
         (select count(*) from grp_kind g where g.tenant_id = t.id) as g_total,
         (select count(*) from grp_kind g where g.tenant_id = t.id and g.arch not in ('extended', 'custom')) as g_std,
         (select count(*) from grp_kind g where g.tenant_id = t.id and g.arch = 'extended') as g_ext,
         (select count(*) from grp_kind g where g.tenant_id = t.id and g.arch = 'custom') as g_cus,
         (select count(*) from grp_kind g where g.tenant_id = t.id and g.has_parent) as g_par,
         (select count(*) from grp_kind g where g.tenant_id = t.id and g.has_states) as g_sta,
         (select count(*) from ov where ov.tenant_id = t.id and not ov.already) as ticks,
         (select count(distinct (ov.gid, ov.country, ov.y)) from ov where ov.tenant_id = t.id) as gyears,
         (select count(*) from emp where emp.tenant_id = t.id) as emps,
         (select count(*) from emp_kind k where k.tenant_id = t.id and k.gnow is not null) as emps_g,
         (select count(*) from emp_year_dif d where d.tenant_id = t.id) as differing,
         (select coalesce(sum(d.missing), 0) from emp_year_dif d where d.tenant_id = t.id) as missing,
         (select coalesce(sum(d.extra), 0) from emp_year_dif d where d.tenant_id = t.id) as extra
  from tenant t left join span s on s.tenant_id = t.id
),
kinds as (
  select d.tenant_id as tid, k.kind, count(*) as n
  from emp_year_dif d join emp_kind k on k.eid = d.eid
  group by 1, 2
),
out_lines as (
  select 1 as ord, tid, 1 as seq, '' as sub, 'tenant ' || tid::text as line from per_tenant
  union all select 1, tid, 2, '', '  loaded years: ' || coalesce(ylist, 'none') from per_tenant
  union all select 1, tid, 3, '', '  holiday groups: ' || g_total || ' (standard ' || g_std || ', extended ' || g_ext
    || ', custom ' || g_cus || '; with a parent ' || g_par || '; with Member States ' || g_sta || ')' from per_tenant
  union all select 1, tid, 4, '', '  10320 would insert ' || ticks || ' ticks and save ' || gyears || ' group-country-years' from per_tenant
  union all select 1, tid, 5, '', '  employments ' || emps || ' (with a holiday group ' || emps_g || '); employment-years compared '
    || (emps * ny) from per_tenant
  union all select 1, tid, 6, '', '  employment-years differing ' || differing || ' (holidays missing after ' || missing
    || ', extra after ' || extra || ')' from per_tenant
  union all select 1, tid, 7, kind || ',' || n, '    differing, current group ' || kind || ': ' || n from kinds
  union all select 1, tid, 8, '', '  RESULT: ' || case when differing = 0 then 'ZERO DIFFERENCE' else 'DIFFERENCES FOUND — do not switch' end
    from per_tenant
  union all select 2, null, s.rn::int, '', 'difference: tenant ' || s.tenant_id::text || ' employment ' || s.eid::text || ' year ' || s.y
    || ' date ' || s.d::text || ' holiday ' || s.hid::text || ' before ' || case when s.in_before then 'in' else 'out' end
    || ' after ' || case when s.in_after then 'in' else 'out' end
    from (select emp_dif.*, row_number() over (order by tenant_id, eid, d, hid) as rn from emp_dif) s where s.rn <= 20
  union all select 3, null, 1, '', 'all tenants: employment-years compared ' || coalesce(sum(emps * ny), 0) || ', differing '
    || coalesce(sum(differing), 0) from per_tenant
  union all select 4, null, 1, '', case when coalesce((select sum(differing) from per_tenant), 0) = 0
    then 'RESULT: ZERO DIFFERENCE' else 'RESULT: DIFFERENCES FOUND' end
)
select line from out_lines order by ord, tid, seq, sub collate "C";
-- REHEARSAL BODY END
rollback;
