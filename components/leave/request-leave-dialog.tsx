'use client';

import { type ComponentProps, useEffect, useRef, useState, useTransition } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Button, btnPrimary } from '../ui';
import { LeaveDurationFields, type LeaveTypeOption } from '../leave-duration-fields';
import { LeaveReasonField, type LeaveReasonChoice } from './leave-reason-field';
import { ApplyingFor } from './applying-for';
import { SubmitWords, sizeOf, submissionLabels, submitWordsCls } from './submitted-as';

type Action = (fd: FormData, inlineErrors?: boolean) => void | Promise<void | {error?:string;redirectTo?:string}>;

/** Preview server-action shape — reuse exactly what LeaveDurationFields expects for its `action` prop. */
type PreviewAction = NonNullable<ComponentProps<typeof LeaveDurationFields>['action']>;
/** Apply-summary server-action shape — same reuse, for the Pending/Taken/Balance block. */
type SummaryAction = ComponentProps<typeof LeaveDurationFields>['summaryAction'];

/** Keep the mounted form and attachments on validation failure; close only after confirmed success. */
export function RequestLeaveDialog({
  types,
  startDefault,
  endDefault,
  durationDefault,
  defaultTypeId,
  employeeOptions,
  ownEmploymentId,
  eligibleTypeIdsByEmployment,
  submitAction,
  previewAction,
  summaryAction,
  reasons,
  replacementCredits,
  approvalFlowAction,
  triggerLabel,
  path = '/leave',
  forEmployee,
}: {
  types: LeaveTypeOption[];
  startDefault?: string;
  /** Issue 10 — forwarded to LeaveDurationFields: the end date and duration a chat card's Edit opens the form on. */
  endDefault?: string;
  durationDefault?: ComponentProps<typeof LeaveDurationFields>['durationDefault'];
  /** 76dbcaa1 — forwarded to LeaveDurationFields: the type an Apply action asked to open on. */
  defaultTypeId?: string | null;
  // Optional (item 69088c13): omitted for self-service employees so the Employee selector is hidden and the
  // submit binds to the signed-in viewer; passed only on the admin/manager on-behalf-of path.
  employeeOptions?: { id: string; name: string }[];
  /** An explicit own selection from Home. The canonical writer repeats subject authorization. */
  ownEmploymentId?:string;
  /** ad965821: which leave types each selectable employment qualifies for, so the type list re-draws when
   *  the on-behalf-of employee changes. Forwarded verbatim to LeaveDurationFields, which owns the selection
   *  state; omitted (with employeeOptions) for a plain self-service applicant. */
  eligibleTypeIdsByEmployment?: Record<string, string[]>;
  submitAction: Action;
  previewAction: PreviewAction;
  /** Employee apply-popup enhancement: Taken / Pending / Balance / Available for the selected type. Required — this is
   *  the only consumer of LeaveDurationFields' summary block. */
  summaryAction: SummaryAction;
  /** f03e1456 — the tenant's active leave reasons (Leave Settings > Leave Reasons). Empty or absent: the typed box. */
  reasons?: readonly LeaveReasonChoice[];
  /** c507f512 revision 5 — forwarded to LeaveDurationFields: the approved credits behind Replacement Leave. */
  replacementCredits?: ComponentProps<typeof LeaveDurationFields>['replacementCredits'];
  /** 4ba2e127 — forwarded to LeaveDurationFields: who would approve the application. */
  approvalFlowAction?: ComponentProps<typeof LeaveDurationFields>['approvalFlowAction'];
  /** 12fbab87 — the button's own words ("Apply Leave" on My Leave Balance). The form's title stays `leave.requestLeave`,
   *  which is also the button's words where none are given (Request on Behalf). */
  triggerLabel?: string;
  /** 8c6b510b — the page this form stands on, which stays when `?apply=1` has opened it. */
  path?: string;
  /** 8c6b510b — the employee somebody else applies for: what the form says to the applicant is then said about them. */
  forEmployee?: string;
}) {
  const t = useTranslations('leave');
  const [open, setOpen] = useState(false);
  const [error,setError]=useState('');
  const [zeroDays,setZeroDays]=useState(false);
  // 559b2b0e — the leave type the application will be submitted as, when that is not the one chosen: the button says it.
  const [submitAs,setSubmitAs]=useState<string|null>(null);
  const submitNames=submissionLabels(types);
  // 8c6b510b — on behalf the button always has the room of "Submitting…", so Cancel beside it holds still while it is sent.
  const onBehalf=forEmployee!==undefined;
  const steadyButton=onBehalf||submitNames.length>0||submitAs!==null;
  const sendButton=useRef<HTMLButtonElement>(null);
  const [sendSize,setSendSize]=useState<ReturnType<typeof sizeOf>>();
  const [pending,startSubmit]=useTransition();
  const errorRef=useRef<HTMLParagraphElement>(null);
  const router = useRouter();
  const params = useSearchParams();
  const openedFromUrl = useRef(false);

  /**
   * Open on arrival when the dashboard's Apply Leave shortcut sent us here with `?apply=1`
   * (feedback a46fe0c0).
   *
   * The dialog is opened HERE rather than rendered on the dashboard, and that is the point of the item:
   * this form needs the employee's leave types, balances and policy data, which My Leave already loads
   * and the dashboard does not. Mounting it on the dashboard would mean duplicating that loading — the
   * "do not create a new leave application page or duplicate function" the item asks us to avoid. The
   * employee still sees the pop-up open in one click; it just opens on the page that already has the data.
   *
   * The marker is STRIPPED once consumed, so a refresh or a Back navigation does not silently re-open a
   * form the employee deliberately closed. `openedFromUrl` guards React's dev double-invoke, which would
   * otherwise re-open it immediately after the first close.
   */
  useEffect(() => {
    if (params.get('apply') !== '1' || openedFromUrl.current) return;
    openedFromUrl.current = true;
    setOpen(true);
    const next = new URLSearchParams(params.toString());
    next.delete('apply');
    const qs = next.toString();
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  }, [params, router, path]);

  const fields = (
    <LeaveDurationFields
      types={types}
      startDefault={startDefault}
      endDefault={endDefault}
      durationDefault={durationDefault}
      defaultTypeId={defaultTypeId}
      showDocumentFields
      employeeOptions={employeeOptions}
      ownEmploymentId={ownEmploymentId}
      eligibleTypeIdsByEmployment={eligibleTypeIdsByEmployment}
      action={previewAction}
      summaryAction={summaryAction}
      onZeroDaysChange={setZeroDays}
      replacementCredits={replacementCredits}
      approvalFlowAction={approvalFlowAction}
      onSubmittedAsChange={setSubmitAs}
      reasonField={(_leaveType, rule, keepPlace) => <LeaveReasonField reasons={reasons} rule={rule} keepPlace={keepPlace} />}
    />
  );
  return (
    <Dialog.Root open={open} onOpenChange={next=>{if(!pending){setOpen(next);if(!next)setError('');}}}>
      <Dialog.Trigger asChild>
        {/* 12fbab87 — at least 44 px high where the pointer is a finger. */}
        <button type="button" className={`${btnPrimary} pointer-coarse:min-h-11`} data-tour="leave-request">
          <Plus className="size-4" />
          {triggerLabel ?? t('requestLeave')}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        {/* b19e17cd (revision 3): held by its top edge, not its middle, so a change of height never moves the dates. */}
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[7.5vh] z-50 max-h-[85vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 overflow-y-auto [scrollbar-gutter:stable] rounded-lg border border-border bg-popover p-5 text-popover-foreground shadow-lg"
        >
          <Dialog.Title className="text-base font-semibold">{t('requestLeave')}</Dialog.Title>
          <form
            onSubmit={event => {
              event.preventDefault();
              if(pending||zeroDays)return;
              const data=new FormData(event.currentTarget);
              setError('');
              setSendSize(sizeOf(sendButton.current));
              startSubmit(async()=>{
                try {
                  const result=await submitAction(data,true);
                  if(result?.error){setError(result.error);requestAnimationFrame(()=>errorRef.current?.focus());return;}
                  setOpen(false);
                  if(result?.redirectTo)router.push(result.redirectTo);
                  else router.refresh();
                } catch {
                  setError(t('submitUnconfirmed'));
                  requestAnimationFrame(()=>errorRef.current?.focus());
                }
              });
            }}
            className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            <fieldset disabled={pending} className="contents">
            {forEmployee ? <ApplyingFor name={forEmployee}>{fields}</ApplyingFor> : fields}
            {error&&<p ref={errorRef} role="alert" tabIndex={-1} className="rounded-md border border-destructive p-3 text-sm text-destructive sm:col-span-2">{error}</p>}
            {zeroDays&&<p role="status" className="text-sm text-muted-foreground sm:col-span-2">{t('zeroDaysHint')}</p>}
            <div className="flex items-end justify-end gap-3 sm:col-span-2">
              <Dialog.Close asChild>
                <Button type="button" size="sm" variant="outline">
                  {t('cancelDialogDismiss')}
                </Button>
              </Dialog.Close>
              {steadyButton ? (
                <Button ref={sendButton} type="submit" disabled={pending||zeroDays} aria-busy={pending} pendingLabel={t('submittingRequest')} className={submitWordsCls} style={pending?sendSize:undefined}>
                  <SubmitWords words={t('submitRequest')} sending={t('submittingRequest')} submitAs={submitAs} possible={submitNames} steady={onBehalf} />
                </Button>
              ) : (
                <Button type="submit" disabled={pending||zeroDays}>{pending?t('submittingRequest'):t('submitRequest')}</Button>
              )}
            </div>
            </fieldset>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
