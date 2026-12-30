'use client';
/** "Add a person": picked from the list, never typed, and confirmed by name before it is saved. */
import { useActionState, useState } from 'react';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { CUT_TICK, ROUTE_LABEL, type GradehRoute } from '@/packs/performance/onehr/gradeh-people-model';
import { addGradehAction, type AddGradehState } from './actions';

const field = 'ui-field h-9 w-full rounded-md border border-input bg-card px-3 text-sm';

export function AddGradehPerson({ cycleId, cycleName, people, isSuper }: {
  cycleId: string; cycleName: string; people: ComboboxOption[]; isSuper: boolean;
}) {
  const [state, action, pending] = useActionState<AddGradehState, FormData>(addGradehAction, {});
  const [person, setPerson] = useState('');
  const [route, setRoute] = useState<GradehRoute | ''>('');
  const [reason, setReason] = useState('');
  const [bringIn, setBringIn] = useState(false);
  const picked = people.find((p) => p.value === person);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="cycleId" value={cycleId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Person</span>
          <Combobox name="employmentId" controlled value={person} onValueChange={setPerson} options={people} searchValue={false}
            ariaLabel="Person" placeholder="Choose a person" searchPlaceholder="Search name or Employee ID"
            noResultsLabel="Nobody found" legacySuffix="" />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Route</span>
          <select name="route" className={field} value={route} onChange={(e) => setRoute(e.target.value as GradehRoute | '')}>
            <option value="">Choose the route</option>
            {Object.entries(ROUTE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Reason</span>
        <textarea name="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm" />
      </label>
      {isSuper && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="bringIn" value="1" checked={bringIn} onChange={(e) => setBringIn(e.target.checked)} />
          {CUT_TICK}
        </label>
      )}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      <div className="flex justify-end">
        <ConfirmSubmit variant="default" size="sm" disableWhilePending disabled={pending || !picked || !route || !reason.trim()}
          title="Add this person?" confirmLabel="Add"
          description={picked && route ? `Add ${picked.label} to ${cycleName} Grade H, route ${ROUTE_LABEL[route]}${bringIn ? ', despite the cut-off' : ''}.` : undefined}>
          Add
        </ConfirmSubmit>
      </div>
    </form>
  );
}
