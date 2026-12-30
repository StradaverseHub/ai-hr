'use client';

import { createContext, useContext, type ComponentProps } from 'react';
import { ActionNavigateForm } from '@/components/action-navigate-form';

/**
 * 8c6b510b — what a page asks for before any leave decision on it, and what every decision on it carries. Approvals asks for
 * nothing. Leave › HR › Approve on Behalf asks why the person is acting, once above its tables: `ready` says whether a
 * decision may go on (and shows what is missing when it may not), `fields` go with every decision as hidden fields.
 */
export type DecisionFields = Readonly<Record<string, string>>;
export type DecisionGate = { ready: () => boolean; fields: DecisionFields };
const Gate = createContext<DecisionGate>({ ready: () => true, fields: {} });
export const DecisionGateProvider = Gate.Provider;
export const useDecisionGate = () => useContext(Gate);

/** The form of one decision: the save form (components/action-navigate-form.tsx) with the row's own hidden `fields` and the
 *  page's. A decision that is not ready is not sent, and nothing typed in the form is lost; `onSent` runs when it is. */
export function DecisionForm({ fields, onSent, children, ...form }: Omit<ComponentProps<typeof ActionNavigateForm>, 'onSubmit'> & { fields?: DecisionFields; onSent?: () => void }) {
  const gate = useDecisionGate();
  return (
    <ActionNavigateForm {...form} onSubmit={(event) => { if (gate.ready()) onSent?.(); else event.preventDefault(); }}>
      {children}
      {Object.entries({ ...fields, ...gate.fields }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    </ActionNavigateForm>
  );
}
