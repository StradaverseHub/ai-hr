-- Board 383bf151: Attendance Breakdown "Export to Excel" for All employees as a background file. One job kind, one
-- private parts table and two definers, modelled on 6980 (payroll transaction workbook) and 8930 (personnel details).
-- Access is the same company gate 8930 uses (app.access_workforce_projection_company), checked for EVERY company of the
-- job when a part is stored and when a part is read; the screen and the start action are behind the administrator gate.
-- A file that carries ringgit amounts names those companies on its receipt (result.amountCompanyIds) and is readable only
-- while each is still in the requester's payroll set (app.payroll_admin_company_ids(), read once per statement, 8210).
-- Only the job's creator can read it, for one day. No existing table, policy or grant changes.
insert into public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
values ('attendance_breakdown_export',null,'creator','{"from":"string","to":"string","locale":"string"}',4096,false);
--> statement-breakpoint
create table app.attendance_breakdown_export_part (
 job_id uuid not null references public.bulk_job(id) on delete cascade,
 part integer not null check(part>=0),
 content bytea not null check(octet_length(content) between 1 and 262144),
 expires_at timestamptz not null default statement_timestamp()+interval '1 day',
 primary key (job_id,part)
);
--> statement-breakpoint
create index attendance_breakdown_export_expiry on app.attendance_breakdown_export_part(expires_at);
--> statement-breakpoint
alter table app.attendance_breakdown_export_part enable row level security;
--> statement-breakpoint
revoke all on app.attendance_breakdown_export_part from public,ai_hr_app;
--> statement-breakpoint
create function app.attendance_breakdown_export_store(p_job uuid,p_part integer,p_content bytea)
returns void language plpgsql volatile security definer set search_path=pg_catalog,public,pg_temp as $$
declare job public.bulk_job;
begin
 job:=app.bulk_job_held(p_job);
 if job.kind<>'attendance_breakdown_export' or job.state<>'finalizing' or not app.bulk_job_access(p_job)
    or cardinality(job.company_ids)=0
    or exists(select from unnest(job.company_ids) as c(company_id) where not coalesce(app.access_workforce_projection_company(c.company_id),false)) then
  raise exception 'attendance_breakdown_export_write_refused' using errcode='42501';
 end if;
 if p_part=0 then
  delete from app.attendance_breakdown_export_part where job_id=p_job;
  delete from app.attendance_breakdown_export_part where ctid in (
   select ctid from app.attendance_breakdown_export_part where expires_at<=statement_timestamp() limit 1024
  );
 end if;
 insert into app.attendance_breakdown_export_part(job_id,part,content) values(p_job,p_part,p_content);
end $$;
--> statement-breakpoint
revoke all on function app.attendance_breakdown_export_store(uuid,integer,bytea) from public;
--> statement-breakpoint
grant execute on function app.attendance_breakdown_export_store(uuid,integer,bytea) to ai_hr_app;
--> statement-breakpoint
create function app.attendance_breakdown_export_read(p_job uuid,p_part integer)
returns bytea language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select p.content
 from app.attendance_breakdown_export_part p
 join public.bulk_job job on job.id=p.job_id
 where p.job_id=p_job and p.part=p_part and p.expires_at>statement_timestamp()
   and job.kind='attendance_breakdown_export' and job.state='completed'
   and job.tenant_id=app.current_tenant_id() and job.created_by=app.current_user_id()
   and app.bulk_job_access(job.id)
   and cardinality(job.company_ids)>0
   and not exists(select from unnest(job.company_ids) as c(company_id) where not coalesce(app.access_workforce_projection_company(c.company_id),false))
   and jsonb_typeof(job.result->'amountCompanyIds')='array'
   and not exists(
     select from jsonb_array_elements_text(job.result->'amountCompanyIds') as a(company_id)
     where not (a.company_id::uuid = any((select app.payroll_admin_company_ids())::uuid[]))
   )
$$;
--> statement-breakpoint
revoke all on function app.attendance_breakdown_export_read(uuid,integer) from public;
--> statement-breakpoint
grant execute on function app.attendance_breakdown_export_read(uuid,integer) to ai_hr_app;
