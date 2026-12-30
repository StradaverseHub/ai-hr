'use client';
import { useState } from 'react';
import { EmployeeSearchField, type EmployeeSearchOption } from '@/components/employee-search-field';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { HELD_KINDS, HELD_MAX_LINES, HELD_REASON_MAX, WAITS_FOR, type HeldKind } from '@/packs/performance/onehr/held-lines-model';
import { holdLineAction } from './actions';

const LABELS = {
  placeholder: 'Search by Employee ID or name', ariaLabel: 'Search employee', resultsLabel: 'Employee search results',
  noMatches: 'No matching employee', clear: 'Clear employee',
};

/** Record lines an import left out: whose, how many, why, and what frees them. */
export function HoldForm({ people }: { people: EmployeeSearchOption[] }) {
  const [who, setWho] = useState(''), [kind, setKind] = useState<HeldKind>('kpi');
  const person = people.find((p) => p.value === who);
  return (
    <Card>
      <h2 className="font-semibold">Hold lines</h2>
      <form action={holdLineAction} className="mt-3 space-y-3">
        <input type="hidden" name="employmentId" value={who} />
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <span className="text-sm font-medium">Person</span>
            <EmployeeSearchField employees={people} onValueChange={setWho} labels={LABELS} />
          </div>
          <Field label="What is held">
            <select name="kind" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as HeldKind)}>
              {Object.entries(HELD_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          {kind !== 'hod' && (
            <Field label="Lines in the file"><input name="lines" type="number" min={1} max={HELD_MAX_LINES} required className={inputCls} /></Field>
          )}
          <Field label="What frees it">
            <select name="waitsFor" className={inputCls} defaultValue="taking_part">
              {Object.entries(WAITS_FOR).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="File"><input name="sourceFile" required maxLength={200} className={inputCls} /></Field>
          <Field label="Rows"><input name="sourceRows" maxLength={200} className={inputCls} /></Field>
        </div>
        <Field label="Why it is held"><textarea name="reason" required maxLength={HELD_REASON_MAX} rows={2} className={inputCls} /></Field>
        <div className="flex justify-end">
          <ConfirmSubmit variant="default" disabled={!person} title={person ? `Hold ${HELD_KINDS[kind]} for ${person.name}?` : 'Hold lines'}
            description="They stay on this page until someone marks them loaded or dropped. Nothing is loaded by itself." confirmLabel="Hold">Hold</ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
