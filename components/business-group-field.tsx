'use client';
import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { businessGroupState, type BusinessGroupAnswer, type BusinessGroupState } from '@/lib/business-group-state';
import { ORGANISATION_TEXT_BOX } from '@/lib/organisation-assignment-layout';

/**
 * The Business Group answer for a form. While a new date is read the last answer for the SAME company stays on screen,
 * so the cell does not blink on every change of the join date. Another company starts from "loading" again.
 */
export function useBusinessGroupState(read: { data?: BusinessGroupAnswer | null; failed?: boolean }, companyId: string): BusinessGroupState {
  const state = businessGroupState(read);
  const [last, setLast] = useState<{ companyId: string; state: BusinessGroupState } | null>(null);
  if (state.kind !== 'waiting' && (last?.companyId !== companyId || JSON.stringify(last.state) !== JSON.stringify(state))) setLast({ companyId, state });
  return state.kind === 'waiting' && last?.companyId === companyId ? last.state : state;
}

/**
 * Board f15cbbcc — ONE BOX, ONE CAPTION, WHATEVER THE ANSWER. The list (`children`), the value from Group structure and
 * the waiting state are the same height in the same place, and every caption that can appear is laid over the others, so
 * the row keeps its height when the answer arrives. Goes inside the Business Group field, which owns the label.
 *
 * `settled`: the answer came with the page and nothing on screen asks again, so no room is kept for another caption.
 * `stored`: the value an existing record already holds. It stays on it when Group structure gives none for the date or
 * cannot be read, so it is what the box shows then.
 */
export function BusinessGroupBox({ state, children, chooseCaption, settled = false, stored }: { state: BusinessGroupState; children: ReactNode; chooseCaption?: ReactNode; settled?: boolean; stored?: string | null }) {
  const t = useTranslations('derivedOrganisation');
  const captions: { key: string; on: boolean; content: ReactNode; alert?: boolean }[] = [
    ...(chooseCaption ? [{ key: 'choose', on: state.kind === 'choose', content: chooseCaption }] : []),
    { key: 'derived', on: state.kind === 'set' || state.kind === 'open' || (state.kind === 'kept' && !stored), content: t('derived') },
    { key: 'unavailable', on: state.kind === 'unavailable', content: t('unavailable'), alert: true },
  ].filter((caption) => caption.on || !settled);
  const text = state.kind === 'set' ? state.value
    : state.kind === 'open' ? t(state.reason)
    : state.kind === 'kept' ? stored || t('missingBusinessUnit')
    : state.kind === 'waiting' ? t('loading') : stored || '—';
  const known = state.kind === 'set' || (!!stored && (state.kind === 'kept' || state.kind === 'unavailable'));
  return (
    <>
      {state.kind === 'choose' ? children : (
        <span data-business-group={state.kind} role={state.kind === 'waiting' ? 'status' : undefined}
          className={cn(ORGANISATION_TEXT_BOX, 'h-9', known ? 'text-foreground' : 'text-muted-foreground')}>
          <span className="line-clamp-2 break-words leading-tight">{text}</span>
        </span>
      )}
      {captions.length > 0 && (
        <span className="grid text-xs text-muted-foreground">
          {captions.map((caption) => (
            <span key={caption.key} role={caption.on && caption.alert ? 'alert' : undefined}
              className={cn('col-start-1 row-start-1', caption.alert && 'text-destructive', !caption.on && 'invisible')}>
              {caption.content}
            </span>
          ))}
        </span>
      )}
    </>
  );
}
