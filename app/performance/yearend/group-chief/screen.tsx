'use client';
// The Group Chief's table: the curve, their people, the move, Reset all, and the lock of the people ticked.
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { Band } from '@/packs/performance/onehr/core-bands';
import type { GroupChiefRow, GroupChiefTable } from '@/packs/performance/onehr/yearend-calib-group-chief';
import { SET_BY_GROUP_PEOPLE, TABLE_BANDS } from '@/packs/performance/onehr/yearend-calib-table-model';
import type { CalibAxis } from '@/packs/performance/onehr/yearend-released-band';
import { lockPeople, moveBand, resetTable } from './actions';

interface Box { title: string; message: string; ok: string; run: () => Promise<string> }

const labelOf = (axis: CalibAxis, band: Band | null): string => TABLE_BANDS[axis].find(([b]) => b === band)?.[1] ?? '';

function Row({ groupId, axis, row, ticked, onTick, say }: {
  groupId: number; axis: CalibAxis; row: GroupChiefRow; ticked: boolean; onTick: () => void; say: (w: string) => void;
}) {
  const [band, setBand] = useState<Band | ''>(row.shown ?? '');
  const [remark, setRemark] = useState(row.remark);
  const [busy, setBusy] = useState(false);
  const save = async (): Promise<void> => {
    if (!band) return;
    setBusy(true);
    say(await moveBand(groupId, axis, row.subjectId, band, remark));
    setBusy(false);
  };
  return (
    <tr>
      <td>
        {row.lockable ? <input type="checkbox" aria-label={`Lock ${row.name}`} checked={ticked} onChange={onTick} /> : null}
      </td>
      <td>
        <div>{row.name}</div>
        <div className="muted">
          {[row.company, row.newlyConfirmed ? 'Newly confirmed' : null, row.setByGroupPeople ? SET_BY_GROUP_PEOPLE : null].filter(Boolean).join(' · ')}
        </div>
      </td>
      <td>
        {labelOf(axis, row.cameIn)}
        {row.cameInNote ? <div className="muted">{row.cameInNote}</div> : null}
        <div className="muted">BG CEO&apos;s call: {row.bgCall ? labelOf(axis, row.bgCall) : 'none yet'}</div>
      </td>
      <td>
        <select aria-label={`Band for ${row.name}`} value={band} disabled={!row.canMove || busy} onChange={(e) => setBand(e.target.value as Band | '')}>
          {row.shown === null ? <option value="">{axis === 'pm' ? 'Choose a performance band.' : 'Choose Low, Mid, or High.'}</option> : null}
          {TABLE_BANDS[axis].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <textarea aria-label={`Remark for ${row.name}`} placeholder="Remark" rows={2} value={remark}
          disabled={!row.canMove || busy} onChange={(e) => setRemark(e.target.value)} />
        {row.reason ? <div className="muted">{row.reason}</div> : null}
        {row.lockedOn ? <div className="muted">Locked {row.lockedOn}</div> : null}
      </td>
      <td>{row.canMove ? <button type="button" disabled={busy || !band} onClick={() => void save()}>Save</button> : null}</td>
    </tr>
  );
}

export function GroupChiefScreen({ groupId, axis, table }: { groupId: number; axis: CalibAxis; table: GroupChiefTable }) {
  const [ticked, setTicked] = useState<number[]>([]);
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const name = axis === 'pm' ? 'performance' : 'potential';
  const chosen = table.rows.filter((r) => r.lockable && ticked.includes(r.subjectId));
  const act = async (run: () => Promise<string>): Promise<void> => {
    setBox(null);
    setBusy(true);
    setWords(await run());
    setTicked([]);
    setBusy(false);
  };
  return (
    <section>
      <h2>Group Chief</h2>
      {words ? <p role="status">{words}</p> : null}
      {table.closedReason ? <p role="status">{table.closedReason}</p> : null}
      <p>{table.lockedCount} locked · {table.open} open</p>
      <h3>Distribution vs. reference curve</h3>
      <div className="rv-dr-tally">
        {table.curve.map((c) => (
          <div key={c.band} className="rv-dr-tbox">
            <span>{c.label}</span>
            <meter min={0} max={100} value={c.percent} title={`expected ${c.expected}%`} />
            <b>{c.count} · {c.percent}% (expected {c.expected}%)</b>
            <span>{c.words}</span>
          </div>
        ))}
      </div>
      <table>
        <tbody>
          {table.rows.map((row) => (
            <Row key={`${axis}-${row.subjectId}-${row.shown}-${row.remark}`} groupId={groupId} axis={axis} row={row}
              ticked={ticked.includes(row.subjectId)} say={setWords}
              onTick={() => setTicked((now) => (now.includes(row.subjectId) ? now.filter((id) => id !== row.subjectId) : [...now, row.subjectId]))} />
          ))}
        </tbody>
      </table>
      {table.locked ? <p><strong>Locked</strong></p> : null}
      <div>
        <button type="button" className="danger" disabled={busy || Boolean(table.closedReason)}
          onClick={() => setBox({ title: 'Reset all', ok: 'Reset all',
            message: "Reset every adjustment in this scope back to the manager-approved ratings? This can't be undone.",
            run: () => resetTable(groupId, axis) })}>
          Reset all
        </button>
        {table.canLock ? (
          <button type="button" className="primary" disabled={busy || Boolean(table.closedReason) || chosen.length === 0}
            onClick={() => setBox({ title: 'Lock these people?', ok: 'Lock',
              message: `Lock the ${name} call of ${chosen.map((r) => r.name).join(', ')}? This can't be undone.`,
              run: () => lockPeople(groupId, axis, chosen.map((r) => r.subjectId)) })}>
            Lock {chosen.length || ''}
          </button>
        ) : null}
      </div>
      {box ? (
        <ConfirmDialog title={box.title} description={box.message} confirmLabel={box.ok} variant="destructive"
          onConfirm={() => void act(box.run)} onCancel={() => setBox(null)} />
      ) : null}
    </section>
  );
}
