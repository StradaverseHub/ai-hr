'use client';
/** Calibration groups inside one unit: named people whom someone calibrates in place of the unit's BU CEO. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { EmployeeSearchField, type EmployeeSearchOption } from '@/components/employee-search-field';
import { endBuGroupAction, saveBuGroupAction } from './actions';
import type { ActionResult, LeadersData, UnitGroupView } from './model';

type Ask = { text: string; label: string; run: () => Promise<ActionResult<unknown>> };
type Props = { data: LeadersData; options: EmployeeSearchOption[]; label: (id: string, fallback?: string | null) => string };
type Shared = Props & { busy: boolean; ask: (a: Ask) => void };

export function UnitGroupsTab(props: Props) {
  const t = useTranslations('onehr.leaders');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const run = (a: Ask) => {
    setAsk(null);
    start(async () => {
      setError('');
      const r = await a.run();
      if ('error' in r) { setError(r.error); return; }
      setVersion((v) => v + 1);
      router.refresh();
    });
  };
  const shared = { ...props, busy, ask: setAsk };
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <MakeGroup key={`make-${version}`} {...shared} />
      {props.data.unitGroups.map((g) => <GroupCard key={`${g.id}-${version}`} group={g} {...shared} />)}
      {ask && <ConfirmDialog title={ask.label} description={ask.text} confirmLabel={ask.label} variant="default" onConfirm={() => run(ask)} onCancel={() => setAsk(null)} />}
    </div>
  );
}

function useSearchLabels() {
  const t = useTranslations('onehr.leaders');
  return { placeholder: t('search.placeholder'), ariaLabel: t('search.ariaLabel'), resultsLabel: t('search.results'), noMatches: t('search.noMatches'), clear: t('search.clear') };
}

/** The unit's own people a group may still take: not its BU CEO, not in a group already. The service decides again. */
function freePeople({ data, options }: Props, companyId: string) {
  const taken = new Set([
    ...data.unitGroups.flatMap((g) => g.people.map((p) => p.id)),
    ...data.seats.filter((s) => s.seatType === 'bu_ceo' && s.companyId === companyId).map((s) => s.holderEmploymentId),
  ]);
  const own = new Set(data.people.filter((p) => p.companyId === companyId && !taken.has(p.employmentId)).map((p) => p.employmentId));
  return options.filter((o) => own.has(o.value));
}

function PeopleList({ people, busy, onTakeOff }: { people: { id: string; name: string }[]; busy: boolean; onTakeOff: (p: { id: string; name: string }) => void }) {
  const t = useTranslations('onehr.leaders');
  return (
    <ul className="max-h-48 space-y-1 overflow-y-auto">
      {people.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-3 text-sm">
          <span>{p.name}</span>
          <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`${t('removeMember')}: ${p.name}`} onClick={() => onTakeOff(p)}>{t('removeMember')}</Button>
        </li>
      ))}
    </ul>
  );
}

function MakeGroup(props: Shared) {
  const { data, options, label, busy, ask } = props;
  const t = useTranslations('onehr.leaders');
  const search = useSearchLabels();
  const [unit, setUnit] = useState('');
  const [name, setName] = useState('');
  const [calibrator, setCalibrator] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const units = data.companies.filter((c) => c.parentCompanyId && !c.isGroupNode);
  const unitName = units.find((u) => u.id === unit)?.name ?? '';
  const group = name.trim();
  return (
    <Card className="space-y-3">
      <Field label={t('companyFilter')}>
        <select value={unit} onChange={(e) => { setUnit(e.target.value); setPicked([]); }} className={inputCls}>
          <option value="">{t('unitGroups.pickUnit')}</option>
          {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </Field>
      <Field label={t('groups.name')}><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
      <div className="space-y-1">
        <p className="text-sm font-medium">{t('unitGroups.calibrator')}</p>
        <EmployeeSearchField employees={options.filter((o) => !picked.includes(o.value))} onValueChange={setCalibrator} labels={search} />
      </div>
      {unit && (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t('colPeople')}</p>
          <PeopleList people={picked.map((id) => ({ id, name: label(id) }))} busy={busy} onTakeOff={(p) => setPicked(picked.filter((id) => id !== p.id))} />
          <EmployeeSearchField key={`${unit}-${picked.length}`} employees={freePeople(props, unit).filter((o) => o.value !== calibrator && !picked.includes(o.value))}
            onValueChange={(v) => { if (v) setPicked([...picked, v]); }} labels={search} />
        </div>
      )}
      <div className="flex justify-end">
        <Button type="button" disabled={busy || !unit || !group || !calibrator || !picked.length} onClick={() => ask({
          text: t('unitGroups.confirmMake', { group, unit: unitName, person: label(calibrator), people: picked.map((id) => label(id)).join(', ') }), label: t('groups.make'),
          run: () => saveBuGroupAction({ companyId: unit, name: group, calibratorId: calibrator, employmentIds: picked }),
        })}>{t('groups.make')}</Button>
      </div>
    </Card>
  );
}

