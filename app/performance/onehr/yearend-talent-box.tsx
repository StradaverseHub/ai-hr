'use client';
// The Talent Box: title bar, one row of unit buttons, the 3x3 box and the people list side by side. Data, the move
// action and the app's confirm box come in as props.
import { useState, type ReactNode } from 'react';
import { TABLE_BANDS } from '../../../packs/performance/onehr/yearend-calib-table-model';
import { talentCategory } from '../../../packs/performance/onehr/yearend-talent-move-model';
import type { BoxPerson, TalentBox } from '../../../packs/performance/onehr/yearend-talent-box-service';

export interface TalentBoxConfirm { title: string; message: string; ok: string }
export interface TalentBoxProps {
  /** The chosen unit's or group's name. */
  unit: string;
  /** The card's title, where it isn't the calibration's. */
  title?: string;
  /** The unit buttons; empty when there is nothing to choose. */
  nav: ReactNode;
  box: TalentBox;
  confirm?: (box: TalentBoxConfirm) => Promise<boolean>;
  /** Resolves to the words to show; the host passes the new `box` back. Left out, with `confirm`, where the box is read only. */
  onMove?: (subjectId: number, perf: string, potential: string, remark: string) => Promise<string>;
  /** True where a move needs no remark. */
  remarkOptional?: boolean;
  /** What opens under a name where the box is read only. */
  summary?: (person: BoxPerson) => ReactNode;
  /** The card's own actions, bottom right. */
  actions?: ReactNode;
  /** Left out where this box has no lock. */
  onLock?: () => Promise<string>;
}

/** Each column's bands; the first names the column's category. */
const COLUMNS = [
  { label: 'Low · UA · BE', bands: ['BE', 'UA'] },
  { label: 'Mid · ME', bands: ['ME'] },
  { label: 'High · AE · OU', bands: ['AE', 'OU'] },
] as const;
const ROWS = ['High', 'Mid', 'Low'] as const;

const moved = (p: BoxPerson): boolean => [p.pm, p.pot].some((a) => !a.isDefault && a.cameIn !== null && a.band !== a.cameIn);
const initials = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const share = (n: number, of: number): string => `${of ? Math.round((n * 100) / of) : 0}%`;
const inCell = (p: BoxPerson, bands: readonly string[], pot: string): boolean =>
  p.placed && bands.includes(p.pm.band ?? '') && p.pot.band === pot;
const labelOf = (axis: 'pm' | 'pot', band: string): string => TABLE_BANDS[axis].find(([b]) => b === band)?.[1] ?? band;

