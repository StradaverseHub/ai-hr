import 'server-only';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, Button, Card, PageHeader, pageWideCls } from '@/components/ui';
import type { LeaveWorkflow, LeaveWorkflowDetail } from '@/core/leave-workflow-list';
import type { SessionContext } from '@/db/client';
import { leaveWorkflowGroupIsEmpty, leaveWorkflowGroups } from '@/lib/leave-workflow-order';
import { readEmployeePicks } from '@/packs/leave/service';
import { previewApprovalTemplateAction } from '../../leave-approval/actions';
import { searchEmployeePicksAction } from '../employee-picker-actions';
import { approvalTemplateLabels } from './labels';
import { approvalTemplatesRoot, copyTemplateHref, editTemplateHref } from './navigation';
import { choosingLeaveTypeWords, levelsSummary, namedInTemplates } from './page-data';
import { reachNote } from './reach-words';
import { TemplatePreviewPanel } from './template-preview';
import { WHO_MAIN_FIELDS, WHO_MORE_FIELDS } from './who-fields';

/** 86f2a191 — View of a workflow of the ordered list: its code, its place, who it applies to, its levels, and a Preview. */
export async function WorkflowView({ s, detail, workflow, notice }: { s: SessionContext; detail: LeaveWorkflowDetail; workflow: LeaveWorkflow; notice?: string }) {
  const p = await getTranslations('leaveApprovalTemplates');
  const w = await getTranslations('leaveApprovalTemplates.workflows');
  const field = await getTranslations('attendanceWorkflow');
  // bf9cab9e — the groups in Attendance's words, as on the form.
  const groupWords = await getTranslations('attendanceWorkflow.groups');
  const types = await getTranslations('org.types');
  const [people, shared, { nameOf, namesOf }] = await Promise.all([readEmployeePicks(s, namedInTemplates([workflow])), approvalTemplateLabels(), choosingLeaveTypeWords()]);
  const employeeName = new Map(people.map((e) => [e.id, e.name]));
  const ccNames = workflow.cc.map((c) => (c.kind === 'direct_manager' ? p('list.ccSuperior') : (employeeName.get(c.employmentId) ?? p('view.unavailableEmployee'))));
  const valueName = (key: string, value: string) => {
    if (key === 'employmentTypes') return types.has(value) ? types(value) : value;
    const named = detail.labels[`${key}:${value}`];
    if (!named) return w('who.unavailable');
    return key === 'employeeIds' && named.code ? `${named.label} (${named.code})` : named.label;
  };
  const groups = leaveWorkflowGroups(workflow.eligibility).filter((group) => !leaveWorkflowGroupIsEmpty(group));
  const companies = workflow.companies.map((company) => company.name);
  const unreached = reachNote(w, workflow.behind, workflow.chosenBy.length ? namesOf(workflow.chosenBy) : null);
  const row = (label: string, value: ReactNode) => (
    <div className="grid gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm">{value}</dd>
    </div>
  );
  return (
    <div className={pageWideCls}>
      <PageHeader
        title={workflow.name}
        description={workflow.description ?? undefined}
        back={{ href: approvalTemplatesRoot, label: w('form.back') }}
        actions={
          <div className="flex flex-wrap gap-3">
            {workflow.active && workflow.mine && <Button asChild className="min-h-11"><Link href={editTemplateHref(workflow.id)}>{w('edit')}</Link></Button>}
            <Button asChild variant="outline" className="min-h-11"><Link href={copyTemplateHref(workflow.id)}>{w('copy')}</Link></Button>
          </div>
        }
      />
      {(notice === 'saved' || notice === 'added') && <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">{w(notice === 'added' ? 'form.added' : 'form.saved')}</p>}
      <Card className="p-5">
        <dl className="divide-y divide-border">
          {row(w('column.code'), workflow.code ?? '')}
          {row(w('column.status'), <Badge variant={workflow.active ? 'success' : 'default'}>{w(workflow.active ? 'active' : 'archived')}</Badge>)}
          {row(w('column.priority'), workflow.place === null ? w('notUsed') : (
            <>
              {workflow.place}
              {unreached && <span className="block text-xs text-muted-foreground">{unreached}</span>}
            </>
          ))}
          {row(w('column.company'), (
            <>
              {workflow.allCompanies ? w('allCompanies') : companies.length ? companies.join(', ') : workflow.otherCompanies ? w('otherCompanies') : w('noCompany')}
              {companies.length > 0 && workflow.otherCompanies && <span className="block">{w('andOtherCompanies')}</span>}
              {!workflow.mine && <span className="block text-xs text-muted-foreground">{w('notYours')}</span>}
            </>
          ))}
          {row(w('who.eligibility'), groups.length === 0 ? groupWords('everyone') : (
            <ul className="space-y-3">
              {groups.map((values, index) => (
                <li key={index}>
                  {index > 0 && <p className="mb-3 text-muted-foreground">{groupWords('or')}</p>}
                  <p className="font-medium">{groupWords('groupNumber', { number: index + 1 })}</p>
                  {[...WHO_MAIN_FIELDS, ...WHO_MORE_FIELDS].flatMap(([key, word]) => (values[key]?.length ? [(
                    <p key={key}>{word ? field(word) : w('who.employees')}: {values[key].map((value) => valueName(key, value)).join(', ')}</p>
                  )] : []))}
                </li>
              ))}
            </ul>
          ))}
          {row(p('list.levels'), levelsSummary(workflow, shared.kindLabels, shared.words, (x) => employeeName.get(x) ?? null))}
          {row(p('list.cc'), ccNames.length ? ccNames.join(', ') : p('list.ccNone'))}
          {workflow.chosenBy.length > 0 && row(w('chosenByTypes'), workflow.chosenBy.map(nameOf).join(', '))}
        </dl>
      </Card>
      <Card id="template-preview" className="scroll-mt-4 space-y-3 p-5">
        <div>
          <h2 className="text-base font-semibold">{shared.preview.title}</h2>
          <p className="text-xs text-muted-foreground">{w('form.previewHelp')}</p>
        </div>
        <TemplatePreviewPanel levels={workflow.levels} cc={workflow.cc} search={searchEmployeePicksAction} labels={shared.preview} searchLabels={shared.employeeSearch}
          action={previewApprovalTemplateAction} />
      </Card>
    </div>
  );
}
