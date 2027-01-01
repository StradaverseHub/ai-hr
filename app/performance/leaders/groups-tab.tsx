'use client';
/** Calibration groups: make a group, tick the units it takes, pick who calibrates it, set how the two calls combine. */
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { employeeLabel } from '@/lib/employee-code';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { EmployeeSearchField, type EmployeeSearchOption } from '@/components/employee-search-field';
import { addCalibrationGroupMembersAction, appointLeaderSeatAction, calibrationGroupMembersAction, createCalibrationGroupAction, endCalibrationGroupMemberAction, renameCalibrationGroupAction, retireCalibrationGroupAction, joinCalibrationUnitsAction, setCalibrationRulesAction, takeOutCalibrationUnitAction } from './actions';
import type { ActionResult, CalibrationBoardView, GroupMemberView } from './model';

type Ask = { text: string; label: string; run: () => Promise<ActionResult<unknown>> };

export function GroupsTab({ board, chiefs, options }: { board: CalibrationBoardView; chiefs: Record<string, { employmentId: string; name: string | null } | null>; options: EmployeeSearchOption[] }) {
  const t = useTranslations('onehr.leaders');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [ticked, setTicked] = useState<Record<string, string[]>>({});
  const [chief, setChief] = useState<Record<string, string>>({});
  const [share, setShare] = useState<Record<string, number>>({});
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);
  const search = { placeholder: t('search.placeholder'), ariaLabel: t('search.ariaLabel'), resultsLabel: t('search.results'), noMatches: t('search.noMatches'), clear: t('search.clear') };
  const unitName = (id: string) => board.units.find((u) => u.id === id)?.name ?? '';

  const run = (a: Ask) => {
    setAsk(null);
    start(async () => {
      setError('');
      const r = await a.run();
      if ('error' in r) { setError(r.error); return; }
      setName(''); setTicked({}); setChief({}); setShare({}); setRenamed({});
      setVersion((v) => v + 1);
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Card className="space-y-2">
        <Field label={t('groups.name')}><input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
        <div className="flex justify-end">
          <Button type="button" disabled={busy || !name.trim()} onClick={() => setAsk({ text: t('groups.confirmMake', { group: name.trim() }), label: t('groups.make'), run: () => createCalibrationGroupAction(name.trim()) })}>{t('groups.make')}</Button>
        </div>
      </Card>
      {board.groups.map((g) => {
        const picked = ticked[g.id] ?? [];
        const holder = chiefs[g.id] ?? null;
        const next = chief[g.id] ?? '';
        const value = share[g.id] ?? g.share;
        const free = board.units.filter((u) => u.groupId !== g.id);
        return (
          <Card key={g.id} className="space-y-3">
            <h3 className="font-medium">{g.name}</h3>
            <Field label={t('groups.name')}><input value={renamed[g.id] ?? g.name} maxLength={200} onChange={(e) => setRenamed({ ...renamed, [g.id]: e.target.value })} className={inputCls} /></Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy || !!g.frozen} onClick={() => setAsk({ text: t('groups.confirmRetire', { group: g.name }), label: t('groups.retire'), run: () => retireCalibrationGroupAction(g.id) })}>{t('groups.retire')}</Button>
              <Button type="button" disabled={busy || !(renamed[g.id] ?? '').trim() || renamed[g.id]?.trim() === g.name} onClick={() => setAsk({ text: t('groups.confirmRename', { group: g.name, name: (renamed[g.id] ?? '').trim() }), label: t('rename'), run: () => renameCalibrationGroupAction(g.id, (renamed[g.id] ?? '').trim()) })}>{t('rename')}</Button>
            </div>
            {g.frozen && <p className="text-sm text-muted-foreground">{t('groups.frozen', { why: g.frozen })}</p>}
            <ul className="space-y-1">
              {g.units.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 text-sm">
                  <span>{t('groups.unit', { unit: u.name, count: u.people })}</span>
                  <Button type="button" size="sm" variant="outline" disabled={busy || !!g.frozen} onClick={() => setAsk({ text: t('groups.confirmTakeOut', { unit: u.name, group: g.name, count: u.people }), label: t('groups.takeOut'), run: () => takeOutCalibrationUnitAction(g.id, u.id, g.was) })}>{t('groups.takeOut')}</Button>
                </li>
              ))}
            </ul>
            {!g.frozen && (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t('groups.units')}</legend>
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {free.map((u) => (
                    <label key={u.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" disabled={!!u.groupId || !!u.blocked} checked={picked.includes(u.id)}
                        onChange={(e) => setTicked({ ...ticked, [g.id]: e.target.checked ? [...picked, u.id] : picked.filter((id) => id !== u.id) })} />
                      <span>{u.name}</span>
                      {(u.groupName || u.blocked) && <span className="text-muted-foreground">{u.groupName ?? u.blocked}</span>}
                    </label>
                  ))}
                </div>
                <div className="flex justify-end">
                  <Button type="button" disabled={busy || !picked.length} onClick={() => setAsk({ text: t('groups.confirmJoin', { units: picked.map(unitName).join(', '), group: g.name }), label: t('groups.join'), run: () => joinCalibrationUnitsAction(g.id, picked, g.was) })}>{t('groups.join')}</Button>
                </div>
              </fieldset>
            )}
            <People key={`${g.id}-${version}`} group={g} options={options.filter((o) => o.value !== holder?.employmentId)} search={search} busy={busy} ask={setAsk} />
            <div className="space-y-1">
              <p className="text-sm">{t('groups.calibrator')} <span className="font-medium">{holder?.name ?? t('line.nobody')}</span></p>
              <EmployeeSearchField key={`${g.id}-${holder?.employmentId ?? ''}`} employees={options.filter((o) => o.value !== holder?.employmentId)} onValueChange={(v) => setChief({ ...chief, [g.id]: v })} labels={search} />
              <div className="flex justify-end">
                <Button type="button" disabled={busy || !next} onClick={() => setAsk({ text: t('groups.confirmCalibrator', { person: optionLabel(options, next), group: g.name }), label: t('save'), run: () => appointLeaderSeatAction({ seatType: 'group_chief', companyId: null, calibrationGroupId: g.id, holderEmploymentId: next, expectedHolderEmploymentId: holder?.employmentId ?? null }) })}>{t('save')}</Button>
              </div>
            </div>
            <Field label={t('groups.share')}><input type="number" min={1} max={100} value={value} onChange={(e) => setShare({ ...share, [g.id]: Number(e.target.value) })} className={inputCls} /></Field>
            <div className="flex justify-end">
              <Button type="button" disabled={busy || value === g.share} onClick={() => setAsk({ text: t('groups.confirmRules', { group: g.name, chief: value, ceo: 100 - value }), label: t('save'), run: () => setCalibrationRulesAction(g.id, value, g.was) })}>{t('save')}</Button>
            </div>
          </Card>
        );
      })}
      {ask && <ConfirmDialog title={ask.label} description={ask.text} confirmLabel={ask.label} variant="default" onConfirm={() => run(ask)} onCancel={() => setAsk(null)} />}
    </div>
  );
}