function Editor({ person, locked, remarkOptional, confirm, onMove, say }: {
  person: BoxPerson; locked: boolean; remarkOptional: boolean; confirm: NonNullable<TalentBoxProps['confirm']>; onMove: NonNullable<TalentBoxProps['onMove']>; say: (w: string) => void;
}) {
  const [perf, setPerf] = useState(person.pm.isDefault ? '' : person.pm.band ?? '');
  const [pot, setPot] = useState(person.pot.isDefault ? '' : person.pot.band ?? '');
  const [remark, setRemark] = useState(person.pm.remark || person.pot.remark);
  const [busy, setBusy] = useState(false);
  const move = async (): Promise<void> => {
    const message = `${person.name}: ${talentCategory(perf, pot)} (performance ${labelOf('pm', perf)}, potential ${labelOf('pot', pot)}).`;
    if (!(await confirm({ title: `Move ${person.name}?`, message, ok: 'Move' }))) return;
    setBusy(true);
    say(await onMove(person.id, perf, pot, remark));
    setBusy(false);
  };
  return (
    <div className="mt-2 flex flex-col gap-2">
      {([['pm', 'Performance', perf, setPerf], ['pot', 'Potential', pot, setPot]] as const).map(([axis, label, value, set]) => (
        <label key={axis} className="flex items-center justify-between gap-2 text-sm">
          {label}
          <select value={value} disabled={locked || busy} onChange={(e) => set(e.target.value)}>
            <option value="">Choose</option>
            {TABLE_BANDS[axis].map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </label>
      ))}
      <textarea className="rounded border p-2 text-sm" aria-label={`Remark for ${person.name}`} placeholder={remarkOptional ? 'Remark (optional)' : 'Remark'} rows={2}
        value={remark} disabled={locked || busy} onChange={(e) => setRemark(e.target.value)} />
      <div className="flex justify-end">
        <button type="button" className="primary" disabled={locked || busy || !perf || !pot} onClick={() => void move()}>Move</button>
      </div>
    </div>
  );
}

export function YearendTalentBox({ unit, title = 'Talent Box Calibration', nav, box, confirm, onMove, remarkOptional = false, summary, actions, onLock }: TalentBoxProps) {
  const [locking, setLocking] = useState(false);
  const [cell, setCell] = useState<{ column: number; pot: string } | null>(null);
  const [movedOnly, setMovedOnly] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const lock = async () => {
    if (!onLock || !(await confirm?.({ title: 'Lock the Talent Box?', message: `${unit}: Performance and Potential lock together. You can't change them after.`, ok: 'Lock' }))) return;
    setLocking(true);
    setWords(await onLock());
    setLocking(false);
  };
  const placed = box.people.filter((p) => p.placed);
  const unplaced = box.people.filter((p) => !p.placed);
  const movedCount = box.people.filter(moved).length;
  const someOpen = box.people.some((p) => p.reason === null);
  const list = placed.filter((p) => (!movedOnly || moved(p))
    && (cell === null || inCell(p, COLUMNS[cell.column]!.bands, cell.pot)));
  const face = (p: BoxPerson) => (
    <>
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[0.6875rem]">{initials(p.name)}</span>
        <span>
          <span className="block text-sm">{p.name}</span>
          <span className="block text-xs text-muted-foreground">
            {[p.company, p.placed ? p.category ?? talentCategory(p.pm.band, p.pot.band) : 'Not placed yet', p.tag, moved(p) ? 'Moved' : null,
              p.pm.setByGroupPeople || p.pot.setByGroupPeople ? 'Group People set this band' : null,
              p.reason !== null && someOpen ? 'Closed' : null].filter(Boolean).join(' · ')}
          </span>
        </span>
    </>
  );
  const row = (p: BoxPerson) => (
    <li key={p.id} className="border-b py-2">
      {onMove || summary ? (
        <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={open === p.id}
          onClick={() => setOpen(open === p.id ? null : p.id)}>{face(p)}</button>
      ) : <div className="flex w-full items-center gap-2">{face(p)}</div>}
      {open === p.id && p.reason && p.reason !== box.closedReason ? <p role="status" className="mt-1 text-sm">{p.reason}</p> : null}
      {open === p.id && onMove && confirm ? (
        <Editor key={`${p.pm.band}-${p.pot.band}`} person={p} locked={p.reason !== null} remarkOptional={remarkOptional} confirm={confirm} onMove={onMove} say={setWords} />
      ) : null}
      {open === p.id && summary ? summary(p) : null}
    </li>
  );
  return (
    <section className="rounded-xl border p-4">
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-sm text-muted-foreground">
          {[unit, box.pat === null ? null : `PAT ${box.pat}%`, `${placed.length} placed`,
            unplaced.length ? `${unplaced.length} not placed yet` : null].filter(Boolean).join(' · ')}
        </span>
        {box.locked ? null : (
          <button type="button" className="ml-auto text-sm" aria-pressed={all} onClick={() => { setCell(null); setMovedOnly(false); setAll(!all); }}>
            View all
          </button>
        )}
      </header>
      {nav}
      {words ? <p role="status" className="my-2 text-sm">{words}</p> : null}
      {box.closedReason ? <p role="status" className="my-2 text-sm">{box.closedReason}</p> : null}
      <div className="mt-3 grid items-stretch gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] gap-2">
          {ROWS.map((pot) => {
            const n = placed.filter((p) => p.pot.band === pot).length;
            return [
              <div key={pot} className="self-center pr-2 text-xs"><b className="block">{pot}</b>{n} · {share(n, placed.length)}</div>,
              ...COLUMNS.map((c, column) => {
                const here = placed.filter((p) => inCell(p, c.bands, pot));
                const on = cell?.column === column && cell.pot === pot;
                return (
                  <button type="button" key={`${pot}-${c.label}`} aria-pressed={on} onClick={() => setCell(on ? null : { column, pot })}
                    className={`min-h-28 rounded-[10px] border px-2.5 py-[7px] text-left ${on ? 'border-primary bg-muted' : ''}`}>
                    <span className="flex justify-between gap-2 text-xs font-bold">
                      {talentCategory(c.bands[0], pot)}
                      {here.some(moved) ? <span className="font-normal">{here.filter(moved).length} moved</span> : null}
                    </span>
                    <span className="block"><b className="text-2xl">{here.length}</b> <span className="text-xs">{share(here.length, placed.length)}</span></span>
                    <span className="flex gap-1">
                      {here.slice(0, 4).map((p) => (
                        <span key={p.id} title={p.name} className="flex h-6 w-6 items-center justify-center rounded-full border text-[0.6875rem]">{initials(p.name)}</span>
                      ))}
                    </span>
                  </button>
                );
              }),
            ];
          })}
          <div className="text-xs text-muted-foreground">Potential &rarr;</div>
          {COLUMNS.map((c) => {
            const n = placed.filter((p) => (c.bands as readonly string[]).includes(p.pm.band ?? '')).length;
            return <div key={c.label} className="text-center text-xs"><b className="block">{c.label}</b>{n} · {share(n, placed.length)}</div>;
          })}
          <div />
          <div className="col-span-3 text-center text-xs text-muted-foreground">Performance &rarr;</div>
        </div>
        <div className="relative min-h-80">
          <div className={all ? '' : 'absolute inset-0 overflow-y-auto'}>
            <ul>{list.map(row)}</ul>
            {unplaced.length ? (
              <details>
                <summary className="py-2 text-sm">Not placed yet ({unplaced.length})</summary>
                <ul>{unplaced.map(row)}</ul>
              </details>
            ) : null}
          </div>
        </div>
      </div>
      {movedCount || movedOnly ? (
        <div className="mt-3 flex justify-end">
          <button type="button" aria-pressed={movedOnly} onClick={() => setMovedOnly(!movedOnly)}>Show moved {movedCount}</button>
        </div>
      ) : null}
      {actions ? <div className="mt-3 flex justify-end">{actions}</div> : null}
      {box.locked || !onLock ? null : (
        <div className="mt-3 flex justify-end">
          <button type="button" className="primary" disabled={locking || box.closedReason !== null} onClick={() => void lock()}>Lock</button>
        </div>
      )}
    </section>
  );
}
