/** Migrations 8490 + 8510 — no Rewards function treats a VOIDED employment as a person.
 *
 * A voided employment (ADR-0157: an employee import reverted, or a rehire rolled back) keeps its hire date, company,
 * live assignment and pay. RLS on employment is not forced, so a Rewards definer owned by the table owner sees voided
 * rows unless it filters them. Every app.reward% function whose body reads employment must therefore either filter
 * voided rows (`voided_at IS NULL`) or be listed below with the reviewed reason it need not (8 December 2026 audit).
 * A new or restated function that reads employment fails here until it decides. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,migrateTestDb,owner} from './harness';

/** Reviewed: reads employment and needs no voided filter, with the reason. */
const UNFILTERED_REVIEWED=new Map<string,string>([
 ['app.reward_access_scope_rows(uuid)','Only employment join (org) starts from stored reward_org_seat rows for name/employed display; hiding would make the seat vanish. Void is ref'],
 ['app.reward_access_source_changed()','Change-detection trigger: maps a changed row to its person to bump an access epoch; voided rows must still bump (a void is itself a relevant'],
 ['app.reward_branch_ratings(integer)','pbps list starts from stored reward_org_seat rows and only fetches the person name; seats cannot reference a voided employment.'],
 ['app.reward_current_source(uuid,uuid)','Starts from the stored reward_entry for (unit, employment) and fetches its current pay source; entries cannot reference a voided employment.'],
 ['app.reward_data_issues(uuid[])','Both employment joins (placed, peers) start from stored reward_entry rows by employment_id for display/check attributes; filtering would dro'],
 ['app.reward_er_case_backfill()','Starts from stored reward_entry rows and only reads e.company_id; entries cannot reference a voided employment (void refused), one-off backf'],
 ['app.reward_er_case_close(uuid,integer,text)','Only reads the person name for the stored reward_er_case.employment_id (display); hiding would blank the log label.'],
 ['app.reward_er_case_list(integer,text,uuid,uuid,text,integer,integer,date)','Only join starts from stored reward_er_case rows for display (name/code); hiding would make cases vanish.'],
 ['app.reward_member_people_fingerprint(uuid,uuid)','Fingerprint / change detection over the person’s employments; left as is per brief.'],
 ['app.reward_onehr_source(uuid,uuid,integer)','Read-only fetch that starts from a stored performance_onehr_result row for one employment, gated by an existing reward_entry (or admin); no '],
 ['app.reward_org_readiness_facts(uuid,date)','Only employment join (seat) starts from stored reward_org_seat rows to read person_id; void is refused while a seat references the employmen'],
 ['app.reward_org_route(uuid,date)','Both employment joins start from stored reward_org_seat (seat CTE) and reward_entry (senior CTE) rows for display; hiding would make stored '],
 ['app.reward_person_history(uuid,uuid)','Starts from the stored reward_entry by employment_id (self-check/display); hiding would make the entry history vanish.'],
 ['app.reward_review_activity_changes(uuid[],uuid,uuid)','Only reference is a self-exclusion NOT EXISTS from a stored reward_entry’s employment; filtering voided would weaken the self guard.'],
 ['app.reward_team_people(uuid)','Both references start from stored rows: reward_entry.employment_id (self-exclusion/display) and the stored successorEmploymentId display; hi'],
 ['app.reward_yer_population(integer)','Population comes from stored reward_entry rows; employment is a LEFT JOIN for display attributes only.'],
 ['app.reward_architecture_for_source(uuid,uuid,uuid,date)','ai_hr_reward_setup_reader: reward_setup_employment_source hides voided rows (8490)'],
 ['app.reward_create_planned_unit_bound(uuid,uuid,uuid)','ai_hr_reward_setup_reader: reward_setup_employment_source hides voided rows (8490)'],
 ['app.reward_source_org_tags(uuid,date)','ai_hr_reward_setup_reader: reward_setup_employment_source hides voided rows (8490)'],
 ['app.reward_uploaded_snapshot_roster(uuid,date)','ai_hr_reward_setup_reader: reward_setup_employment_source hides voided rows (8490)'],
 ['app.reward_upload_checker_recipients(uuid)','ai_hr_reward_upload_reader: reward_upload_notice_employment hides voided rows (8510)'],
 ['app.reward_uploaded_source_current_internal(uuid,uuid)','ai_hr_reward_upload_reader: reward_upload_notice_employment hides voided rows (8510)'],
 ['app.reward_senior_source_current(uuid,uuid)','ai_hr_rewards_post_reader: its policy reaches only employments with a draft review entry, which a void refuses'],
]);
/** Patched by 8510 at exact anchors (8490 covers the roster, the creator and IR / ER cases). */
const PATCHED_8510=[
 'app.reward_access_account_notice_valid(notification)',
 'app.reward_access_backfill_plan(uuid)',
 'app.reward_access_candidate_eligible(uuid,uuid,text)',
 'app.reward_access_candidate_visible(uuid,uuid)',
 'app.reward_access_current_bu(uuid,uuid,uuid,uuid,date)',
 'app.reward_access_project(uuid,uuid,uuid[])',
 'app.reward_access_project_account_suspension(uuid)',
 'app.reward_access_suspension_recipients(uuid)',
 'app.reward_confidentiality_floors(uuid,uuid[],date)',
 'app.reward_config_architecture_for_source(uuid,uuid,uuid,date)',
 'app.reward_config_change_recipients(uuid)',
 'app.reward_config_created_unit_source(uuid)',
 'app.reward_config_editor_companies()',
 'app.reward_config_onehr_source(uuid,uuid,integer)',
 'app.reward_config_source_org_tags(uuid,date)',
 'app.reward_cycle_company_facts(uuid,date,uuid[],boolean)',
 'app.reward_cycle_readiness(uuid,date)',
 'app.reward_data_sync_recipients(uuid,boolean)',
 'app.reward_er_case_upload_check(jsonb,date)',
 'app.reward_group_ec_direct_reports(uuid)',
 'app.reward_group_grant_people()',
 'app.reward_group_person_eligible(uuid)',
 'app.reward_history_shape()',
 'app.reward_history_upload_context(uuid,text[])',
 'app.reward_history_upload_subject(uuid,uuid)',
 'app.reward_member_state(uuid)',
 'app.reward_notification_recipients(uuid,text)',
 'app.reward_offcycle_opened_recipients(uuid)',
 'app.reward_org_employee_search(text,date)',
 'app.reward_org_seat_set(uuid,text,uuid,uuid,date)',
 'app.reward_policy_pair_valid(uuid,uuid,uuid,boolean)',
 'app.reward_pool_notification_recipients(uuid)',
 'app.reward_preparation_notification_recipients(uuid,text,boolean)',
 'app.reward_record_person_history(uuid,jsonb)',
 'app.reward_review_cancel_recipients(uuid)',
 'app.reward_review_plan_company_recipients(uuid)',
 'app.reward_review_plan_population(integer,date)',
 'app.reward_review_plan_rebind_recipients(uuid)',
 'app.reward_review_plan_rows(integer)',
 'app.reward_scope_grant_save(uuid,integer,uuid,uuid,text,uuid,boolean,uuid[],uuid[],date,date,text,text)',
 'app.reward_validate_links()',
 'app.reward_yer_upload_facts(integer,text[])',
];

