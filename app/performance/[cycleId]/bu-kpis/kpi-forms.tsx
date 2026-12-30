import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { inputCls } from '@/components/ui';
import type { BuKpiRow } from '@/packs/performance/onehr/bu-kpi-service';
import { saveBuKpiAction, takeOffBuKpiAction } from '../../bu-kpi-actions';

export type WriteAt = { cycleId: string; group: string; companyId: string; unitName: string; mechanism: 'A' | 'B'; excellence: boolean };

function Field({ label, name, value }: { label: string; name: string; value?: string | number | null }) {
  return (
    <label className="text-xs text-muted-foreground">{label}
      <input name={name} inputMode={name === 'unit' ? undefined : 'decimal'} defaultValue={value ?? ''} className={`${inputCls} block w-28`} />
    </label>
  );
}

function Hidden({ row, at }: { row: BuKpiRow; at: WriteAt }) {
  return (
    <>
      <input type="hidden" name="cycleId" value={at.cycleId} />
      <input type="hidden" name="group" value={at.group} />
      <input type="hidden" name="companyId" value={at.companyId} />
      <input type="hidden" name="kpi" value={row.key} />
      {row.setup && <input type="hidden" name="setupId" value={row.setup.id} />}
      {(row.setup?.libraryId ?? row.libraryId) && <input type="hidden" name="libraryId" value={(row.setup?.libraryId ?? row.libraryId)!} />}
    </>
  );
}

/** Add or edit one unit's setting, and take it off. Each is confirmed in a box naming the KPI and the unit. */
export function KpiForms({ row, at }: { row: BuKpiRow; at: WriteAt }) {
  const setup = row.setup, scoring = setup?.scoring ?? null;
  if (row.carriers.length) {
    return <p className="border-b border-border p-4 text-sm text-muted-foreground">{row.carriers.length === 1 ? '1 person holds' : `${row.carriers.length} people hold`} it. Changing their lines from here is not built yet, so it cannot be saved or taken off.</p>;
  }
  const a = scoring?.mechanism === 'A' ? scoring : null, b = scoring?.mechanism === 'B' ? scoring : null;
  const verb = setup ? 'Save' : 'Add';
  return (
    <div className="space-y-3 border-b border-border p-4">
      <form action={saveBuKpiAction} className="flex flex-wrap items-end gap-3">
        <Hidden row={row} at={at} />
        <label className="text-xs text-muted-foreground">Direction
          <select name="method" defaultValue={scoring?.method ?? 'more'} className={`${inputCls} block`}>
            <option value="more">Higher is better</option>
            <option value="less">Lower is better</option>
          </select>
        </label>
        <Field label="Unit" name="unit" value={setup?.unit} />
        {at.mechanism === 'A' ? [0, 1, 2, 3, 4].map((i) => <Field key={i} label={`Rate ${i + 1}`} name={`rate${i + 1}`} value={a?.rates[i]} />) : (
          <>
            <Field label="Threshold" name="threshold" value={b?.threshold} />
            <Field label="Target" name="target" value={b?.target} />
            {at.excellence ? (
              <>
                <Field label="Excellence" name="excellence" value={b?.excellence} />
                <Field label="Multiplier" name="multiple" value={b?.multiple} />
              </>
            ) : <input type="hidden" name="multiple" value={b?.multiple ?? ''} />}
          </>
        )}
        {(!setup || setup.weightMode === 'one') && <Field label="Weight %" name="weightPct" value={setup?.weightBp == null ? null : setup.weightBp / 100} />}
        <div className="ml-auto">
          <ConfirmSubmit title={`${verb} ${row.name}?`} subtitle={at.unitName} description={`${verb}s the target, unit, direction and weight of ${row.name} for ${at.unitName}. No one's line changes.`} confirmLabel={verb} variant="default">{verb}</ConfirmSubmit>
        </div>
      </form>
      {setup && (
        <form action={takeOffBuKpiAction} className="flex justify-end">
          <Hidden row={row} at={at} />
          <ConfirmSubmit title={`Take off ${row.name}?`} subtitle={at.unitName} description={`Takes ${row.name} off ${at.unitName}'s BU KPIs. Its saved target and weight are no longer used.`} confirmLabel="Take off">Take off</ConfirmSubmit>
        </form>
      )}
    </div>
  );
}
