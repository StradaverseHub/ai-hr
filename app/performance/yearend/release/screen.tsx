'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { ReleaseKind } from '@/packs/performance/onehr/yearend-release-host';
import { sendRelease, type ReleaseMessage } from './actions';

export type BoardCell = { text: string; title: string; stage: string; final: boolean; leadersAt: string | null; releasedAt: string | null };
export type BoardPerson = {
  id: number; name: string; meta: string; lm: string | null; hod: string | null; buceo: string | null;
  pm: BoardCell | null; pot: BoardCell | null; talent: BoardCell | null;
};
type Props = {
  periods: { id: number; name: string }[];
  period: { id: number; name: string } | null;
  hasCycle: boolean;
  people: BoardPerson[];
  counts: { all: number; ready: number; with_leaders: number; to_emp: number; notfinal: number };
  midYear: boolean;
  noPot: boolean;
  bgs: string[];
  bus: string[];
  filters: { bg: string; bu: string; dept: string; status: string };
};
type Press = 'leaders' | 'employees' | 'revoke-employees' | 'revoke-both';

const KIND_LABEL: Record<ReleaseKind, string> = { pm: 'Performance', pot: 'Potential', talent: 'Talent status' };
const many = (n: number): string => (n === 1 ? '1 person' : `${n} people`);
/** Stored times are UTC; shown as the day in Malaysia. */
const day = (utc: string): string => {
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(utc) ? utc : `${utc.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? utc : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' });
};

/** Whom each press would act on, for one kind. */
const eligible: Record<Press, (x: BoardCell) => boolean> = {
  leaders: (x) => !x.leadersAt,
  employees: (x) => !!x.leadersAt && !x.releasedAt,
  'revoke-employees': (x) => !!x.releasedAt,
  'revoke-both': (x) => !!x.leadersAt || !!x.releasedAt,
};

export function ReleaseBoard({ periods, period, hasCycle, people, counts, midYear, noPot, bgs, bus, filters }: Props) {
  const router = useRouter();
  const [chosen, setKind] = useState<ReleaseKind>('pm');
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [ask, setAsk] = useState<{ press: Press; kind: ReleaseKind } | null>(null);
  const [messages, setMessages] = useState<ReleaseMessage[]>([]);
  const [pending, start] = useTransition();
  const kinds: ReleaseKind[] = noPot ? ['pm'] : ['pm', 'pot', 'talent'];
  const kind = kinds.includes(chosen) ? chosen : 'pm';

  const href = (over: Partial<Record<'period' | 'bg' | 'bu' | 'dept' | 'status', string>>): string => {
    const q = new URLSearchParams();
    const next = { period: period ? String(period.id) : '', ...filters, ...over };
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    return `?${q.toString()}`;
  };
  const go = (over: Parameters<typeof href>[0]) => { setPicked(new Set()); setMessages([]); router.push(href(over)); };

  const chosenPeople = people.filter((p) => picked.has(p.id));
  const acting = (press: Press, k: ReleaseKind): BoardPerson[] => chosenPeople.filter((p) => { const x = p[k]; return !!x && eligible[press](x); });
  /** Picked for release 2 but not yet with their leaders: left out, and said so. */
  const heldBack = (k: ReleaseKind): BoardPerson[] => chosenPeople.filter((p) => { const x = p[k]; return !!x && !x.leadersAt && !x.releasedAt; });

  const press = (p: Press, k: ReleaseKind) => {
    const ids = acting(p, k).map((x) => x.id);
    setAsk(null);
    start(async () => {
      const out = await sendRelease({
        action: p.startsWith('revoke') ? 'revoke' : 'release',
        kind: k,
        to: p === 'leaders' ? 'leaders' : p === 'revoke-both' ? 'both' : 'employees',
        ids,
        filters: { ...filters, period: period ? String(period.id) : '' },
      });
      setMessages(out);
      setPicked(new Set());
      router.refresh();
    });
  };

  const cells = people.flatMap((p) => p[kind] ?? []);
  const notFinalWords = midYear ? "waiting on the HOD's review" : 'still in calibration';
  const tally = {
    leaders: cells.filter((x) => !!x.leadersAt).length,
    leadersReady: cells.filter((x) => x.final && !x.leadersAt).length,
    open: cells.filter((x) => !x.final).length,
    emp: cells.filter((x) => !!x.releasedAt).length,
    empReady: cells.filter((x) => eligible.employees(x)).length,
    empHeld: cells.filter((x) => !x.leadersAt && !x.releasedAt).length,
    none: people.length - cells.length,
  };
  const all = people.length > 0 && people.every((p) => picked.has(p.id));
  const show: [string, string, number][] = [['', 'All', counts.all], ['ready', 'Ready for leaders', counts.ready],
    ['with_leaders', 'With leaders', counts.with_leaders], ['to_emp', 'Released to employees', counts.to_emp], ['notfinal', 'Not final yet', counts.notfinal]];
  const button = (p: Press, label: string, variant: 'default' | 'destructive') => {
    const n = acting(p, kind).length;
    const anything = n || (p === 'employees' && heldBack(kind).length);
    return (
      <Button type="button" size="sm" variant={variant} disabled={pending || !anything} onClick={() => setAsk({ press: p, kind })}>
        {n ? `${label} (${n})` : label}
      </Button>
    );
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Release results</h1>
        <p className="text-sm text-muted-foreground">Each result goes to the person&apos;s leaders first, so they can talk it through, then to the person.</p>
      </header>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select aria-label="Review period" className={inputCls} value={period?.id ?? ''} onChange={(e) => go({ period: e.target.value })}>
          {periods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="Business group" className={inputCls} value={filters.bg} onChange={(e) => go({ bg: e.target.value, bu: '' })}>
          <option value="">All business groups</option>
          {bgs.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <select aria-label="Business unit" className={inputCls} value={filters.bu} onChange={(e) => go({ bu: e.target.value })}>
          <option value="">All business units</option>
          {bus.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <nav aria-label="Show" className="flex flex-wrap gap-2">
          {show.map(([v, label, n]) => (
            <Link key={v} href={href({ status: v })} onClick={() => setPicked(new Set())} aria-current={filters.status === v ? 'true' : undefined}
              className={`rounded-full border border-border px-3 py-1 ${filters.status === v ? 'bg-primary text-primary-foreground' : ''}`}>
              {label} <b>{n}</b>
            </Link>
          ))}
        </nav>
      </div>

      {messages.map((m, i) => (
        <p key={i} role="status" className={`rounded-lg border border-border px-3 py-2 text-sm ${m.category === 'error' ? 'text-destructive' : ''}`}>{m.message}</p>
      ))}

      {!period || !hasCycle ? (
        <p className="text-sm text-muted-foreground">
          {!period ? 'No review period exists yet.' : `${period.name} has no 360 cycle of the same name, so there is nothing to release for it.`}
        </p>
      ) : people.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nobody {filters.bg || filters.bu || filters.dept ? 'in this selection ' : ''}has a result for {period.name} yet
          {filters.status ? ' that matches this filter' : ''}.
        </p>
      ) : (
        <>
          <div className="flex gap-2" role="group" aria-label="Results">
            {kinds.map((k) => (
              <Button key={k} type="button" size="sm" variant={k === kind ? 'default' : 'outline'} aria-pressed={k === kind} onClick={() => setKind(k)}>
                {KIND_LABEL[k]}
              </Button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <section className="rounded-lg border border-border p-3 text-sm">
              <h2 className="font-semibold">1. To leaders</h2>
              <p><b>{tally.leaders}</b> released · <b>{tally.leadersReady}</b> ready</p>
              <p className="text-muted-foreground">
                On hold: <b>{tally.open}</b> not final, {notFinalWords}; <b>{tally.none}</b> with no result yet.
              </p>
              <p className="text-muted-foreground">
                Their line manager, HOD and BU CEO see the final bands with every step&apos;s move and reason. The person sees nothing yet.
              </p>
            </section>
            <section className="rounded-lg border border-border p-3 text-sm">
              <h2 className="font-semibold">2. To employees</h2>
              <p><b>{tally.emp}</b> released · <b>{tally.empReady}</b> ready</p>
              <p className="text-muted-foreground">
                On hold: <b>{tally.empHeld}</b> not released to their leaders yet; <b>{tally.none}</b> with no result yet.
              </p>
              <p className="text-muted-foreground">
                The person sees their final {noPot ? 'performance band' : 'bands and talent status'}, never the movement. Only after step 1.
              </p>
            </section>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{picked.size ? `${picked.size} selected` : 'None selected'} · {many(people.length)} shown</span>
            <span className="ml-auto flex flex-wrap gap-2">
              {button('revoke-employees', 'Revoke from employees', 'destructive')}
              {button('revoke-both', 'Revoke from both', 'destructive')}
              {button('employees', 'Release employees', 'default')}
              {button('leaders', 'Release leaders', 'default')}
            </span>
          </div>

          <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background text-left">
                <tr>
                  <th className="p-2">
                    <input type="checkbox" aria-label="Select everyone shown" checked={all}
                      onChange={() => setPicked(all ? new Set() : new Set(people.map((p) => p.id)))} />
                  </th>
                  <th className="p-2">Person</th>
                  {kinds.map((k) => <th key={k} className="p-2 whitespace-nowrap">{KIND_LABEL[k]}</th>)}
                  <th className="p-2 whitespace-nowrap">1 · Leaders</th>
                  <th className="p-2 whitespace-nowrap">2 · Employee</th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => {
                  const x = p[kind];
                  return (
                    <tr key={p.id} className="border-t border-border">
                      <td className="p-2">
                        <input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.has(p.id)}
                          onChange={(e) => setPicked((old) => { const next = new Set(old); if (e.target.checked) next.add(p.id); else next.delete(p.id); return next; })} />
                      </td>
                      <td className="p-2">{p.name}<span className="block text-muted-foreground">{p.meta}</span></td>
                      {kinds.map((k) => {
                        const c = p[k];
                        return (
                          <td key={k} className="p-2" title={c?.title}>
                            {c ? <>{c.text}<span className="block text-muted-foreground">{c.stage}</span></> : <span className="text-muted-foreground">—</span>}
                          </td>
                        );
                      })}
                      <td className="p-2 whitespace-nowrap">
                        {!x ? '—' : x.leadersAt ? `Released ${day(x.leadersAt)}` : x.final ? 'Not released' : 'Not final yet'}
                      </td>
                      <td className="p-2 whitespace-nowrap">{!x ? '—' : x.releasedAt ? `Released ${day(x.releasedAt)}` : 'Not released'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {ask && (
        <Confirm press={ask.press} kind={ask.kind} going={acting(ask.press, ask.kind)} held={ask.press === 'employees' ? heldBack(ask.kind) : []}
          cycle={period?.name ?? ''} noPot={noPot} notFinalWords={notFinalWords}
          onCancel={() => setAsk(null)} onConfirm={() => press(ask.press, ask.kind)} />
      )}
    </div>
  );
}

function Names({ title, people, line }: { title: string; people: BoardPerson[]; line?: (p: BoardPerson) => string }) {
  if (!people.length) return null;
  return (
    <div className="mt-3 text-sm">
      <b>{title}: {people.length}</b>
      <ul className="max-h-32 overflow-auto">
        {people.map((p) => <li key={p.id}>{p.name}{line?.(p) ? <span className="text-muted-foreground"> · {line(p)}</span> : null}</li>)}
      </ul>
    </div>
  );
}

function Confirm({ press, kind, going, held, cycle, noPot, notFinalWords, onConfirm, onCancel }: {
  press: Press; kind: ReleaseKind; going: BoardPerson[]; held: BoardPerson[]; cycle: string; noPot: boolean; notFinalWords: string;
  onConfirm: () => void; onCancel: () => void;
}) {
  const n = going.length;
  const what = KIND_LABEL[kind];
  const revoke = press.startsWith('revoke');
  const sees = kind === 'talent' ? 'talent status' : `${what.toLowerCase()} band`;
  const title = !n ? 'Nobody picked can be released yet' : revoke
    ? `Revoke ${what} for ${many(n)}?`
    : press === 'leaders' ? `Release ${what} for ${many(n)} to their leaders?` : `Release ${what} to ${many(n)}?`;
  const body = press === 'leaders'
    ? `Their line manager, HOD and BU CEO will see the final ${sees} and every step's move and reason, so they can talk it through first. The person sees nothing yet.`
    : press === 'employees'
      ? `They'll see their final ${sees} for ${cycle} on their dashboard. They never see how ${noPot || kind !== 'talent' ? 'the band' : 'the bands'} moved.`
      : press === 'revoke-employees'
        ? 'It stops showing on their dashboard straight away. Their leaders keep their view.'
        : 'It stops showing to them and to their line manager, HOD and BU CEO straight away. The BG CEO still sees it.';
  const open = revoke ? [] : going.filter((p) => !p[kind]?.final);
  const single = press === 'leaders' && n === 1 ? going[0] : undefined;
  return (
    <ConfirmDialog
      title={title}
      description={n ? body : undefined}
      confirmLabel={!n ? 'Close' : revoke ? 'Revoke' : 'Release'}
      variant={revoke ? 'destructive' : 'default'}
      // with nobody to act on (release 2 where all are held) the box only explains, and closes
      onConfirm={n ? onConfirm : onCancel}
      onCancel={onCancel}
    >
      {single ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 text-sm">
          <dt className="col-span-2 font-semibold">{single.name}</dt>
          <dt>Line manager</dt><dd>{single.lm || 'Nobody in this seat'}</dd>
          <dt>HOD</dt><dd>{single.hod || 'Nobody in this seat'}</dd>
          <dt>BU CEO</dt><dd>{single.buceo || 'Nobody in this seat'}</dd>
        </dl>
      ) : (
        <Names title={revoke ? 'Revoking for' : press === 'leaders' ? 'Going to the leaders of' : 'Going to'} people={going} />
      )}
      <Names title={`Not final yet: ${notFinalWords}, so a band can change after this`} people={open} />
      <Names title="Not included, not released to their leaders yet" people={held} />
      {held.length > 0 && <p className="text-sm">Release to their leaders first, so they can talk it through.</p>}
      {!revoke && n > 0 && <p className="mt-3 text-sm text-muted-foreground">No email goes: this server sends none.</p>}
      {press === 'employees' && n > 0 && <p className="text-sm text-muted-foreground">You can revoke it later; their leaders keep their view.</p>}
    </ConfirmDialog>
  );
}