function GroupCard({ group: g, ...props }: Shared & { group: UnitGroupView }) {
  const { options, label, busy, ask } = props;
  const t = useTranslations('onehr.leaders');
  const search = useSearchLabels();
  const [name, setName] = useState(g.name);
  const [calibrator, setCalibrator] = useState('');
  const [next, setNext] = useState('');
  const ids = g.people.map((p) => p.id);
  const calibratorName = label(g.calibratorId, g.calibrator);
  // Every save sends the whole group, with the one thing that changes.
  const save = (change: Partial<{ name: string; calibratorId: string; employmentIds: string[] }>) =>
    () => saveBuGroupAction({ groupId: g.id, companyId: g.companyId, name: g.name, calibratorId: g.calibratorId, employmentIds: ids, ...change });
  return (
    <Card className="space-y-3">
      <h3 className="font-medium">{g.name} <span className="font-normal text-muted-foreground">· {g.unit}</span></h3>
      <Field label={t('groups.name')}><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
      <div className="flex justify-end">
        <Button type="button" disabled={busy || !name.trim() || name.trim() === g.name} onClick={() => ask({ text: t('groups.confirmRename', { group: g.name, name: name.trim() }), label: t('rename'), run: save({ name: name.trim() }) })}>{t('rename')}</Button>
      </div>
      <div className="space-y-1">
        <p className="text-sm">{t('groups.calibrator')} <span className="font-medium">{calibratorName}</span></p>
        <EmployeeSearchField employees={options.filter((o) => o.value !== g.calibratorId && !ids.includes(o.value))} onValueChange={setCalibrator} labels={search} />
        <div className="flex justify-end">
          <Button type="button" disabled={busy || !calibrator} onClick={() => ask({ text: t('unitGroups.confirmCalibrator', { person: label(calibrator), group: g.name, was: calibratorName }), label: t('save'), run: save({ calibratorId: calibrator }) })}>{t('save')}</Button>
        </div>
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{t('colPeople')}</p>
        <PeopleList people={g.people.map((p) => ({ id: p.id, name: label(p.id, p.name) }))} busy={busy}
          onTakeOff={(p) => ask({ text: t('unitGroups.confirmTakeOff', { person: p.name, group: g.name, unit: g.unit }), label: t('removeMember'), run: save({ employmentIds: ids.filter((id) => id !== p.id) }) })} />
        <EmployeeSearchField employees={freePeople(props, g.companyId).filter((o) => o.value !== g.calibratorId)} onValueChange={setNext} labels={search} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => ask({ text: t('unitGroups.confirmEnd', { group: g.name, unit: g.unit, count: g.people.length }), label: t('unitGroups.end'), run: () => endBuGroupAction(g.id) })}>{t('unitGroups.end')}</Button>
        <Button type="button" disabled={busy || !next} onClick={() => ask({ text: t('groups.confirmAdd', { person: label(next), group: g.name }), label: t('add'), run: save({ employmentIds: [...ids, next] }) })}>{t('add')}</Button>
      </div>
    </Card>
  );
}
