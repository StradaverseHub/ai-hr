'use client';

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { LeaveApprovalFlow, LeaveApprovalFlowAction, LeaveApprovalFlowQuestion, LeaveFlowApprover, LeaveFlowLevel } from '@/lib/leave-approval-flow';
import { superiorDepthOf } from '@/lib/leave-approval-kinds';
import { SameSpace } from '../ui/same-space';

/** A choice made while clicking through the list is not asked about. */
const ASK_AFTER_MS = 150;
/** The height of two levels, which is what most workflows have, held while the first answer is on its way. */
const FIRST_HEIGHT = 176;

type Answer = { key: string; subject: string; flow: LeaveApprovalFlow | null };

/**
 * Board 4ba2e127 — "Approval Flow" on the leave form: who will approve this application, level by level, before it is
 * submitted. For viewing only: no buttons, and nothing here is posted. The submission works the approvers out again.
 *
 * WHAT IS ON SCREEN ALWAYS BELONGS TO THE EMPLOYEE AND LEAVE TYPE ON THE FORM. An answer carries the question it was given
 * for, and one for another employee or leave type is not drawn, from the first frame after the change. While only the days
 * are counted again, the last answer stays, dimmed. Meanwhile the section keeps the height it had, so what stands below it
 * does not move and come back. It stands below the dates, so nothing it does can move a date box.
 */