// A bound parameter: inside the tagged template \s, \. and \M would lose their backslashes.
const EMPLOYMENT_READ=String.raw`(FROM|JOIN|from|join)\s+(public\.)?employment\M`;

beforeAll(migrateTestDb,600_000);afterAll(closeAll);

describe('Rewards and voided employments (8490 + 8510)',()=>{
 it('every Rewards function that reads employment filters voided rows or is reviewed',async()=>{
  const rows=await owner.client<{fn:string}[]>`select p.oid::regprocedure::text as fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='app' and p.proname like 'reward%' and p.prosrc ~ ${EMPLOYMENT_READ} and position('voided_at' in p.prosrc)=0 order by 1`;
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.map(r=>r.fn).filter(fn=>!UNFILTERED_REVIEWED.has(fn))).toEqual([]);
 });

 it('installs the 8510 filters',async()=>{
  const rows=await owner.client<{fn:string;filtered:boolean}[]>`select p.oid::regprocedure::text as fn,position('voided_at IS NULL' in p.prosrc)>0 as filtered
   from pg_proc p where p.oid::regprocedure::text=any(${PATCHED_8510}::text[])`;
  // app.reward_review_cancel_recipients is 8430's (PR 446) and exists only where 8430 is installed.
  expect(rows.length).toBeGreaterThanOrEqual(PATCHED_8510.length-1);
  expect(rows.filter(r=>!r.filtered)).toEqual([]);
 });

 it('the reader-role policies hide voided rows',async()=>{
  const rows=await owner.client<{name:string;qual:string}[]>`select polname as name,pg_get_expr(polqual,polrelid) as qual from pg_policy
   where polrelid='public.employment'::regclass and polname in ('reward_setup_employment_source','reward_upload_notice_employment') order by 1`;
  expect(rows.map(r=>r.name)).toEqual(['reward_setup_employment_source','reward_upload_notice_employment']);
  for(const r of rows)expect(r.qual,r.name).toContain('voided_at IS NULL');
 });
});
