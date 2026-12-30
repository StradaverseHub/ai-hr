import { Button } from '@/components/ui';
import type { ActionNavigation } from '@/lib/action-navigation';
import { DecisionForm, type DecisionFields } from './decision-gate';

/** Category-panel return params (2dec6406): every decide form carries the current category + sort so the
 *  action's redirect lands back on the SAME filtered view (success and error paths alike). */
export type NavParams = { category: string; sort: string };

export function NavFields({ nav }: { nav: NavParams }) {
  return (
    <>
      <input type="hidden" name="category" value={nav.category} />
      <input type="hidden" name="sort" value={nav.sort} />
    </>
  );
}

export function DecideButtons({
  action,
  id,
  disabled,
  labels,
  nav,
  rejectReasonLabel,
  workflowStage,
  workflowParticipant,
  remarksLabel,
  fields,
}: {
  action: (fd: FormData) => Promise<ActionNavigation>;
  id: string;
  disabled?: boolean;
  labels: { yourRequest: string; approve: string; reject: string };
  nav: NavParams;
  rejectReasonLabel?: string;
  workflowStage?: number;
  workflowParticipant?: string | null;
  remarksLabel?: string;
  /** 8c6b510b — hidden fields of this row's own, such as the approver and the step on Approve on Behalf. */
  fields?: DecisionFields;
}) {
  if (disabled) {
    return <span className="text-xs text-muted-foreground">{labels.yourRequest}</span>;
  }
  return (
    <div data-approval-surface className="flex items-center justify-end gap-2">
      <DecisionForm action={action} fields={fields}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="workflowStage" value={workflowStage ?? ''} />
        <input type="hidden" name="workflowParticipant" value={workflowParticipant ?? ''} />
        <input type="hidden" name="decision" value="approved" />
        <NavFields nav={nav} />
        {remarksLabel && <label className="block text-xs">{remarksLabel}<textarea name="remarks" maxLength={1000} className="block min-h-20 w-full rounded border border-border bg-background p-2" /></label>}
        <Button type="submit" size="sm" data-action-approval>
          {labels.approve}
        </Button>
      </DecisionForm>
      {rejectReasonLabel ? <details><summary className="cursor-pointer text-sm">{labels.reject}</summary>      <DecisionForm action={action} fields={fields}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="workflowStage" value={workflowStage ?? ''} />
        <input type="hidden" name="workflowParticipant" value={workflowParticipant ?? ''} />
        <input type="hidden" name="decision" value="rejected" />
        <NavFields nav={nav} />
        {rejectReasonLabel && <label className="block text-xs">{rejectReasonLabel}<textarea name="rejectReason" required maxLength={1000} className="block min-h-20 w-full rounded border border-border bg-background p-2" /></label>}
        <Button type="submit" size="sm" variant="outline">
          {labels.reject}
        </Button>
      </DecisionForm></details> :       <DecisionForm action={action} fields={fields}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="workflowStage" value={workflowStage ?? ''} />
        <input type="hidden" name="workflowParticipant" value={workflowParticipant ?? ''} />
        <input type="hidden" name="decision" value="rejected" />
        <NavFields nav={nav} />
        <Button type="submit" size="sm" variant="outline">
          {labels.reject}
        </Button>
      </DecisionForm>}

    </div>
  );
}
