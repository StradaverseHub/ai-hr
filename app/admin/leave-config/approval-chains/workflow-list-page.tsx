import 'server-only';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button, ErrorBanner, PageHeader } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader, leaveConfigScreenHref } from '@/components/leave-config-map';
import type { LeaveWorkflowList as OrderedWorkflows } from '@/core/leave-workflow-list';
import { leaveWorkflowIsForEveryone } from '@/lib/leave-workflow-order';
import {
  archiveLeaveWorkflowAction, checkLeaveWorkflowArchiveAction, deleteLeaveWorkflowAction, restoreLeaveWorkflowAction, saveLeaveWorkflowOrderAction, searchLeaveWorkflowEmployeesAction,
} from './actions';
import { approvalTemplatesRoot } from './navigation';
import { choosingLeaveTypeWords } from './page-data';
import { LeaveWorkflowList, type WorkflowRow } from './workflow-list';

/** The companies a row names before it counts the rest. */
const COMPANIES_NAMED = 2;

/** 86f2a191 — the approval workflows of an account whose ordered list decides (page.tsx draws the older page for the others). */
export async function LeaveWorkflowListPage({ list, error }: { list: OrderedWorkflows; error?: string }) {
  const t = await getTranslations('leaveApprovalTemplates.workflows');
  const { namesOf } = await choosingLeaveTypeWords();
  // The browser compares companies; it does not need their ids, and a short key keeps a long list small.
  const keys = new Map<string, string>();
  const keyOf = (id: string) => { if (!keys.has(id)) keys.set(id, String(keys.size)); return keys.get(id)!; };
  const rows = list.workflows.map((workflow): WorkflowRow => ({
    id: workflow.id,
    code: workflow.code,
    name: workflow.name,
    active: workflow.active,
    levels: workflow.levels.length,
    companies: {
      all: workflow.allCompanies,
      first: workflow.companies.slice(0, COMPANIES_NAMED).map((company) => company.name),
      more: Math.max(0, workflow.companies.length - COMPANIES_NAMED),
      others: workflow.otherCompanies,
    },
    reach: list.everyCompany && workflow.active
      ? { allCompanies: workflow.allCompanies, companyIds: workflow.companies.map((company) => keyOf(company.id)), everyone: leaveWorkflowIsForEveryone(workflow.eligibility) }
      : null,
    behind: workflow.behind,
    mine: workflow.mine,
    deletable: workflow.deletable,
    chosenBy: workflow.chosenBy.length ? namesOf(workflow.chosenBy) : null,
  }));
  return (
    <div className="space-y-6">
      <PageHeader
        title={(await leaveConfigPageHeader('approvalChain')).title}
        description={t('help')}
        actions={<Button asChild className="min-h-11"><Link href={`${approvalTemplatesRoot}/new`}>{t('add')}</Link></Button>}
      />
      <LeaveConfigMap current="approvalChain" />
      <ErrorBanner message={error} />
      <LeaveWorkflowList rows={rows} version={list.version} actions={{
        saveOrder: saveLeaveWorkflowOrderAction, searchEmployees: searchLeaveWorkflowEmployeesAction, checkArchive: checkLeaveWorkflowArchiveAction,
        archive: archiveLeaveWorkflowAction, restore: restoreLeaveWorkflowAction, remove: deleteLeaveWorkflowAction,
      }} />
      <p className="text-sm text-muted-foreground">
        {t.rich('typeChoice', { link: (chunks) => <Link className="text-primary underline-offset-4 hover:underline" href={leaveConfigScreenHref('leaveTypes')}>{chunks}</Link> })}
      </p>
    </div>
  );
}
