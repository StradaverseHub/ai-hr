/** Board 94b2edd0 — what adding rows to a switch-over check costs (migration 10440), measured without a clock.
 *
 * The cost that grew was the signed-in person's companies, worked out again for every row added: 200 accepted differences took
 * seconds for an administrator of one company, or of 71 granted one by one. The measure is therefore how many times the
 * database worked them out (track_functions), which is the same on any machine. PREVIOUS_ROW_GUARD puts the first draft of the
 * guard back, inside a transaction that is rolled back, so a test shows that its measure sees that cost. The first draft of
 * the Overtime Setting's guard asked for the company's switch on every row in the same way, which cost the same in a company
 * that has one, so in the switch-over itself: PREVIOUS_SETTING_GUARD. */
import {sql} from 'drizzle-orm';
import type {Tx} from '../../db/client';
import {calls} from './payroll-read-access';

/** Everything that answers "which companies does this person administer" and "are they still who they signed in as". */
const ACCESS_FUNCTIONS=['admin_company_ids','payroll_admin_company_ids','is_admin_for','can_admin_payroll_for','attendance_policy_principal_current','principal_snapshot_current'];
/** How often the person's companies were worked out, and every access answer together, so far in this transaction. */
export async function accessCalls(tx:Tx):Promise<{companies:number;all:number}>{
 return {companies:await calls(tx,['admin_company_ids']),all:await calls(tx,ACCESS_FUNCTIONS)};
}

const GUARDED=['overtime_rules_comparison_line','overtime_rules_comparison_amount','overtime_rules_comparison_acceptance'];
const PREVIOUS_ROW_GUARD=[`create function app.fixture_previous_comparison_row_guard() returns trigger language plpgsql
 set search_path=pg_catalog,public,pg_temp as $$
declare report public.overtime_rules_comparison;
begin
 select * into report from public.overtime_rules_comparison where id=new.comparison_id and tenant_id=new.tenant_id and company_id=new.company_id;
 if not found then raise exception 'The switch-over check is outside your administrator scope' using errcode='42501';end if;
 if tg_table_name='overtime_rules_comparison_acceptance' then
  if report.completed_at is null or not exists(select 1 from public.overtime_rules_comparison_line l
   where l.comparison_id=new.comparison_id and l.employment_id=new.employment_id and l.differs) then
   raise exception 'Accept a difference of a finished check' using errcode='23514';end if;
 elsif report.completed_at is not null or report.created_by_user_id is distinct from app.current_user_id() then
  raise exception 'A finished check keeps its figures' using errcode='23514';end if;
 return new;
end $$`,...GUARDED.flatMap(table=>[`drop trigger ${table}_guard on public.${table}`,
 `create trigger ${table}_guard before insert on public.${table} for each row execute function app.fixture_previous_comparison_row_guard()`])];
/** Only inside an application-role transaction of the owner's connection that is rolled back (asApp). */
export async function withPreviousRowGuard(tx:Tx){
 await tx.execute(sql`set local role none`);
 for(const statement of PREVIOUS_ROW_GUARD)await tx.execute(sql.raw(statement));
 await tx.execute(sql`set local role ai_hr_app`);
}
const PREVIOUS_SETTING_GUARD=[`create function app.fixture_previous_switch_row_guard() returns trigger language plpgsql
 set search_path=pg_catalog,public,pg_temp as $$
declare prior jsonb;
begin
 if new.policy->'version'='2'::jsonb then
  select r.policy into prior from public.attendance_group_policy_revision r where r.tenant_id=new.tenant_id and r.company_id=new.company_id and r.rule_id=new.rule_id order by r.ordinal desc limit 1;
  if prior->'version'='1'::jsonb and not exists(select 1 from public.overtime_rules_switch s
   where s.tenant_id=new.tenant_id and s.company_id=new.company_id and s.effective_from<=new.effective_from) then
   raise exception 'Switch this company over before its overtime rules come from Overtime Patterns' using errcode='23514';end if;
 elsif exists(select 1 from public.overtime_rules_switch s where s.tenant_id=new.tenant_id and s.company_id=new.company_id) then
  raise exception 'This company takes its overtime rules from Overtime Patterns' using errcode='23514';end if;
 return new;
end $$`,'drop trigger attendance_policy_switch_rows_guard on public.attendance_group_policy_revision',
 'create trigger attendance_policy_switch_rows_guard before insert on public.attendance_group_policy_revision for each row execute function app.fixture_previous_switch_row_guard()'];
/** As withPreviousRowGuard, for a save of the Overtime Setting. */
export async function withPreviousSettingGuard(tx:Tx){
 await tx.execute(sql`set local role none`);
 for(const statement of PREVIOUS_SETTING_GUARD)await tx.execute(sql.raw(statement));
 await tx.execute(sql`set local role ai_hr_app`);
}
