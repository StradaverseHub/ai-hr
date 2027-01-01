'use client';

import { useState } from 'react';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { ChoiceSelect, type ChoiceSelectOption } from '@/components/ui/choice-select';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { onehrAssignTicketAction } from './actions';

/** Holds the picked person so the confirmation can name them. */
export function OnehrAssignForm({ action, ticketId, updatedAt, current, options, words, className }: {
  action: typeof onehrAssignTicketAction; ticketId: string; updatedAt: string; current: string; options: ChoiceSelectOption[];
  words: { title: string; label: string; button: string; confirmTitle: string; give: string; take: string }; className: string;
}) {
  const [picked, setPicked] = useState(current);
  const name = options.find((o) => o.value === picked)?.label ?? '';
  return (
    <ActionNavigateForm action={action} className="space-y-3" data-desk-onehr-assign>
      <input type="hidden" name="ticketId" value={ticketId} />
      <input type="hidden" name="updatedAt" value={updatedAt} />
      <h2 className="text-sm font-semibold">{words.title}</h2>
      <ChoiceSelect name="assigneeUserId" aria-label={words.label} className={className} value={picked} onChange={setPicked} options={options} />
      <div className="flex justify-end">
        <ConfirmSubmit variant="default" confirmVariant="default" disableWhilePending title={words.confirmTitle}
          description={picked === 'none' ? words.take : words.give.replace('{name}', name)} confirmLabel={words.button}
          disabled={picked === current}>
          {words.button}
        </ConfirmSubmit>
      </div>
    </ActionNavigateForm>
  );
}