export function ApprovalFlow({ action, question, waiting, submittedAs = null, possible = null, refused = null }: {
  action: LeaveApprovalFlowAction;
  /** Null until an employee and a leave type are chosen. */
  question: LeaveApprovalFlowQuestion | null;
  /** The form is still counting the days, so the question is not final yet. */
  waiting: boolean;
  /** 559b2b0e — the leave type the application will be submitted as when it is not the one on the form: the heading names it,
   *  and the approvers of the one are never drawn under the name of the other. */
  submittedAs?: string | null;
  /** What it can be submitted as with too little notice. A heading with that name has its room from the start: a long one takes
   *  more lines, and what stands below must not move when the dates decide it. */
  possible?: string | null;
  /** 559b2b0e — why the application on the form would be refused, where the form knows it. It has no approvers: nothing is asked,
   *  and the sentence stands in their place, in the room they had. */
  refused?: string | null;
}) {
  const t = useTranslations('leave');
  const titleId = useId();
  const longer = submittedAs ?? possible;
  const box = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(FIRST_HEIGHT);
  const [answer, setAnswer] = useState<Answer | null>(null);

  const key = question ? JSON.stringify(question) : '';
  const subject = question ? `${question.employmentId}|${question.leaveTypeId}|${submittedAs ?? ''}` : '';
  const answered = answer !== null && answer.key === key && answer.subject === subject && answer.flow !== null;

  useEffect(() => {
    if (!question || refused || waiting || answered) return;
    let current = true;
    const timer = setTimeout(async () => {
      let flow: LeaveApprovalFlow | null = null;
      try {
        flow = await action(question);
      } catch {
        // Shown as "cannot be shown right now"; Submit does not depend on this.
      }
      if (current) setAnswer({ key, subject, flow }); // the answer to a question the form has moved on from is dropped
    }, ASK_AFTER_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the question, `subject` part of it
  }, [action, key, subject, refused, waiting, answered]);

  const shown = answer !== null && question && answer.subject === subject ? answer : null;
  const busy = question !== null && !refused && (waiting || shown === null || shown.key !== key);
  useLayoutEffect(() => {
    if (key && !busy && !refused && box.current) setHeight(box.current.offsetHeight);
  }, [key, busy, refused, answer]);

  return (
    <section
      ref={box}
      aria-labelledby={titleId}
      data-testid="approval-flow"
      style={busy || refused ? { minHeight: height } : undefined}
      className="rounded-lg border border-border p-3 text-sm sm:col-span-2"
    >
      <h3 id={titleId} className="font-semibold text-foreground">
        {longer ? (
          <SameSpace show={submittedAs ? 'for' as const : 'own' as const} options={[{ key: 'own', text: t('approvalFlow.title') }, { key: 'for', text: t('approvalFlow.titleFor', { typeName: longer }) }]} />
        ) : t('approvalFlow.title')}
      </h3>
      <div aria-live="polite" aria-busy={busy} className={busy && shown ? 'opacity-60' : undefined}>
        {!question ? <Note>{t('approvalFlow.chooseType')}</Note>
          : refused ? <Note>{refused}</Note>
          : !shown ? <Note>{t('preview.loading')}</Note>
          : !shown.flow ? <Note>{t('approvalFlow.failed')}</Note>
          : shown.flow.state === 'dates_needed' ? <Note>{t('approvalFlow.enterDates')}</Note>
          : shown.flow.parts.map((part, i) => (
            <Fragment key={i}>
              {part.heading && (
                <h4 className={`${i ? 'mt-3' : 'mt-2'} font-semibold text-primary`}>{t('approvalFlow.part', part.heading)}</h4>
              )}
              <ol className={`${part.heading ? 'mt-1.5' : 'mt-2.5'} divide-y divide-border border-t border-border`}>
                {part.levels.map((level, n) => <Level key={n} number={n + 1} level={level} />)}
              </ol>
              {part.skipped.length > 0 && <Skipped kinds={part.skipped} />}
            </Fragment>
          ))}
      </div>
    </section>
  );
}

function Note({ children }: { children: string }) {
  return <p className="mt-1.5 text-muted-foreground">{children}</p>;
}

function Level({ number, level }: { number: number; level: LeaveFlowLevel }) {
  const t = useTranslations('leave');
  // The words of the overtime request, which shows its levels the same way.
  const tHistory = useTranslations('attendanceHistory');
  const tLevel = useTranslations('leaveApproval');
  const several = level.approvers.length > 1;
  return (
    <li className="flex gap-3 py-2.5 last:pb-0">
      <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{number}</span>
      <div className="min-w-0 break-words">
        <p className="text-xs text-muted-foreground">{tHistory('levelNumber', { level: number })}</p>
        {level.approvers.map((approver, i) => (
          <Approver key={i} approver={approver} joiner={i < level.approvers.length - 1 ? tLevel(level.everyone ? 'andLabel' : 'orLabel') : null} />
        ))}
        {several && <p className="text-xs text-muted-foreground">{t(level.everyone ? 'approvalFlow.everyone' : 'approvalFlow.anyOne')}</p>}
      </div>
    </li>
  );
}

function Approver({ approver, joiner }: { approver: LeaveFlowApprover; joiner: string | null }) {
  const t = useTranslations('leave');
  const tHistory = useTranslations('attendanceHistory');
  const tLevel = useTranslations('leaveApproval');
  if (approver.type === 'unavailable') return <p className="text-foreground">{t('approvalFlow.approverUnavailable')}</p>;
  const name = approver.type === 'person' ? [approver.name, approver.employeeCode].filter(Boolean).join(' · ')
    : approver.role === 'hr_admin' ? tHistory('hrApprover')
    : tLevel(({ hr_manager: 'hrManager', payroll: 'payroll', custom_role: 'customRole' } as const)[approver.role]);
  return (
    <>
      <p className="font-semibold text-foreground">{name}{joiner && <> {joiner}</>}</p>
      {approver.type === 'person' && approver.position && <p className="text-xs text-muted-foreground">{approver.position}</p>}
    </>
  );
}

const SUPERIOR_LABELS = ['directSuperior', 'managerManager', 'thirdLevelManager', 'fourthLevelManager', 'fifthLevelManager'] as const;

/** One line for each approver nobody holds for this employee. */
function Skipped({ kinds }: { kinds: readonly string[] }) {
  const t = useTranslations('leave');
  const tLevel = useTranslations('leaveApproval');
  const label = (kind: string) => {
    const depth = superiorDepthOf(kind);
    return tLevel(depth !== null ? SUPERIOR_LABELS[depth - 1] : kind === 'department_head' ? 'departmentHead' : 'businessUnitHead');
  };
  return (
    <div className="mt-2.5 space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
      {kinds.map((kind) => <p key={kind}>{t('approvalFlow.skipped', { approver: label(kind) })}</p>)}
    </div>
  );
}
