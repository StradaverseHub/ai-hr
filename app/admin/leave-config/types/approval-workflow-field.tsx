'use client';
/**
 * ba72bef2 — "APPROVAL WORKFLOW": the one field that says which approval workflow a leave type follows.
 *
 * IT CAN ONLY CHOOSE. Workflows are added, changed and copied in Settings > Approval Workflow; nothing here does any of it, in any
 * state, and what is typed is only a search. The card posts the chosen workflow's id and nothing else, and the service checks it
 * again under the configuration lock (core/leave-type-workflow.ts).
 *
 * Saving a choice that changes who approves asks first: the server compares the companies (`checkLeaveTypeWorkflowAction`) and
 * the tab's Save shows the answer. Only an administrator of every company may change the field; others read it.
 *
 * What stands under the field (the chosen workflow's steps, or where applications go without one) keeps the room of the tallest
 * answer from the start, so nothing below moves while HR searches, chooses or clears.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { inputCls } from '@/components/ui';
import { Combobox } from '@/components/ui/combobox';
import { cn } from '@/lib/utils';
import type { LeaveTypeWorkflowCheck, WorkflowOutcomeWords } from './leave-type-check-actions';
import type { Action } from './leave-type-sub-forms';
import { TabCardForm, type TabCardAnswer } from './tab-save';

/** What the leave type's page decided on the server. Plain data: it crosses into a client component. */
export type ApprovalWorkflowFieldData = {
  /** The workflows that can be chosen: active, with at least one level. `steps` are their levels in words, in order. */
  options: { id: string; name: string; steps: string[] }[];
  /** The stored choice; one that is not among `options` is no longer available. */
  chosen: { id: string; name: string } | null;
  /** Whether this administrator looks after every company, and so may change it. */
  mayChoose: boolean;
  /** Settings > Approval Workflow: the list, never the page that adds one. */
  settingsHref: string;
  /** Applications for this leave type are recorded as leave of other types, each with its own approval (Emergency Leave). */
  recordsOtherTypes: boolean;
};

export type CheckLeaveTypeWorkflow = (leaveTypeId: string, approvalTemplateId: string | null) => Promise<LeaveTypeWorkflowCheck>;

const STEPS_BOX = 'rounded-lg border border-border bg-muted/40 px-4 py-3';
const NOTE_BOX = 'rounded-lg border px-4 py-3 text-sm';

