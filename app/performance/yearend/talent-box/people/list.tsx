'use client';
/** The named people with Add and Remove, each behind the app's confirm box. A person is picked, never typed. */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Combobox } from '@/components/ui/combobox';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { StepPerson } from '@/packs/performance/onehr/yearend-talent-box-step';
import { changeTalentBoxPerson } from './actions';

export function PeopleList({ people }: { people: StepPerson[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState('');
  const [asking, setAsking] = useState<{ person: StepPerson; add: boolean } | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const named = people.filter((p) => p.named);
  const free = people.filter((p) => !p.named);
  const chosen = free.find((p) => String(p.id) === picked);
  const change = async (person: StepPerson, add: boolean) => {
    setAsking(null);
    setBusy(true);
    setWords(await changeTalentBoxPerson(person.id, add));
    setPicked('');
    setBusy(false);
    router.refresh();
  };
  return (
    <>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Combobox name="tbox_person" value={picked} onValueChange={setPicked} controlled ariaLabel="Person"
          placeholder="Pick a person" searchPlaceholder="Search name or Employee ID" noResultsLabel="No matches" legacySuffix=""
          options={free.map((p) => ({ value: String(p.id), label: `${p.name} (${p.employeeId})`, description: p.calibrates }))} />
        <button type="button" className="primary" disabled={busy || !chosen}
          onClick={() => chosen && setAsking({ person: chosen, add: true })}>Add</button>
      </div>
      {words ? <p role="status" className="my-2 text-sm">{words}</p> : null}
      <ul className="mt-2 text-sm">
        {named.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 border-b py-2">
            <span>
              <b className="block">{p.name}</b>
              <span className="text-muted-foreground">
                {[p.employeeId, p.calibrates, p.locked ? 'Has locked this cycle' : null].filter(Boolean).join(' · ')}
              </span>
            </span>
            <button type="button" disabled={busy} onClick={() => setAsking({ person: p, add: false })}>Remove</button>
          </li>
        ))}
        {named.length ? null : <li className="py-2 text-muted-foreground">Nobody yet.</li>}
      </ul>
      {asking && (
        <ConfirmDialog title={`${asking.add ? 'Add' : 'Remove'} ${asking.person.name}?`}
          description={asking.add
            ? `${asking.person.name} saves Performance and Potential, then locks on the Talent Box.`
            : `${asking.person.name} goes back to locking on the Performance and Potential tables.`}
          confirmLabel={asking.add ? 'Add' : 'Remove'} variant={asking.add ? 'default' : 'destructive'}
          onConfirm={() => void change(asking.person, asking.add)} onCancel={() => setAsking(null)} />
      )}
    </>
  );
}
