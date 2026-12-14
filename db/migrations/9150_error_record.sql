-- Board a8305c22 (Security Center: Search Error ID), Part 1. Allocated 9090, renumbered 9150 (missed the 14 Dec batch; above 9110 and 477's provisional 9130).
-- One record per unexpected failure, under the Error ID the person saw (ERR-XXXX-XXXX). Closed values only (ADR-0146,
-- extended to the web app by ADR 2026-12-14 error records): no message text, no stack, no parameters, no query strings.
-- Two owner-only tables (row security on, no policy, no application grant) reached only through the definers below:
--  - app.error_record_capture: the failing request's own tenant transaction writes or counts its record;
--  - app.error_record_own_id: the person who hit a page error reads back the Error ID of their own record;
--  - app.error_record_page / _count / _detail / _notes / _modules: group administrators of the tenant read;
--  - app.error_record_review: group administrators add a note or change the status (append-only notes).
-- The original record never changes: a trigger refuses any update except the status, the occurrence count and the
-- last-seen time. No retention job yet: the retention period awaits the owner's decision (plan revision 1).
create table app.error_record (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references public.tenant(id),
 error_id text not null check(error_id ~ '^ERR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
 legacy_ref text check(legacy_ref ~ '^(DB-[SPDLVRBN]([A-Z]{2})?-[0-9A-F]{6}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$'),
 occurred_at timestamptz not null default statement_timestamp(),
 last_seen_at timestamptz not null default statement_timestamp(),
 occurrences integer not null default 1 check(occurrences between 1 and 1000000),
 company_id uuid references public.company(id),
 user_id uuid references public.app_user(id),
 person_id uuid references public.person(id),
 employment_id uuid references public.employment(id),
 role_snapshot text[] not null default '{}' check(cardinality(role_snapshot)<=20),
 module text not null check(module ~ '^[a-z][a-z0-9-]{0,39}$'),
 route_shape text not null check(route_shape ~ '^/[A-Za-z0-9/_.\[\]-]{0,199}$'),
 action_name text check(action_name ~ '^[A-Za-z0-9/_.\[\]#:()-]{1,200}$'),
 source text not null check(source in ('page','action','api','job','mobile')),
 kind text not null check(kind in ('system','permission','duplicate','linked','invalidValue','rule','nricDuplicate','busy','job_failed','timeout','unexpected')),
 reason_code text check(reason_code ~ '^[A-Z]{2}$'),
 digest_hash text check(digest_hash ~ '^[0-9a-f]{16}$'),
 fingerprint text not null check(fingerprint ~ '^[0-9a-f]{32}$'),
 app_version text check(app_version ~ '^[A-Za-z0-9._-]{1,64}$'),
 status text not null default 'new' check(status in ('new','investigating','resolved','not_fault')),
 status_changed_at timestamptz,
 status_changed_by uuid references public.app_user(id),
 unique (tenant_id,error_id),
 -- ADR-0174: the company is one of the record's own tenant's companies (same delete action as the single key).
 constraint error_record_company_tenant_fk foreign key (company_id,tenant_id) references public.company(id,tenant_id)
);
--> statement-breakpoint
create index error_record_tenant_time on app.error_record(tenant_id,occurred_at desc,id desc);
--> statement-breakpoint
create index error_record_tenant_legacy on app.error_record(tenant_id,legacy_ref) where legacy_ref is not null;
--> statement-breakpoint
create index error_record_own_digest on app.error_record(tenant_id,user_id,digest_hash,last_seen_at desc) where digest_hash is not null;
--> statement-breakpoint
create index error_record_tenant_company on app.error_record(tenant_id,company_id) where company_id is not null;
--> statement-breakpoint
alter table app.error_record enable row level security;
--> statement-breakpoint
revoke all on app.error_record from public,ai_hr_app;
--> statement-breakpoint
create table app.error_record_note (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references public.tenant(id),
 record_id uuid not null references app.error_record(id) on delete cascade,
 note_kind text not null check(note_kind in ('note','resolution','status')),
 from_status text check(from_status in ('new','investigating','resolved','not_fault')),
 to_status text check(to_status in ('new','investigating','resolved','not_fault')),
 body text check(body is null or char_length(body) between 1 and 2000),
 actor_user_id uuid not null references public.app_user(id),
 at timestamptz not null default statement_timestamp(),
 check(note_kind<>'status' or (from_status is not null and to_status is not null)),
 check(note_kind='status' or body is not null)
);
--> statement-breakpoint
create index error_record_note_record on app.error_record_note(record_id,at,id);
--> statement-breakpoint
alter table app.error_record_note enable row level security;
--> statement-breakpoint
revoke all on app.error_record_note from public,ai_hr_app;
--> statement-breakpoint
create function app.error_record_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
 if tg_table_name='error_record_note' then raise exception 'error record notes are append-only' using errcode='42501'; end if;
 if (new.id,new.tenant_id,new.error_id,new.legacy_ref,new.occurred_at,new.company_id,new.user_id,new.person_id,new.employment_id,
     new.role_snapshot,new.module,new.route_shape,new.action_name,new.source,new.kind,new.reason_code,new.digest_hash,new.fingerprint,new.app_version)
    is distinct from
    (old.id,old.tenant_id,old.error_id,old.legacy_ref,old.occurred_at,old.company_id,old.user_id,old.person_id,old.employment_id,
     old.role_snapshot,old.module,old.route_shape,old.action_name,old.source,old.kind,old.reason_code,old.digest_hash,old.fingerprint,old.app_version) then
  raise exception 'error records are immutable' using errcode='42501';
 end if;
 return new;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_guard() from public;
--> statement-breakpoint
create trigger error_record_immutable before update on app.error_record for each row execute function app.error_record_guard();
--> statement-breakpoint
create trigger error_record_note_append_only before update on app.error_record_note for each row execute function app.error_record_guard();
--> statement-breakpoint
-- The failing request's own tenant transaction (withTenant of its session). The same Error ID within the tenant is the
-- same failure (the ID is derived from the fingerprint and the minute, core/error-record.ts), so a repeat only counts.
-- The person, employment and company are the account's own: the employment current today, else the latest hired.
create function app.error_record_capture(p_error_id text,p_legacy_ref text,p_source text,p_kind text,p_reason text,p_module text,
 p_route text,p_action text,p_digest_hash text,p_fingerprint text,p_app_version text,p_roles text[],p_occurrences integer)
returns void language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
declare tid uuid:=app.current_tenant_id();uid uuid:=app.current_user_id();pid uuid;emp uuid;co uuid;
begin
 if tid is null then raise exception 'error_record_capture_refused' using errcode='42501'; end if;
 if p_occurrences is null or p_occurrences<1 or p_occurrences>10000 then raise exception 'error_record_capture_invalid' using errcode='22023'; end if;
 if uid is not null then
  select u.person_id into pid from public.app_user u where u.id=uid and u.tenant_id=tid;
  if not found then uid:=null; end if;
 end if;
 if pid is not null then
  select e.id,e.company_id into emp,co from public.employment e
  where e.person_id=pid and e.tenant_id=tid
  order by (e.hired_on<=current_date and (e.terminated_on is null or e.terminated_on>=current_date)) desc,e.hired_on desc,e.id
  limit 1;
 end if;
 insert into app.error_record(tenant_id,error_id,legacy_ref,company_id,user_id,person_id,employment_id,role_snapshot,module,route_shape,action_name,
  source,kind,reason_code,digest_hash,fingerprint,app_version,occurrences)
 values(tid,p_error_id,p_legacy_ref,co,uid,pid,emp,coalesce(p_roles,'{}'),p_module,p_route,p_action,p_source,p_kind,p_reason,p_digest_hash,p_fingerprint,
  p_app_version,p_occurrences)
 on conflict(tenant_id,error_id) do update set occurrences=least(app.error_record.occurrences+excluded.occurrences,1000000),last_seen_at=statement_timestamp()
  where app.error_record.fingerprint=excluded.fingerprint;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_capture(text,text,text,text,text,text,text,text,text,text,text,text[],integer) from public;
--> statement-breakpoint
grant execute on function app.error_record_capture(text,text,text,text,text,text,text,text,text,text,text,text[],integer) to ai_hr_app;
--> statement-breakpoint
-- The error screen asks for the Error ID of the person's own page error by its digest (never another account's record).
create function app.error_record_own_id(p_digest_hash text) returns text
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select r.error_id from app.error_record r
 where r.tenant_id=app.current_tenant_id() and app.current_user_id() is not null and r.user_id=app.current_user_id()
   and r.digest_hash=p_digest_hash and r.last_seen_at>statement_timestamp()-interval '15 minutes'
 order by r.last_seen_at desc limit 1
$$;
--> statement-breakpoint
revoke all on function app.error_record_own_id(text) from public;
--> statement-breakpoint
grant execute on function app.error_record_own_id(text) to ai_hr_app;
--> statement-breakpoint
-- Company delete (core/company-refs.ts): whether an error record names the company. Only the boolean, never the record.
-- A company with records always has employments too (the company is the account's employment's), so this refuses
-- nothing the employee check would allow.
create function app.error_record_company_in_use(p_company uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from app.error_record r where r.tenant_id=app.current_tenant_id() and r.company_id=p_company)
$$;
--> statement-breakpoint
revoke all on function app.error_record_company_in_use(uuid) from public;
--> statement-breakpoint
grant execute on function app.error_record_company_in_use(uuid) to ai_hr_app;
--> statement-breakpoint
-- Search Error ID is for the tenant's group administrators (the people who manage Password Policy).
create function app.error_record_reader_assert() returns void
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if app.current_tenant_id() is null or app.current_user_id() is null or app.is_group_admin() is not true then
  raise exception 'error_record_forbidden' using errcode='42501';
 end if;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_reader_assert() from public;
--> statement-breakpoint
-- One page of the list, newest first (or oldest first with p_backwards, for Previous and Last), after/before an anchor
-- row. p_search matches the Error ID or a legacy reference exactly (normalised by the caller). Names are read for the
-- page only (at most 201 rows).
create function app.error_record_page(p_search text,p_from timestamptz,p_to timestamptz,p_module text,p_route text,p_kind text,p_status text,
 p_company uuid,p_user text,p_employee text,p_anchor uuid,p_backwards boolean,p_limit integer)
returns table(id uuid,error_id text,legacy_ref text,occurred_at timestamptz,last_seen_at timestamptz,occurrences integer,module text,route_shape text,
 action_name text,source text,kind text,reason_code text,status text,company_name text,user_name text,user_email text,employee_name text,employee_code text)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare tid uuid:=app.current_tenant_id();a_at timestamptz;a_id uuid;
begin
 perform app.error_record_reader_assert();
 if p_limit is null or p_limit<1 or p_limit>201 then raise exception 'error_record_page_invalid' using errcode='22023'; end if;
 if p_anchor is not null then
  select r.occurred_at,r.id into a_at,a_id from app.error_record r where r.id=p_anchor and r.tenant_id=tid;
  if not found then return; end if;
 end if;
 return query
 select r.id,r.error_id,r.legacy_ref,r.occurred_at,r.last_seen_at,r.occurrences,r.module,r.route_shape,r.action_name,r.source,r.kind,r.reason_code,r.status,
  c.legal_name,up.full_name,up.primary_email,ep.full_name,e.employee_code
 from app.error_record r
 left join public.company c on c.id=r.company_id
 left join public.app_user u on u.id=r.user_id
 left join public.person up on up.id=u.person_id
 left join public.employment e on e.id=r.employment_id
 left join public.person ep on ep.id=r.person_id
 where r.tenant_id=tid
  and (p_search is null or r.error_id=p_search or r.legacy_ref=p_search)
  and (p_from is null or r.occurred_at>=p_from) and (p_to is null or r.occurred_at<p_to)
  and (p_module is null or r.module=p_module) and (p_route is null or r.route_shape like p_route||'%')
  and (p_kind is null or r.kind=p_kind) and (p_status is null or r.status=p_status)
  and (p_company is null or r.company_id=p_company)
  and (p_user is null or up.full_name ilike '%'||p_user||'%' or up.primary_email ilike '%'||p_user||'%')
  and (p_employee is null or ep.full_name ilike '%'||p_employee||'%' or e.employee_code ilike '%'||p_employee||'%')
  and (a_id is null or (case when p_backwards then (r.occurred_at,r.id)>(a_at,a_id) else (r.occurred_at,r.id)<(a_at,a_id) end))
 order by case when p_backwards then r.occurred_at end asc,case when p_backwards then r.id end asc,
  case when not p_backwards then r.occurred_at end desc,case when not p_backwards then r.id end desc
 limit p_limit;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_page(text,timestamptz,timestamptz,text,text,text,text,uuid,text,text,uuid,boolean,integer) from public;
--> statement-breakpoint
grant execute on function app.error_record_page(text,timestamptz,timestamptz,text,text,text,text,uuid,text,text,uuid,boolean,integer) to ai_hr_app;
--> statement-breakpoint
-- The number of matching records, stopped at p_cap+1 (the list shows "1,000+"), or exact when p_cap is null.
create function app.error_record_count(p_search text,p_from timestamptz,p_to timestamptz,p_module text,p_route text,p_kind text,p_status text,
 p_company uuid,p_user text,p_employee text,p_cap integer)
returns integer language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare tid uuid:=app.current_tenant_id();n integer;
begin
 perform app.error_record_reader_assert();
 select count(*)::integer into n from (
  select 1 from app.error_record r
  left join public.app_user u on u.id=r.user_id
  left join public.person up on up.id=u.person_id
  left join public.employment e on e.id=r.employment_id
  left join public.person ep on ep.id=r.person_id
  where r.tenant_id=tid
   and (p_search is null or r.error_id=p_search or r.legacy_ref=p_search)
   and (p_from is null or r.occurred_at>=p_from) and (p_to is null or r.occurred_at<p_to)
   and (p_module is null or r.module=p_module) and (p_route is null or r.route_shape like p_route||'%')
   and (p_kind is null or r.kind=p_kind) and (p_status is null or r.status=p_status)
   and (p_company is null or r.company_id=p_company)
   and (p_user is null or up.full_name ilike '%'||p_user||'%' or up.primary_email ilike '%'||p_user||'%')
   and (p_employee is null or ep.full_name ilike '%'||p_employee||'%' or e.employee_code ilike '%'||p_employee||'%')
  limit case when p_cap is null then null else p_cap+1 end
 ) matched;
 return n;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_count(text,timestamptz,timestamptz,text,text,text,text,uuid,text,text,integer) from public;
--> statement-breakpoint
grant execute on function app.error_record_count(text,timestamptz,timestamptz,text,text,text,text,uuid,text,text,integer) to ai_hr_app;
--> statement-breakpoint
-- The modules that have records, for the Module filter (at most 200).
create function app.error_record_modules() returns table(module text)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform app.error_record_reader_assert();
 return query select distinct r.module from app.error_record r where r.tenant_id=app.current_tenant_id() order by r.module limit 200;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_modules() from public;
--> statement-breakpoint
grant execute on function app.error_record_modules() to ai_hr_app;
--> statement-breakpoint
-- One record by its row id, Error ID or legacy reference, with the account's names and the status author.
create function app.error_record_detail(p_id uuid,p_search text)
returns table(id uuid,error_id text,legacy_ref text,occurred_at timestamptz,last_seen_at timestamptz,occurrences integer,module text,route_shape text,
 action_name text,source text,kind text,reason_code text,status text,status_changed_at timestamptz,status_changed_by_name text,role_snapshot text[],
 app_version text,company_name text,user_name text,user_email text,employee_name text,employee_code text)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare tid uuid:=app.current_tenant_id();
begin
 perform app.error_record_reader_assert();
 return query
 select r.id,r.error_id,r.legacy_ref,r.occurred_at,r.last_seen_at,r.occurrences,r.module,r.route_shape,r.action_name,r.source,r.kind,r.reason_code,r.status,
  r.status_changed_at,sp.full_name,r.role_snapshot,r.app_version,c.legal_name,up.full_name,up.primary_email,ep.full_name,e.employee_code
 from app.error_record r
 left join public.company c on c.id=r.company_id
 left join public.app_user u on u.id=r.user_id
 left join public.person up on up.id=u.person_id
 left join public.employment e on e.id=r.employment_id
 left join public.person ep on ep.id=r.person_id
 left join public.app_user su on su.id=r.status_changed_by
 left join public.person sp on sp.id=su.person_id
 where r.tenant_id=tid and ((p_id is not null and r.id=p_id) or (p_search is not null and (r.error_id=p_search or r.legacy_ref=p_search)))
 order by r.occurred_at desc limit 1;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_detail(uuid,text) from public;
--> statement-breakpoint
grant execute on function app.error_record_detail(uuid,text) to ai_hr_app;
--> statement-breakpoint
create function app.error_record_notes(p_id uuid)
returns table(id uuid,note_kind text,from_status text,to_status text,body text,actor_name text,actor_email text,at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 perform app.error_record_reader_assert();
 return query
 select n.id,n.note_kind,n.from_status,n.to_status,n.body,p.full_name,p.primary_email,n.at
 from app.error_record_note n
 join app.error_record r on r.id=n.record_id and r.tenant_id=n.tenant_id
 left join public.app_user u on u.id=n.actor_user_id
 left join public.person p on p.id=u.person_id
 where n.record_id=p_id and n.tenant_id=app.current_tenant_id()
 order by n.at,n.id limit 500;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_notes(uuid) from public;
--> statement-breakpoint
grant execute on function app.error_record_notes(uuid) to ai_hr_app;
--> statement-breakpoint
-- A group administrator adds a note or a resolution remark and/or changes the status. A status change writes its own
-- note row and an Audit Trail event (no note text in the event). Returns false when the record is not the tenant's.
create function app.error_record_review(p_id uuid,p_status text,p_note_kind text,p_body text) returns boolean
language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
declare tid uuid:=app.current_tenant_id();uid uuid:=app.current_user_id();rec app.error_record;
begin
 perform app.error_record_reader_assert();
 if app.login_blocked(uid) is not false then raise exception 'error_record_forbidden' using errcode='42501'; end if;
 if p_note_kind is not null and p_note_kind not in ('note','resolution') then raise exception 'error_record_review_invalid' using errcode='22023'; end if;
 if (p_note_kind is null)<>(p_body is null) then raise exception 'error_record_review_invalid' using errcode='22023'; end if;
 if p_status is null and p_body is null then raise exception 'error_record_review_invalid' using errcode='22023'; end if;
 select * into rec from app.error_record r where r.id=p_id and r.tenant_id=tid for update;
 if not found then return false; end if;
 if p_status is not null and p_status<>rec.status then
  update app.error_record set status=p_status,status_changed_at=statement_timestamp(),status_changed_by=uid where id=rec.id;
  insert into app.error_record_note(tenant_id,record_id,note_kind,from_status,to_status,actor_user_id)
  values(tid,rec.id,'status',rec.status,p_status,uid);
  insert into public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  values(tid,'error-record',rec.id,'error-record.status-changed','user',uid,jsonb_build_object('errorId',rec.error_id,'from',rec.status,'to',p_status));
 end if;
 if p_body is not null then
  insert into app.error_record_note(tenant_id,record_id,note_kind,body,actor_user_id) values(tid,rec.id,p_note_kind,p_body,uid);
  insert into public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  values(tid,'error-record',rec.id,'error-record.note-added','user',uid,jsonb_build_object('errorId',rec.error_id,'kind',p_note_kind));
 end if;
 return true;
end $$;
--> statement-breakpoint
revoke all on function app.error_record_review(uuid,text,text,text) from public;
--> statement-breakpoint
grant execute on function app.error_record_review(uuid,text,text,text) to ai_hr_app;
