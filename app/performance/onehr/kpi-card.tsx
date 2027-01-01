'use client';
import { evidenceFileExtensions } from '@/packs/performance/onehr/evidence-file-model';
import type { KpiCardLine } from '@/packs/performance/onehr/kpi-card-model';
import { sourceFigure } from '@/packs/performance/onehr/source-numeric';
import type { KpiDraft } from './kpi-draft';

const BANDS = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
export const BAND_NAMES = { UA: 'Unacceptable', BE: 'Below Expectation', ME: 'Meet Expectation', AE: 'Above Expectation', OU: 'Outstanding' } as const;
const ALSO = 'Also highlight your key projects, important initiatives or greatest achievement (about 50–100 words)';
export const REMARK_HINT = {
  strong: `What went right — what you did that drove your results. ${ALSO}`,
  meets: `What went right, and any challenges you faced. ${ALSO}`,
  below: `The challenges behind your results — what made it hard, what you did about it, and what's next. ${ALSO}`,
};
const MAX_FILES = 4;
const cell = 'border-t border-border px-2 py-2 align-top';

function Scale({ line }: { line: KpiCardLine }) {
  const s = line.scoring;
  const rungs: [string, number | null | undefined][] = s.mechanism === 'A'
    ? s.rates.map((n, i) => [BAND_NAMES[BANDS[i]], n])
    : [['Threshold', s.threshold], ['Target', s.target], s.variant === 'excellence' ? ['Excellence', s.excellence] : ['Multiple', s.multiple]];
  const lit = s.mechanism === 'A' && line.band ? BAND_NAMES[line.band] : null;
  return <ul className="mt-1 flex flex-wrap gap-1 text-[0.78rem] tabular-nums">
    {rungs.map(([name, n]) => <li key={name} aria-current={name === lit || undefined} title={name}
      className={`rounded border px-1.5 ${name === lit ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground'}`}>
      <span className="sr-only">{name} </span>{n ?? '—'}</li>)}
  </ul>;
}

export function KpiCardTable({ draft }: { draft: KpiDraft }) {
  const { data: { card, files }, typed, busy, dirty, error } = draft;
  const locked = !card.editable;
  const band = card.overall.band;
  const hint = REMARK_HINT[band === 'AE' || band === 'OU' ? 'strong' : band === 'UA' || band === 'BE' ? 'below' : 'meets'];
  return <section aria-label="Your KPI results" className="rounded-xl border border-border bg-card p-3 text-[0.9rem]">
    <div className="overflow-x-auto"><table className="w-full border-collapse">
      <thead><tr className="text-left text-muted-foreground">
        {['KPI', 'Weight', 'Result', 'Rating', 'Files'].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-2 pb-1 font-medium">{h}</th>)}
      </tr></thead>
      <tbody>{card.lines.map((l) => {
        const own = files.filter((f) => f.kpiId === l.id);
        return <tr key={l.id} data-line={l.id}>
          <th scope="row" aria-label={l.title} className={`${cell} text-left font-normal`}>
            <div className="font-semibold">{l.title}</div>
            {l.category && <div className="text-[0.78rem] text-muted-foreground">Focus: {l.category}</div>}
            {l.description && <div className="text-muted-foreground">{l.description}</div>}
            <Scale line={l} />
          </th>
          <td className={`${cell} tabular-nums`}>{l.weightBp / 100}%</td>
          <td className={cell}>{l.byPeople
            ? <><div className="tabular-nums">{l.actual ?? '—'} {l.unit}</div><div className="text-[0.78rem] text-muted-foreground">Group People fills this in</div></>
            : <span className="flex items-center gap-1">
              <input aria-label={`Result for ${l.title}`} placeholder="Result" inputMode="decimal" readOnly={locked || l.locked}
                value={typed.values[l.id] ?? ''} onChange={(e) => draft.setValue(l.id, e.target.value)} onBlur={() => void draft.save()}
                onKeyDown={(e) => { if (e.key === 'Enter') void draft.save(); }}
                className="min-h-9 w-24 rounded-md border border-input bg-background px-2 tabular-nums" />
              <span>{l.unit}</span></span>}</td>
          <td className={cell}>{l.score === null ? '—' : <><span className="tabular-nums">{sourceFigure(l.score, 2)?.toFixed(2)}</span>
            {l.band && <div className="text-[0.78rem] text-muted-foreground">{BAND_NAMES[l.band]}</div>}</>}</td>
          <td className={cell}>{l.byPeople && !own.length ? '—' : <>
            {own.map((f) => <div key={f.id} className="flex items-center gap-1">
              <a href={`/performance/attachment/${f.id}?inline=1`} target="_blank" rel="noreferrer" title={f.fileName} className="max-w-32 truncate">{f.fileName}</a>
              {!locked && !l.locked && f.canRemove && <button type="button" disabled={busy} aria-label={`Remove ${f.fileName}`} onClick={() => void draft.removeFile(f.id)}>×</button>}
            </div>)}
            {!locked && !l.locked && own.length < MAX_FILES && <label className="cursor-pointer underline-offset-2 focus-within:outline">
              Add file<input type="file" aria-label={`Add file for ${l.title}`} disabled={busy} className="sr-only"
                accept={evidenceFileExtensions.map((e) => `.${e}`).join(',')}
                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void draft.addFile(l.id, file); }} />
            </label>}
            {!own.length && (l.needsFile ? <div className="text-destructive">Evidence required</div> : (locked || l.locked) && '—')}
          </>}</td>
        </tr>;
      })}</tbody>
      <tfoot><tr className="font-semibold">
        <th scope="row" colSpan={3} className={`${cell} text-left`}>Total KPI score</th>
        <td colSpan={2} className={cell} aria-live="polite">{card.overall.score === null ? card.blocked ?? '—'
          : `${sourceFigure(card.overall.score, 2)?.toFixed(2)}${band ? ` · ${BAND_NAMES[band]}` : ''}`}</td>
      </tr></tfoot>
    </table></div>
    <h3 className="mt-3 font-semibold">Remarks</h3>
    {(locked || card.added) && !card.remark ? <p className="text-muted-foreground">No remark written.</p>
      : <label className="block">Your overall remark
        <textarea id="kpi-remark" aria-label="Your overall remark" rows={4} readOnly={locked || card.added} placeholder={hint}
          value={typed.remark} onChange={(e) => draft.setRemark(e.target.value)} onBlur={() => void draft.save()}
          className="mt-1 w-full rounded-md border border-input bg-background p-2" />
      </label>}
    {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    {!locked && <div className="mt-2 flex items-center justify-end gap-3">
      <span role="status" className="text-muted-foreground">{dirty ? 'Not saved yet' : card.added || typed.remark.trim() ? 'Saved' : 'Required before you submit'}</span>
      <button type="button" disabled={busy || !dirty} onClick={() => void draft.save()}
        className="min-h-9 rounded-md bg-primary px-4 text-primary-foreground disabled:opacity-50">Save</button>
    </div>}
  </section>;
}
