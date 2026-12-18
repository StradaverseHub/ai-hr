/**
 * 16282297 phase B — THE NEW LEAVE TYPE'S SET-UP, in three steps under one step bar:
 *   1 Basic Leave Info   the first tab's fields, in two columns (basic-step.tsx);
 *   2 Entitlement Tables the type's tables as cards (the same `EntitlementTableCards` as the Entitlement tab), each with
 *                        its own employees, and "+ Add Entitlement Table" / Edit / Delete through the table writers the
 *                        Entitlement tables screen uses;
 *   3 Review             every table with its tiers, employees and problems, the employees in two tables, the employees
 *                        in no table (a warning), and Complete, which the server refuses until nothing is left to fix.
 *
 * "+ Add New Leave" (030d6d8d) creates the type and lands here on Step 1. The leave type screen
 * (app/admin/leave-config/types/page.tsx) draws this INSTEAD OF its workspace when the address carries `?setup=<id>`:
 * no route of its own, so no new permission, menu row or map entry (lib/leave-type-setup.ts). THE STEP LIVES IN THE
 * ADDRESS, never in browser storage: each step saves through the type's own writers before it moves on, so Back and
 * Next show what was saved, a reload keeps the step, and leaving part-way keeps the type as saved so far, where the
 * leave type's notice says it has no table yet.
 *
 * The caller has already asked `requireAdmin()` and passes its session. Each step reads only what it shows: Step 1 one
 * statement; Steps 2 and 3 the type's tables, one overlap report for this type (`checkEntitlementTableOverlap`,
 * set-based) and the selection panel's filter vocabulary. Measured in test/leave-type-setup-read-budget-16282297.test.ts.
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { listLeaveTypes } from '@/core/read';
import { leaveTypeOwnTierRules, serviceDurationMessage } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { formatDays } from '@/lib/day-format';
import { STATUTORY_APPLY_SEEDED_CODES, isStatutoryApplyLeaveType } from '@/lib/leave-statutory';
import { LEAVE_TYPE_SETUP_STEPS, leaveTypeSetupHref, leaveTypeSetupStep, type LeaveTypeSetupStep } from '@/lib/leave-type-setup';
import { Card, ErrorBanner, Field, PageHeader, SectionHeader, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import { EntitlementBandsEditor } from '@/components/leave/entitlement-bands-editor';
import {
  EntitlementEffectiveFromField,
  EntitlementSaveModeNote,
  EntitlementSaveModeProvider,
  EntitlementSaveModeSubmit,
} from '@/components/leave/entitlement-save-mode';
import {
  MAX_SERVICE_BANDS,
  checkEntitlementTableOverlap,
  eventCycleRefusedFor,
  getLeaveTypeSetupBasics,
  listEntitlementTemplates,
  reviewLeaveTypeSetup,
  type EntitlementTemplateRow,
  type LeaveTypeSetupBasics,
  type SetupTableProblem,
} from '@/packs/leave/service';
import {
  createEntitlementTemplateAction,
  deleteEntitlementTemplateAction,
  updateEntitlementTemplateAction,
} from '@/app/admin/leave/entitlements/templates/actions';
import { EntitlementTableCards, selectionFilterFields } from '@/app/admin/leave/entitlements/templates/entitlement-table-cards';
import { loadSelectionCriteriaSections, selectionDataFrom, toEditable } from '@/app/admin/leave/entitlements/templates/entitlement-tables-block';
import { EntitlementConflictList } from '@/app/admin/leave/entitlements/templates/entitlement-conflict-list';
import { EntitlementTableSelection, LeaveTypeUncoveredList } from '@/app/admin/leave/entitlements/templates/entitlement-selection-panel';
import { LeaveTypeSetupBasicStep } from './basic-step';
import { completeLeaveTypeSetupAction } from './actions';

export type LeaveTypeSetupParams = { setup: string; step?: string; edit?: string; error?: string };

export async function LeaveTypeSetup({ s, params }: { s: SessionContext; params: LeaveTypeSetupParams }) {
  const t = await getTranslations('admin.leaveTypeSetup');
  const step = leaveTypeSetupStep(params.step);
  const typesHref = leaveConfigScreenHref('leaveTypes');
  const type = await getLeaveTypeSetupBasics(s, { leaveTypeId: params.setup });

  if (!type || type.archived) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('title')} back={{ href: typesHref, label: t('backToTypes') }} />
        <Card>
          <p className="p-4 text-sm" data-testid="setup-not-found">
            {t('notFound')}
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="leave-type-setup">
      <PageHeader
        title={t('titleFor', { name: type.name })}
        description={t('intro')}
        back={{ href: `${typesHref}#type-${type.id}`, label: t('leaveSetup') }}
      />
      <StepBar leaveTypeId={type.id} current={step} labels={{ basic: t('stepBasic'), tables: t('stepTables'), review: t('stepReview') }} />
      {params.error ? <ErrorBanner message={params.error} /> : null}
      {step === 'basic' ? (
        <BasicStep type={type} />
      ) : step === 'tables' ? (
        <TablesStep s={s} type={type} editLineageId={params.edit ?? null} />
      ) : (
        <ReviewStep s={s} type={type} />
      )}
    </div>
  );
}

/** The three steps, numbered; the current one marked, the earlier ones links back (Next is what moves forward). */
function StepBar({ leaveTypeId, current, labels }: { leaveTypeId: string; current: LeaveTypeSetupStep; labels: Record<LeaveTypeSetupStep, string> }) {
  const at = LEAVE_TYPE_SETUP_STEPS.indexOf(current);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" data-testid="setup-step-bar">
      {LEAVE_TYPE_SETUP_STEPS.map((step, i) => {
        const body = (
          <>
            <span
              className={`inline-flex size-6 items-center justify-center rounded-full text-xs font-medium ${
                i === at ? 'bg-primary text-primary-foreground' : i < at ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'
              }`}
            >
              {i + 1}
            </span>
            <span className={i === at ? 'font-medium' : 'text-muted-foreground'}>{labels[step]}</span>
          </>
        );
        return (
          <li key={step} className="flex items-center gap-2" aria-current={i === at ? 'step' : undefined}>
            {i < at ? (
              <Link href={leaveTypeSetupHref(leaveTypeId, step)} className="flex items-center gap-2 hover:underline">
                {body}
              </Link>
            ) : (
              <span className="flex items-center gap-2">{body}</span>
            )}
            {i < LEAVE_TYPE_SETUP_STEPS.length - 1 ? <span aria-hidden className="mx-1 h-px w-8 bg-border" /> : null}
          </li>
        );
      })}
    </ol>
  );
}

