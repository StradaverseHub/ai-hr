import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { inputCls } from '@/components/ui';
import type { BuKpiRow } from '@/packs/performance/onehr/bu-kpi-service';
import { saveBuKpiAction, takeOffBuKpiAction } from '../../bu-kpi-actions';

export type WriteAt = { cycleId: string; group: string; companyId: string; unitName: string; mechanism: 'A' | 'B'; excellence: boolean;
  /** Set in an Early Year only: who may be chosen to carry a KPI. */
  early: { departments: string[]; people: { reviewId: string; name: string; code: string | null }[] } | null;
};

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

function Ticks({ name, legend, options, ticked }: { name: string; legend: string; options: { value: string; label: string }[]; ticked: string[] }) {
  return (
    <fieldset className="text-xs text-muted-foreground">
      <legend>{legend}</legend>
      <div className="max-h-32 min-w-48 overflow-y-auto rounded-md border border-border p-2">
        {options.map((o) => <label key={o.value} className="flex items-center gap-2"><input type="checkbox" name={name} value={o.value} defaultChecked={ticked.includes(o.value)} />{o.label}</label>)}
      </div>
    </fieldset>
  );
}

/** An Early Year's choice of who carries the KPI and how it is weighted. */
function EarlyFields({ row, early }: { row: BuKpiRow; early: NonNullable<WriteAt['early']> }) {
  const setup = row.setup, config = setup?.carriersConfig;
  const bands = setup?.weightBands ?? [];
  return (
    <div className="flex w-full flex-wrap items-start gap-3">
      <label className="text-xs text-muted-foreground">Who carries it
        <select name="carriers" defaultValue={setup?.carriers ?? 'everyone'} className={`${inputCls} block`}>
          <option value="everyone">Everyone in the unit</option>
          <option value="departments">Departments</option>
          <option value="grade">By grade</option>
          <option value="pick">Picked people</option>
          <option value="holders">Those who carry it now</option>
        </select>
      </label>
      <Ticks name="departments" legend="Departments" options={early.departments.map((d) => ({ value: d, label: d }))} ticked={config?.departments ?? []} />
      <Ticks name="people" legend="Picked people" options={early.people.map((p) => ({ value: p.reviewId, label: [p.name, p.code].filter(Boolean).join(' · ') }))}
        ticked={early.people.filter((p) => p.code && config?.people?.includes(p.code)).map((p) => p.reviewId)} />
      <Field label="Lowest grade" name="minGrade" value={config?.min} />
      <Field label="Highest grade" name="maxGrade" value={config?.max} />
      <label className="text-xs text-muted-foreground">Weight
        <select name="weightMode" defaultValue={setup?.weightMode ?? 'grade'} className={`${inputCls} block`}>
          <option value="grade">By grade band</option>
          <option value="one">One for all</option>
          <option value="own">Each keeps their own</option>
        </select>
      </label>
      <Field label="Weight % (one for all)" name="weightPct" value={setup?.weightBp == null ? null : setup.weightBp / 100} />
      <div className="space-y-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex gap-2">
            <Field label={`Band ${i + 1} from JG`} name={`bandMin${i}`} value={bands[i]?.min} />
            <Field label="to JG" name={`bandMax${i}`} value={bands[i]?.max} />
            <Field label="Weight %" name={`bandWeight${i}`} value={bands[i] ? bands[i].weightBp / 100 : null} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Add or edit one unit's setting, and take it off. Each is confirmed in a box naming the KPI and the unit. */
export function KpiForms({ row, at }: { row: BuKpiRow; at: WriteAt }) {
  const setup = row.setup, scoring = setup?.scoring ?? null;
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
        {at.early && <EarlyFields row={row} early={at.early} />}
        <div className="ml-auto">
          <ConfirmSubmit title={`${verb} ${row.name}?`} subtitle={at.unitName} description={`${verb}s the target, unit${at.early ? ', direction and weight' : ' and direction'} of ${row.name} for ${at.unitName} and updates the KPI lines of those who carry it.${at.early ? '' : ' Each person keeps their own weight.'}`} confirmLabel={verb} variant="default">{verb}</ConfirmSubmit>
        </div>
      </form>
      {setup && (
        <form action={takeOffBuKpiAction} className="flex justify-end">
          <Hidden row={row} at={at} />
          <ConfirmSubmit title={`Take off ${row.name}?`} subtitle={at.unitName} description={`Takes ${row.name} off ${at.unitName}'s BU KPIs. Lines it added are removed and other linked lines are released.`} confirmLabel="Take off">Take off</ConfirmSubmit>
        </form>
      )}
    </div>
  );
}
