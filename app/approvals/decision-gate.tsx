'use client';

import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';

/**
 * 8c6b510b — what a page asks for before any leave decision on it, and what every decision on it carries: `ready` says whether a
 * decision may go on (and shows what is missing when it may not), `fields` go with every decision as hidden fields, and `steady`
 * keeps the page's buttons as wide as they are while they work. No page asks for anything today: Approvals is as it was, and
 * Leave › HR › Approve on Behalf is `steady` (SteadyDecisions).
 *
 * 46df174c — `send` is for a page that sends its decisions, and follows their answers, itself: View Details on Leave › HR ›
 * Application History keeps its own address, which with many filters is longer than an answer may carry.
 */
export type DecisionFields = Readonly<Record<string, string>>;
type DecisionAction = ComponentProps<typeof ActionNavigateForm>['action'];
export type DecisionGate = { ready: () => boolean; fields: DecisionFields; steady?: boolean; send?: (action: DecisionAction, formData: FormData) => Promise<void> };
const Gate = createContext<DecisionGate>({ ready: () => true, fields: {} });
export const DecisionGateProvider = Gate.Provider;
export const useDecisionGate = () => useContext(Gate);
const STEADY_GATE: DecisionGate = { ready: () => true, fields: {}, steady: true };
/** A page that asks for nothing and whose buttons keep their width. */
export const SteadyDecisions = ({ children }: { children: ReactNode }) => <DecisionGateProvider value={STEADY_GATE}>{children}</DecisionGateProvider>;

/** The form of one decision: the save form (components/action-navigate-form.tsx) with the row's own hidden `fields` and the
 *  page's. A decision that is not ready is not sent, and nothing typed in the form is lost; `onSent` runs when it is. */
export function DecisionForm({ action, fields, onSent, children, ...form }: Omit<ComponentProps<typeof ActionNavigateForm>, 'onSubmit'> & { fields?: DecisionFields; onSent?: () => void }) {
  const gate = useDecisionGate(), { send } = gate;
  return (
    <ActionNavigateForm {...form} action={send ? (formData) => send(action, formData) : action} onSubmit={(event) => { if (gate.ready()) onSent?.(); else event.preventDefault(); }}>
      {children}
      {Object.entries({ ...fields, ...gate.fields }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    </ActionNavigateForm>
  );
}

/** The words stay in the button, unseen, and the spinner turns in their place. */
const STEADY = 'relative data-[action-pending=true]:[-webkit-text-fill-color:transparent] [&>.action-spinner]:absolute [&>.action-spinner]:inset-0 [&>.action-spinner]:m-auto!';

/** The button that sends a decision. A working button says "Processing…", which is wider than Approve: the column grows, and every
 *  row of the table moves. A `steady` page keeps the button's own words and width; that it works is still announced. */
export function DecisionButton({ className, ...button }: Omit<ComponentProps<typeof Button>, 'type' | 'size'>) {
  const { steady } = useDecisionGate(), { pending } = useFormStatus();
  if (!steady) return <Button type="submit" size="sm" className={className} {...button} />;
  // A button that is said to be busy keeps its own words (components/ui/action-button.tsx).
  return <Button type="submit" size="sm" {...button} aria-busy={pending || undefined} className={cn(STEADY, className)} />;
}
