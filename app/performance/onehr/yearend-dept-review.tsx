'use client';
// Department Review by the HOD: the tally, one row a person, Save. Data and saving come in as props.
import { useState } from 'react';
import type { Band } from '../../../packs/performance/onehr/core-bands';
import { DEPT_BANDS, DEPT_STAGE, GP_SET, type DeptRow } from '../../../packs/performance/onehr/yearend-dept-review-model';
import type { DeptReview } from '../../../packs/performance/onehr/yearend-dept-review-service';
import type { CalibAxis } from '../../../packs/performance/onehr/yearend-released-band';

export interface DeptReviewProps {
  axis: CalibAxis;
  review: DeptReview;
  due: string | null;
  /** Resolves to the refusal to show, or null once saved (the host passes the new `review` back). */
  onSave: (subjectId: number, band: Band, remark: string) => Promise<string | null>;
}

const labelOf = (axis: CalibAxis, band: Band | null): string => DEPT_BANDS[axis].find(([b]) => b === band)?.[1] ?? '';

function Row({ axis, row, onSave }: { axis: CalibAxis; row: DeptRow; onSave: DeptReviewProps['onSave'] }) {
  // A potential default is never picked for the HOD on a newly confirmed person.
  const blank = axis === 'pot' && row.isDefault && row.newlyConfirmed;
  const [band, setBand] = useState<Band | ''>(blank ? '' : row.shown);
  const [remark, setRemark] = useState(row.remark);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (): Promise<void> => {
    if (!band) return;
    setBusy(true);
    setError(await onSave(row.subjectId, band, remark));
    setBusy(false);
  };
  return (
    <tr>
      <td>
        <div>{row.name}</div>
        <div className="muted">
          {[row.newlyConfirmed ? 'Newly confirmed' : null, row.setByGroupPeople ? GP_SET : null].filter(Boolean).join(' · ')}
        </div>
      </td>
      <td>
        {row.cameIn ? labelOf(axis, row.cameIn) : row.isDefault ? (axis === 'pot' && row.newlyConfirmed ? 'Not finalised · Mid by default' : 'Not final') : ''}
        {row.cameInNote ? <div className="muted">{row.cameInNote}</div> : null}
      </td>
      <td>
        <select aria-label={`${DEPT_STAGE[axis]} band for ${row.name}`} value={band} disabled={!row.canMove || busy}
          onChange={(e) => setBand(e.target.value as Band | '')}>
          {blank ? <option value="">Mid by default · choose</option> : null}
          {DEPT_BANDS[axis].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <textarea aria-label={`Remark for ${row.name}`} rows={2} value={remark} disabled={!row.canMove || busy}
          onChange={(e) => setRemark(e.target.value)} />
        {error ?? (row.canMove ? null : row.reason) ? <div className="muted" role="status">{error ?? row.reason}</div> : null}
      </td>
      <td>{row.saved ? '✓' : null}</td>
      <td>{row.canMove ? <button type="button" disabled={busy || !band} onClick={() => void save()}>Save</button> : null}</td>
    </tr>
  );
}

export function YearendDeptReview({ axis, review, due, onSave }: DeptReviewProps) {
  const [filter, setFilter] = useState<Band | 'none' | null>(null);
  const { rows } = review;
  const changed = rows.filter((r) => r.saved && r.cameIn !== null && r.cameIn !== r.shown).length;
  const shown = rows.filter((r) => filter === null || (filter === 'none' ? r.isDefault : !r.isDefault && r.shown === filter));
  return (
    <section>
      <h2>Department Review · {axis === 'pm' ? 'Performance' : 'Potential'}</h2>
      <p>{rows.length} people · {changed} changed{due ? ` · due ${due}` : ''}</p>
      {review.closedReason ? <p role="status">{review.closedReason}</p> : null}
      <div className="rv-dr-tally">
        {review.bandCounts.map((c) => (
          <button type="button" key={c.key} className="rv-dr-tbox" aria-pressed={filter === c.key}
            onClick={() => setFilter(filter === c.key ? null : c.key)}>
            <span>{c.label}</span>
            <b>{c.count} · {rows.length ? Math.round((100 * c.count) / rows.length) : 0}%</b>
          </button>
        ))}
      </div>
      {review.unassigned ? <p role="status">{review.unassigned}</p> : null}
      <table>
        <tbody>
          {shown.map((row) => <Row key={`${axis}-${row.subjectId}-${row.saved}`} axis={axis} row={row} onSave={onSave} />)}
        </tbody>
      </table>
    </section>
  );
}