async function BasicStep({ type }: { type: LeaveTypeSetupBasics }) {
  const t = await getTranslations('admin.leaveTypeSetup');
  // The same two questions the first tab asks (leave-type-tabs.tsx), decided here on the server.
  const codeLocked = (STATUTORY_APPLY_SEEDED_CODES as readonly string[]).includes(type.code) || type.code === 'EMERGENCY';
  return (
    <Card>
      <SectionHeader title={t('stepBasic')} />
      <div className="p-4">
        <LeaveTypeSetupBasicStep
          type={{
            id: type.id,
            code: type.code,
            country: type.country,
            name: type.name,
            description: type.description,
            paid: type.paid,
            icon: type.icon,
            color: type.color,
            yearCycleOverride: type.yearCycleOverride,
            eventDaysPerEvent: type.eventDaysPerEvent,
            eventMaxEvents: type.eventMaxEvents,
            eventMaxTotalDays: type.eventMaxTotalDays,
            employeeCanApply: type.employeeCanApply,
            sendToPayroll: type.sendToPayroll,
          }}
          codeLocked={codeLocked}
          eventCycleRefused={eventCycleRefusedFor(type)}
          employeeCanApplyLocked={isStatutoryApplyLeaveType({ role: type.role, code: type.code })}
          nextHref={leaveTypeSetupHref(type.id, 'tables')}
        />
      </div>
    </Card>
  );
}

/** The open version of each of this type's tables: the one in force today, else the next to start. */
function openHeads(templates: readonly EntitlementTemplateRow[], today: string): EntitlementTemplateRow[] {
  const byLineage = new Map<string, EntitlementTemplateRow>();
  for (const v of templates) {
    if (v.validTo != null && v.validTo <= today) continue;
    const known = byLineage.get(v.lineageId);
    if (!known || (v.validFrom <= today && v.validFrom >= known.validFrom)) byLineage.set(v.lineageId, v);
  }
  return [...byLineage.values()];
}

