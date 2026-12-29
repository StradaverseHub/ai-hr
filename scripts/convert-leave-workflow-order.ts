/**
 * 86f2a191 — MOVES ONE ACCOUNT'S LEAVE APPROVAL WORKFLOWS TO THE ORDERED LIST, for operators. A dry run unless told to apply.
 *
 *   node --import tsx scripts/convert-leave-workflow-order.ts --tenant=<uuid>                     # dry run: counts, and what is in the way
 *   node --import tsx scripts/convert-leave-workflow-order.ts --tenant=<uuid> --names             # the same, with the workflows' names
 *   node --import tsx scripts/convert-leave-workflow-order.ts --tenant=<uuid> --apply             # writes, when nothing is in the way
 *
 * The dry run does the same writes and the same comparison of every employee as the real one, and rolls them back
 * (core/leave-workflow-conversion.ts). It holds the configuration locks while it runs, so an application or a settings save made at that
 * moment is asked to try again: run it at a quiet hour. When somebody else holds the lock it says so and stops.
 *
 * ONE DIFFERENCE REFUSES THE CONVERSION. The output then lists the employment ids whose approvers or CC people would change. It is the
 * owner's decision what to do with such an account; nothing here writes round it. Running it again after it was applied changes nothing.
 *
 * It prints no name of a person, a company or a leave type. A run against a customer's installation needs the owner's permission.
 *
 * ENV: DATABASE_URL (the application role). The context is a system hr_admin principal of the named tenant, so row security limits every
 * read and write to that tenant. Exit code: 0 done or ready, 1 refused or failed, 2 wrong use.
 */
import { pathToFileURL } from 'node:url';
import type { SessionContext } from '../db/client';
import { convertLeaveWorkflowOrder, type LeaveWorkflowConversionReport } from '../core/leave-workflow-conversion';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE = 'usage: convert-leave-workflow-order --tenant=<uuid> [--names] [--json] [--apply]';

export type ConversionOptions = { tenantId: string; apply: boolean; names: boolean; json: boolean };
/** The options, or null for anything it does not know: a mistyped flag is never guessed at. */
export function conversionOptions(args: readonly string[]): ConversionOptions | null {
  const flags = args.filter((arg) => !arg.startsWith('--tenant='));
  const tenants = args.filter((arg) => arg.startsWith('--tenant=')).map((arg) => arg.slice('--tenant='.length));
  if (tenants.length !== 1 || !UUID.test(tenants[0]) || flags.some((flag) => !['--apply', '--names', '--json'].includes(flag))) return null;
  return { tenantId: tenants[0], apply: flags.includes('--apply'), names: flags.includes('--names'), json: flags.includes('--json') };
}

const PROBLEM: Record<LeaveWorkflowConversionReport['problems'][number]['kind'], string> = {
  leaveType: 'the workflow depends on the leave type',
  days: 'the workflow depends on the number of days',
  companies: 'one workflow has different conditions in different companies',
  order: 'the order of the rules cannot be one list',
  chosen: 'a workflow that a leave type has chosen for everyone is limited by a rule',
  groups: 'a workflow needs more eligibility groups, or values, than one can have',
};

/** The report as printable lines. Pure, so it is testable without a database. */
export function conversionLines(report: LeaveWorkflowConversionReport, names = false): string[] {
  if (report.outcome === 'alreadyConverted') return ['Already converted. Nothing was changed.'];
  const c = report.counts;
  const out = [
    `Until now: ${report.source === 'rules' ? `${c.rules} priority rule(s)` : `${c.rules} assignment(s)`}; ${c.rulesNamingALeaveType} name a leave type, ${c.rulesNamingDays} a number of days, `
      + `${c.rulesWithConditions} a condition on the employee; ${c.unreachableRules} decide for nobody today.`,
    `Workflows: ${c.activeWorkflows} active, ${c.inactiveWorkflows} inactive. Companies: ${c.companies}. Leave types: ${c.leaveTypes}, ${c.leaveTypesWithTheirOwnWorkflow} with their own workflow.`,
    `Compared: ${c.employees} employee(s) who have not left, ${c.employeesStartingLater} of them not started yet; ${c.cases} case(s) at ${report.days.join(', ')} day(s); ${c.differences} difference(s).`,
  ];
  if (c.gradeGroupsWrittenAsGrades) out.push(`${c.gradeGroupsWrittenAsGrades} condition(s) on a grade group become the grades the group has today.`);
  if (report.created.length) out.push(`${report.created.length} workflow(s) made for steps that no workflow had.`);
  report.workflows.forEach((workflow) => out.push(`  ${workflow.code}${names ? ` ${workflow.name}` : ''}: ${workflow.reason}; ${
    workflow.reason === 'archived' ? 'no place' : workflow.allCompanies ? 'all companies' : `${workflow.companies} company(ies)`}, ${workflow.groups} eligibility group(s)`));
  for (const problem of report.problems) {
    out.push(`IN THE WAY: ${PROBLEM[problem.kind]}. Workflows ${problem.workflows.join(', ') || '-'}; companies ${problem.companyIds.join(', ') || '-'}; `
      + `leave types ${problem.leaveTypeIds.join(', ') || '-'}; rules ${problem.ruleIds.join(', ') || '-'}.`);
  }
  if (report.employmentIds.length) out.push(`Employments whose leave it is about (${report.employmentIds.length}):`, ...report.employmentIds.map((id) => `  ${id}`));
  for (const example of report.examples) {
    out.push(`  for example ${example.employmentId}, leave type ${example.leaveTypeId}, ${example.days} day(s): ${example.before}  →  ${example.after}`);
  }
  out.push(report.outcome === 'converted' ? 'Converted. The list decides from now on.'
    : report.outcome === 'ready' ? 'Dry run: nothing is in the way, and nothing was written. Run it again with --apply to convert.'
      : 'REFUSED. Nothing was written.');
  return out;
}

async function main() {
  const options = conversionOptions(process.argv.slice(2));
  if (!options) {
    console.error(USAGE);
    process.exit(2);
  }
  const ctx: SessionContext = { tenantId: options.tenantId, roles: ['hr_admin'] };
  const report = await convertLeaveWorkflowOrder(ctx, { apply: options.apply });
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else for (const line of conversionLines(report, options.names)) console.log(line);
  process.exit(report.outcome === 'refused' ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    // A failed statement carries its parameters in its message; the reason is enough here.
    const cause = error instanceof Error ? (error.name === 'LeaveDependencyUnavailable' ? 'Leave settings are being changed at this moment. Try again.' : error.message.split('\n')[0].slice(0, 200)) : 'unknown';
    console.error(`Failed: ${cause}. Nothing was written.`);
    process.exit(1);
  });
}