export function ApprovalWorkflowField({
  id,
  name,
  data,
  action,
  check,
}: {
  id: string;
  name: string;
  data: ApprovalWorkflowFieldData;
  action: Action;
  check: CheckLeaveTypeWorkflow;
}) {
  const t = useTranslations('admin.leaveTypeWorkflow');
  const tNav = useTranslations('nav');
  const fieldId = useId();
  const resultId = `${fieldId}-result`;
  const root = useRef<HTMLDivElement | null>(null);
  const [choice, setChoice] = useState(data.chosen?.id ?? '');
  const current = useRef(choice);
  useEffect(() => {
    current.current = choice;
  }, [choice]);

  const lost = data.chosen && !data.options.some((option) => option.id === data.chosen?.id) ? data.chosen : null;
  const nothingToChoose = data.options.length === 0 && !lost;
  const chosen = data.options.find((option) => option.id === choice) ?? null;
  const unavailable = lost !== null && choice === lost.id;
  const place = `${tNav('leaveSettings')} > ${tNav('leaveApprovalWorkflow')}`;
  const lostName = lost ? t('unavailable', { name: lost.name }) : '';
  const placeholder = nothingToChoose ? t('noneAvailable') : t('notChosen');

  const ask = async (): Promise<TabCardAnswer> => {
    for (;;) {
      const asked = current.current;
      let answer: LeaveTypeWorkflowCheck;
      try {
        answer = await check(id, asked || null);
      } catch {
        return { problem: t('confirm.failed') };
      }
      // Another workflow was chosen while the server answered: the question is about that one.
      if (asked !== current.current) continue;
      if (!answer.ok) return { problem: answer.error };
      if (answer.changed.length === 0) return null;
      return {
        title: t('confirm.title'),
        description: t('confirm.body'),
        confirmLabel: t('confirm.save'),
        body: <ChangeByCompany changed={answer.changed} unchanged={answer.unchanged} />,
      };
    }
  };

  const link = (chunks: ReactNode) => (
    <Link href={data.settingsHref} className="font-medium text-primary underline underline-offset-4">
      {chunks}
    </Link>
  );
  const noteKey = nothingToChoose ? 'managedIn' : 'followsSettings';
  const result = chosen ? (
    <Steps steps={chosen.steps} />
  ) : unavailable ? (
    <p className={cn(NOTE_BOX, 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200')}>{t('unavailableHelp')}</p>
  ) : (
    <p className={cn(NOTE_BOX, 'border-blue-200 bg-blue-50 text-foreground dark:border-blue-500/30 dark:bg-blue-500/10')}>
      {t.rich(noteKey, { place, link })}
    </p>
  );
  const label = (
    <label htmlFor={fieldId} className="block text-sm font-medium text-foreground">
      {t('label')}
    </label>
  );
  const emergencyNote = data.recordsOtherTypes ? (
    <p data-testid="approval-workflow-emergency" className="text-xs text-muted-foreground">
      {t('emergencyNote')}
    </p>
  ) : null;

  if (!data.mayChoose) {
    return (
      <div data-testid="approval-workflow-field" className="space-y-2 break-words">
        {label}
        {/* Text to read, not a control: no name, no form, nothing to post. */}
        <input
          id={fieldId}
          readOnly
          value={unavailable ? lostName : (chosen?.name ?? placeholder)}
          aria-describedby={`${fieldId}-read-only ${resultId}`}
          className={cn(inputCls, 'bg-muted/40 text-foreground', !chosen && !unavailable && 'text-muted-foreground')}
        />
        <p id={`${fieldId}-read-only`} className="text-xs text-muted-foreground">
          {t('readOnly')}
        </p>
        <div id={resultId} data-testid="approval-workflow-result">
          {result}
        </div>
        {emergencyNote}
      </div>
    );
  }

  /** The room of every answer the field can show, drawn unseen and unread; the same steps once. */
  const rooms = [...new Map(data.options.map((option) => [option.steps.join('\n'), option.steps])).values()];
  const notes = [t.markup(noteKey, { place, link: (chunks) => chunks }), ...(lost ? [t('unavailableHelp')] : [])];

  return (
    <div ref={root} data-testid="approval-workflow-field">
      <TabCardForm kind="type" action={action} ask={ask} className="space-y-2 break-words">
        <input type="hidden" name="id" value={id} />
        {/* preserve the name — this form does not edit it */}
        <input type="hidden" name="name" value={name} />
        {/* marker: tells the action to touch approval_template_id (tri-state guard) */}
        <input type="hidden" name="approvalWorkflow" value="1" />
        {label}
        <div className="relative">
          <Combobox
            id={fieldId}
            name="approvalTemplateId"
            controlled
            clearable={false}
            searchValue={false}
            value={choice}
            onValueChange={setChoice}
            options={[
              ...(lost ? [{ value: lost.id, label: lostName, disabled: true }] : []),
              ...data.options.map((option) => ({ value: option.id, label: option.name })),
            ]}
            placeholder={placeholder}
            searchPlaceholder={t('search')}
            noResultsLabel={t('noMatch')}
            legacySuffix=""
            disabled={nothingToChoose}
            aria-invalid={unavailable || undefined}
            aria-describedby={resultId}
            className={cn(
              inputCls,
              // The clear button's room is always there, as wide as the button is on a touch screen (app/globals.css), so the
              // name never moves when the button comes or goes and never runs under it.
              '[&>span]:mr-11',
              unavailable && 'border-red-600 dark:border-red-500',
              nothingToChoose && 'cursor-not-allowed border-dashed bg-muted text-muted-foreground',
            )}
          />
          {choice !== '' ? (
            <button
              type="button"
              aria-label={t('clear')}
              title={t('clear')}
              onClick={() => {
                setChoice('');
                root.current?.querySelector<HTMLElement>('[aria-haspopup="listbox"]')?.focus();
              }}
              className="absolute inset-y-0 right-8 my-auto inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X aria-hidden className="size-4" />
            </button>
          ) : null}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] *:col-start-1 *:row-start-1">
          {rooms.map((steps) => (
            <div key={steps.join('\n')} aria-hidden className={cn(STEPS_BOX, 'invisible')}>
              <Room text={t('steps')} className="text-xs" />
              <div className="mt-1 space-y-0.5 pl-5 text-sm">
                {steps.map((step, i) => (
                  <Room key={i} text={step} />
                ))}
              </div>
            </div>
          ))}
          {notes.map((note) => (
            <Room key={note} text={note} className={cn(NOTE_BOX, 'invisible')} />
          ))}
          <div id={resultId} data-testid="approval-workflow-result" aria-live="polite">
            {result}
          </div>
        </div>
        {emergencyNote}
      </TabCardForm>
    </div>
  );
}

/** Words that only hold room: drawn by the style sheet, so nobody reads them twice. */
function Room({ text, className }: { text: string; className?: string }) {
  return <div aria-hidden data-room={text} className={cn('before:content-[attr(data-room)]', className)} />;
}

function Steps({ steps }: { steps: string[] }) {
  const t = useTranslations('admin.leaveTypeWorkflow');
  const headingId = useId();
  return (
    <div className={STEPS_BOX}>
      <p id={headingId} className="text-xs text-muted-foreground">
        {t('steps')}
      </p>
      <ol aria-labelledby={headingId} className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-foreground marker:font-semibold">
        {steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
    </div>
  );
}

/** The confirmation's list: who approves now and who would after the change, by company. */
function ChangeByCompany({ changed, unchanged }: Pick<Extract<LeaveTypeWorkflowCheck, { ok: true }>, 'changed' | 'unchanged'>) {
  const t = useTranslations('admin.leaveTypeWorkflow.confirm');
  return (
    <div data-testid="approval-workflow-change" className="mt-3 space-y-3 text-sm text-foreground">
      <ul className="space-y-3">
        {changed.map((row) => (
          <li key={row.companies.join('\n')} className="space-y-2 rounded-md border border-border p-3">
            <p className="font-medium">{row.companies.join(', ')}</p>
            <dl className="space-y-2">
              <dt className="text-xs text-muted-foreground">{t('now')}</dt>
              <dd className="-mt-1.5">
                <Outcomes outcomes={row.now} />
              </dd>
              <dt className="text-xs text-muted-foreground">{t('after')}</dt>
              <dd className="-mt-1.5">
                <Outcomes outcomes={row.after} />
              </dd>
            </dl>
          </li>
        ))}
      </ul>
      {unchanged > 0 ? <p className="text-xs text-muted-foreground">{t('unchanged', { count: unchanged })}</p> : null}
    </div>
  );
}

function Outcomes({ outcomes }: { outcomes: WorkflowOutcomeWords[] }) {
  const t = useTranslations('admin.leaveTypeWorkflow.confirm');
  if (outcomes.length === 1) return <Outcome outcome={outcomes[0]} />;
  return (
    <>
      <p>{t('depends')}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {outcomes.map((outcome, i) => (
          <li key={i}>
            <Outcome outcome={outcome} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** "Three-Step Approval: Direct Superior → Department Head → HR"; steps that belong to no workflow stand alone. */
function Outcome({ outcome }: { outcome: WorkflowOutcomeWords }) {
  const t = useTranslations('admin.leaveTypeWorkflow.confirm');
  return (
    <>
      {outcome.workflow ? <span className="font-medium">{outcome.workflow}: </span> : null}
      <span>{outcome.steps}</span>
      {outcome.cc ? <span className="block text-xs text-muted-foreground">{t('cc', { names: outcome.cc })}</span> : null}
    </>
  );
}
