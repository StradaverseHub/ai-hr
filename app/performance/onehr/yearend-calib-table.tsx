'use client';
// The BU CEO's, calibrator's and BG CEO's calibration table: the PAT chip, the curve, the roster, Reset all and Lock. Data,
// actions and the app's confirm box come in as props.
import { useState } from 'react';
import type { Band } from '../../../packs/performance/onehr/core-bands';
import { patChip, SET_BY_GROUP_PEOPLE, TABLE_BANDS, type TableRow } from '../../../packs/performance/onehr/yearend-calib-table-model';
import type { CalibTable } from '../../../packs/performance/onehr/yearend-calib-table-service';
import type { CalibAxis } from '../../../packs/performance/onehr/yearend-released-band';

export interface CalibConfirm { title: string; message: string; ok: string; danger: boolean }
export interface CalibTableProps {
  axis: CalibAxis;
  seat: 'bu' | 'cg' | 'bg';
  table: CalibTable;
  /** The names of those below still awaited. */
  waiting: readonly string[];
  /** This seat locks on the Talent Box: the button saves the table and goes on. */
  lockedOnTalentBox: boolean;
  confirm: (box: CalibConfirm) => Promise<boolean>;
  /** Each resolves to the words to show; the host passes the new `table` back. */
  onMove: (subjectId: number, band: Band, remark: string) => Promise<string>;
  onReset: () => Promise<string>;
  onLock: () => Promise<string>;
  onNext: () => void;
}

const labelOf = (axis: CalibAxis, band: Band | null): string => TABLE_BANDS[axis].find(([b]) => b === band)?.[1] ?? '';
const movedRow = (r: TableRow): boolean => r.cameIn !== null && r.shown !== null && r.cameIn !== r.shown;

function Row({ axis, row, onMove, say }: { axis: CalibAxis; row: TableRow; onMove: CalibTableProps['onMove']; say: (w: string) => void }) {
  const [band, setBand] = useState<Band | ''>(row.shown ?? '');
  const [remark, setRemark] = useState(row.remark);
  const [busy, setBusy] = useState(false);
  const save = async (): Promise<void> => {
    if (!band) return;
    setBusy(true);
    say(await onMove(row.subjectId, band, remark));
    setBusy(false);
  };
  return (
    <tr>
      <td>
        <div>{row.name}</div>
        <div className="muted">
          {[row.company, row.newlyConfirmed ? 'Newly confirmed' : null, row.setByGroupPeople ? SET_BY_GROUP_PEOPLE : null].filter(Boolean).join(' · ')}
        </div>
      </td>
      <td>
        {labelOf(axis, row.cameIn)}
        {row.cameInNote ? <div className="muted">{row.cameInNote}</div> : null}
        {row.hodNote ? <div className="muted">HOD note: {row.hodNote}</div> : null}
      </td>
      <td>
        <select aria-label={`Band for ${row.name}`} value={band} disabled={!row.canMove || busy} onChange={(e) => setBand(e.target.value as Band | '')}>
          {row.shown === null ? <option value="">{axis === 'pm' ? 'Choose a performance band.' : 'Choose Low, Mid, or High.'}</option> : null}
          {TABLE_BANDS[axis].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <textarea aria-label={`Business unit note for ${row.name}`} placeholder="Business unit note:" rows={2} value={remark}
          disabled={!row.canMove || busy} onChange={(e) => setRemark(e.target.value)} />
        {row.reason ? <div className="muted">{row.reason}</div> : null}
      </td>
      <td>{row.canMove ? <button type="button" disabled={busy || !band} onClick={() => void save()}>Save</button> : null}</td>
    </tr>
  );
}

export function YearendCalibTable(props: CalibTableProps) {
  const { axis, seat, table, waiting, lockedOnTalentBox, confirm } = props;
  const [filter, setFilter] = useState<string | null>(null);
  const [movedOnly, setMovedOnly] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = axis === 'pm' ? 'performance' : 'potential';
  const moved = table.rows.filter(movedRow).length;
  const rows = table.rows.filter((r) => (!movedOnly || movedRow(r)) && (filter === null || (!r.isDefault && r.shown === filter)));
  const act = async (box: CalibConfirm, run: () => Promise<string>): Promise<void> => {
    if (!(await confirm(box))) return;
    setBusy(true);
    setWords(await run());
    setBusy(false);
  };
  const lock = async (): Promise<void> => {
    const box = lockedOnTalentBox
      ? { title: 'Save this table?', message: 'Save this table, then go on to the Talent Box.', ok: 'Save', danger: false }
      : { title: 'Lock this calibration?', message: `Lock this ${seat === 'bg' ? 'business group' : "business unit"}'s ${name} calibration?`, ok: 'Lock', danger: true };
    if (lockedOnTalentBox) { if (await confirm(box)) props.onNext(); return; }
    await act(box, props.onLock);
  };
  return (
    <section>
      <h2>{seat === 'cg' ? 'CG' : seat === 'bg' ? 'BG' : 'BU'}</h2>
      <p>{table.heading ?? patChip(table.pat)}</p>
      {words ? <p role="status">{words}</p> : null}
      {table.closedReason ? <p role="status">{table.closedReason}</p> : null}
      <h3>Calibration curve: your team vs the expected spread</h3>
      <div className="rv-dr-tally">
        {table.curve.map((c) => (
          <button type="button" key={c.band} className="rv-dr-tbox" aria-pressed={filter === c.band}
            onClick={() => setFilter(filter === c.band ? null : c.band)}>
            <span>{c.label}</span>
            <meter min={0} max={100} value={c.percent} title={`expected ${c.expected}%`} />
            <b>{c.count} · {c.percent}% (expected {c.expected}%)</b>
            <span>{c.words}</span>
          </button>
        ))}
      </div>
      <table>
        <tbody>
          {rows.map((row) => <Row key={`${axis}-${row.subjectId}-${row.shown}-${row.remark}`} axis={axis} row={row} onMove={props.onMove} say={setWords} />)}
        </tbody>
      </table>
      {moved || movedOnly ? <button type="button" aria-pressed={movedOnly} onClick={() => setMovedOnly(!movedOnly)}>Show moved {moved}</button> : null}
      {table.locked ? <p><strong>Locked</strong></p> : (
        <div>
          {waiting.length ? <p><strong>Waiting on the tier below to lock first:</strong> {waiting.join(', ')}.</p> : null}
          <button type="button" className="danger" disabled={busy || Boolean(table.closedReason)}
            onClick={() => void act({ title: 'Reset all', ok: 'Reset all', danger: true,
              message: seat === 'bg'
                ? "Reset every adjustment across the whole business group, including units not shown here? This can't be undone."
                : "Reset every adjustment in this scope back to the manager-approved ratings? This can't be undone." }, props.onReset)}>
            Reset all
          </button>
          <button type="button" className="primary" disabled={busy || Boolean(table.closedReason)} onClick={() => void lock()}>
            {lockedOnTalentBox ? 'Save' : 'Lock'}
          </button>
        </div>
      )}
    </section>
  );
}