async function TablesStep({ s, type, editLineageId }: { s: SessionContext; type: LeaveTypeSetupBasics; editLineageId: string | null }) {
  const t = await getTranslations('admin.leaveTypeSetup');
  const tTpl = await getTranslations('admin.entitlementTemplates');
  const today = todayInKualaLumpur();
  const [templates, overlap, criteriaSections, leaveTypes] = await Promise.all([
    listEntitlementTemplates(s, { leaveTypeId: type.id }),
    checkEntitlementTableOverlap(s, { leaveTypeIds: [type.id], asOf: today }),
    loadSelectionCriteriaSections(s),
    // a4c7243d stage 1 — the type's rule columns (projected by `listLeaveTypes`), for the "Not used yet" notice only.
    listLeaveTypes(s),
  ]);
  const ownTierRules = leaveTypeOwnTierRules(leaveTypes.find((x) => x.id === type.id));
  const heads = openHeads(templates, today);
  const inForce = heads.filter((x) => x.validFrom <= today);
  const later = heads.filter((x) => x.validFrom > today);
  const editing = editLineageId ? (heads.find((x) => x.lineageId === editLineageId) ?? null) : null;
  const setupField = <input type="hidden" name="setupLeaveTypeId" value={type.id} />;
  const tablesHref = leaveTypeSetupHref(type.id, 'tables');

  return (
    <div className="space-y-4">
      <EntitlementTableCards
        leaveTypeId={type.id}
        tables={inForce}
        defaultLineageId={type.defaultTableLineageId}
        selection={selectionDataFrom(overlap)}
        ownTierRules={ownTierRules}
        criteriaSections={criteriaSections}
        returnField={setupField}
        manageHref={(lineageId) => leaveTypeSetupHref(type.id, 'tables', { edit: lineageId }, 'setup-table-form')}
        formFooter={
          inForce.length > 0 ? (
            <button type="submit" className={btnGhost} data-testid="setup-save-default">
              {t('saveDefault')}
            </button>
          ) : null
        }
      />
      {later.length > 0 ? (
        <Card>
          <SectionHeader title={t('laterTitle')} count={later.length} />
          <ul className="space-y-1 p-4 text-sm">
            {later.map((x) => (
              <li key={x.lineageId} className="flex flex-wrap items-center justify-between gap-2">
                <span>{t('laterRow', { name: x.name, date: x.validFrom })}</span>
                <Link href={leaveTypeSetupHref(type.id, 'tables', { edit: x.lineageId }, 'setup-table-form')} className="text-xs underline">
                  {t('editTable')}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card>
        <SectionHeader title={editing ? t('editTableTitle', { name: editing.name }) : t('addTable')} />
        <div id="setup-table-form" className="space-y-4 p-4">
          <EntitlementSaveModeProvider key={editing?.lineageId ?? 'new'} openValidFrom={editing?.validFrom ?? null} today={today}>
            <form
              action={editing ? updateEntitlementTemplateAction : createEntitlementTemplateAction}
              className="space-y-4"
              data-testid="setup-table-form"
            >
              {setupField}
              {editing ? (
                <input type="hidden" name="lineageId" value={editing.lineageId} />
              ) : (
                <input type="hidden" name="leaveTypeId" value={type.id} />
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tTpl('templateName')} required requiredAriaLabel={t('required')}>
                  <input name="name" required maxLength={200} defaultValue={editing?.name ?? ''} placeholder={t('tableNamePlaceholder')} className={inputCls} />
                </Field>
                <EntitlementEffectiveFromField />
              </div>
              <EntitlementBandsEditor
                key={editing?.lineageId ?? 'new'}
                initial={editing ? toEditable(editing.serviceBands) : []}
                maxBands={MAX_SERVICE_BANDS}
                ownTierRules={ownTierRules}
              />
              <EntitlementSaveModeNote />
              <div className="flex flex-wrap items-center gap-2">
                <EntitlementSaveModeSubmit createLabel={t('addTableSubmit')} />
                {editing ? (
                  <Link href={tablesHref} className={btnGhost}>
                    {t('cancelEdit')}
                  </Link>
                ) : null}
              </div>
            </form>
          </EntitlementSaveModeProvider>
          {editing ? (
            // A sibling form, never nested: Delete posts its own action. The service refuses a table that granted
            // entitlement, is the type's default, or still has a selection pointing at it, with a sentence naming why.
            <form action={deleteEntitlementTemplateAction}>
              {setupField}
              <input type="hidden" name="lineageId" value={editing.lineageId} />
              <input type="hidden" name="name" value={editing.name} />
              <ConfirmSubmit
                variant="ghost"
                className="text-destructive hover:text-destructive"
                title={t('deleteTableConfirmTitle', { name: editing.name })}
                description={t('deleteTableConfirmDescription')}
                confirmLabel={t('deleteTable')}
              >
                {t('deleteTable')}
              </ConfirmSubmit>
            </form>
          ) : null}
        </div>
      </Card>
      <div className="flex justify-between">
        <Link href={leaveTypeSetupHref(type.id, 'basic')} className={btnGhost} data-testid="setup-back">
          {t('back')}
        </Link>
        <Link href={leaveTypeSetupHref(type.id, 'review')} className={btnPrimary} data-testid="setup-next">
          {t('next')}
        </Link>
      </div>
    </div>
  );
}

async function ReviewStep({ s, type }: { s: SessionContext; type: LeaveTypeSetupBasics }) {
  const t = await getTranslations('admin.leaveTypeSetup');
  const tSel = await getTranslations('admin.entitlementSelection');
  const tTpl = await getTranslations('admin.entitlementTemplates');
  const [review, criteriaSections] = await Promise.all([
    reviewLeaveTypeSetup(s, { leaveTypeId: type.id }),
    loadSelectionCriteriaSections(s),
  ]);
  if (!review) return <ErrorBanner message={t('notFound')} />;
  const filterFields = selectionFilterFields(criteriaSections);
  const editHref = (lineageId: string) => leaveTypeSetupHref(type.id, 'tables', { edit: lineageId }, 'setup-table-form');
  const problemText: Record<SetupTableProblem, string> = {
    no_name: t('problemNoName'),
    tier_without_days: t('problemTierWithoutDays'),
    no_employees: t('problemNoEmployees'),
  };
  const defaultTable = review.tables.find((x) => x.isDefault && x.inForce) ?? null;

  return (
    <Card>
      <SectionHeader title={t('stepReview')} count={review.tables.length} />
      <div className="space-y-4 p-4">
        <p className="text-xs text-muted-foreground">{t('reviewIntro')}</p>
        <EntitlementConflictList conflicts={review.conflicts} conflictCount={review.conflictCount} />
        {review.tables.length === 0 ? (
          <p className="text-sm text-amber-800 dark:text-amber-300" data-testid="setup-review-no-tables">
            {t('reviewNoTables')}
          </p>
        ) : (
          <ul className="space-y-3">
            {review.tables.map((table) => (
              <li
                key={table.lineageId}
                data-testid={`setup-review-table-${table.lineageId}`}
                className={`space-y-2 rounded-md border p-3 ${
                  table.inConflict ? 'border-red-400 bg-red-50/40 dark:border-red-700 dark:bg-red-950/20' : 'border-border'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="font-medium">{table.name || t('noName')}</h3>
                  <Link href={editHref(table.lineageId)} className="text-xs underline">
                    {t('editTable')}
                  </Link>
                </div>
                <p className="text-xs text-muted-foreground">
                  {table.serviceBands
                    .map((b) => {
                      // a4c7243d stage 1 — the same plain-words Service Duration as the cards and the editor.
                      const d = serviceDurationMessage(b);
                      return t('tierSummary', {
                        duration: tTpl(d.key, d.values),
                        days: b.days == null ? '—' : formatDays(b.days),
                      });
                    })
                    .join(' · ')}
                </p>
                <p className="text-sm" data-testid={`setup-review-count-${table.lineageId}`}>
                  {!table.inForce
                    ? t('startsOn', { date: table.validFrom })
                    : table.isDefault
                      ? tSel('defaultCardCount', { count: table.employees })
                      : tSel('eligibleCount', { count: table.employees })}
                </p>
                {table.problems.length > 0 ? (
                  <ul className="space-y-0.5 text-xs text-red-700 dark:text-red-300" data-testid={`setup-review-problems-${table.lineageId}`}>
                    {table.problems.map((p) => (
                      <li key={p}>{problemText[p]}</li>
                    ))}
                  </ul>
                ) : null}
                {table.inForce ? (
                  <EntitlementTableSelection
                    templateLineageId={table.lineageId}
                    tableName={table.name}
                    mode={table.mode}
                    criteria={table.criteria}
                    filterFields={filterFields}
                    legacyRuleCount={table.ruleCount}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {review.uncovered > 0 ? (
          <div className="text-sm text-amber-800 dark:text-amber-300" data-testid="setup-uncovered">
            <LeaveTypeUncoveredList
              leaveTypeId={type.id}
              label={
                defaultTable
                  ? tSel('uncoveredWithDefault', { count: review.uncovered, table: defaultTable.name })
                  : t('uncoveredWarning', { count: review.uncovered })
              }
              title={t('uncoveredTitle', { name: type.name })}
            />
          </div>
        ) : null}
        <form action={completeLeaveTypeSetupAction} className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <input type="hidden" name="leaveTypeId" value={type.id} />
          <Link href={leaveTypeSetupHref(type.id, 'tables')} className={btnGhost} data-testid="setup-back">
            {t('back')}
          </Link>
          <div className="flex items-center gap-3">
            {!review.ready ? <span className="text-xs text-muted-foreground">{t('completeDisabledHint')}</span> : null}
            <button type="submit" className={btnPrimary} disabled={!review.ready} data-testid="setup-complete">
              {t('complete')}
            </button>
          </div>
        </form>
      </div>
    </Card>
  );
}
