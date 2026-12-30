import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {AuthRequiredError} from '../lib/auth-errors';
import {accessConfigurationNavigationAllowedSql} from './access-configuration-editor';
import {workforceNavigationAllowedSql} from './workforce-access';

/** Navigation hints share one statement snapshot. Protected pages and commands independently recheck authority.
 * 82748f92: `includePeopleGeneral` adds the People › Settings General hint (app.people_general_can_configure(), the
 * same function the General page and its card use) to the SAME statement, so the command bar never offers General
 * to an administrator its page would send home. No extra round trip and no Access lock (plain catalogue read).
 * Board 132ddc4b: `includeSupportDesk` (the support_tickets module is on) adds whether the viewer holds "Answer support
 * tickets" for any company (app.support_desk_company_ids, migration 10150, the function the desk page reads) to the
 * same statement, so the Support Desk row follows the permission, not a role name.
 * 6e7d2d2f: `includePayrollSubmission` (the payroll module is on) adds whether Payroll › Management Transaction Submission
 * has anything for the viewer (app.payroll_txn_my_page_available, migration 10480: access to submit, a configuration they
 * coordinate, or submissions of their own) to the SAME statement, so the frame costs no extra read.
 * Board 4972accf: `includeApiBuilder` adds whether the viewer holds "View API actions" for any company
 * (app.api_builder_company_ids, migration 10660, the function the API Builder pages read) to the same statement, so the
 * Settings › API Builder row follows the permission (System and HR Administrators hold it from installation, 10800). */
export function readShellNavigationAccess(ctx:SessionContext,includeWorkforce:boolean,includePeopleGeneral=false,includeSupportDesk=false,includePayrollSubmission=false,includeApiBuilder=false){
 if(!ctx.userId)throw new AuthRequiredError();
 return withTenant(ctx,async tx=>{
  const [row]=await tx.execute<{access_configuration:boolean;workforce:boolean;onboarded:boolean;people_general:boolean;support_desk:boolean;payroll_submission:boolean;api_builder:boolean}>(sql`select
   ${accessConfigurationNavigationAllowedSql} as access_configuration,
   ${includeWorkforce?workforceNavigationAllowedSql:sql`false`} as workforce,
   app.onboarding_status() as onboarded,
   ${includePeopleGeneral?sql`app.people_general_can_configure()`:sql`false`} as people_general,
   ${includeSupportDesk?sql`((app.principal_snapshot_current() and cardinality(app.support_desk_company_ids())>0) or app.onehr_ticket_desk(false))`:sql`false`} as support_desk,
   ${includePayrollSubmission?sql`app.payroll_txn_my_page_available()`:sql`false`} as payroll_submission,
   ${includeApiBuilder?sql`(app.principal_snapshot_current() and cardinality(app.api_builder_company_ids('integration.api_view'))>0)`:sql`false`} as api_builder`);
  return {
   accessConfigurationAvailable:row?.access_configuration===true,
   workforceAvailable:row?.workforce===true,
   onboarded:row?.onboarded===true,
   ...(includePeopleGeneral?{peopleGeneralConfigurable:row?.people_general===true}:{}),
   ...(includeSupportDesk?{supportDeskAvailable:row?.support_desk===true}:{}),
   ...(includePayrollSubmission?{myPayrollSubmissionAvailable:row?.payroll_submission===true}:{}),
   ...(includeApiBuilder?{apiBuilderAvailable:row?.api_builder===true}:{}),
  };
 });
}