/** The people in one group: add one, or take one out. Loaded when asked for. */
const optionLabel = (options: readonly EmployeeSearchOption[], id: string) => {
  const o = options.find((x) => x.value === id);
  return o ? [o.name, o.employeeCode].filter(Boolean).join(' · ') : '';
};

function People({ group, options, search, busy, ask }: { group: CalibrationBoardView['groups'][number]; options: EmployeeSearchOption[]; search: React.ComponentProps<typeof EmployeeSearchField>['labels']; busy: boolean; ask: (a: Ask) => void }) {
  const t = useTranslations('onehr.leaders');
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<GroupMemberView[]>([]);
  const [error, setError] = useState('');
  const [next, setNext] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    void calibrationGroupMembersAction(group.id).then((r) => { if (!live) return; if ('error' in r) setError(r.error); else setMembers(r.data); });
    return () => { live = false; };
  }, [open, group.id]);
  if (!open) return <div className="flex justify-end"><Button type="button" variant="outline" onClick={() => setOpen(true)}>{t('colMembers')}</Button></div>;
  const frozen = busy || !!group.frozen;
  const named = (m: GroupMemberView) => employeeLabel(m.employeeCode, m.name ?? '');
  return (
    <div className="space-y-2">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <ul className="max-h-48 space-y-1 overflow-y-auto">
        {members.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 text-sm">
            <span>{named(m)}</span>
            <Button type="button" size="sm" variant="outline" disabled={frozen} onClick={() => ask({ text: t('groups.confirmRemove', { person: named(m), group: group.name }), label: t('removeMember'), run: () => endCalibrationGroupMemberAction(m.id) })}>{t('removeMember')}</Button>
          </li>
        ))}
      </ul>
      <EmployeeSearchField employees={options.filter((o) => !members.some((m) => m.employmentId === o.value))} onValueChange={setNext} labels={search} />
      <div className="flex justify-end">
        <Button type="button" disabled={frozen || !next} onClick={() => ask({ text: t('groups.confirmAdd', { person: optionLabel(options, next), group: group.name }), label: t('add'), run: () => addCalibrationGroupMembersAction(group.id, [next]) })}>{t('add')}</Button>
      </div>
    </div>
  );
}
