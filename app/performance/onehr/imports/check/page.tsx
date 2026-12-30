import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { getSession } from '@/lib/session';
import { Card, ErrorBanner, PageHeader } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { AdminList } from '@/packs/performance/onehr/admin-lists';
import { HELD_KINDS, WAITS_FOR } from '@/packs/performance/onehr/held-lines-model';
import { heldCheck, type HeldCheck, type HeldLine, type NotSetUp } from '@/packs/performance/onehr/held-lines-service';
import { ImportRefusal } from '@/packs/performance/onehr/imports-model';
import { rosterCheck, type LeaverSeat, type RosterCheck } from '@/packs/performance/onehr/roster-check-service';
import { settleHeldLineAction } from './actions';
import { HoldForm } from './hold-form';

const SEAT: Record<LeaverSeat['seat'], string> = {
  bu_ceo: 'BU CEO', bg_ceo: 'BG CEO', group_chief: 'Group Chief', hod: 'Head of department',
};
const person = (id: string) => `/performance/people/${id}`;

function Section({ title, count, action, children }: { title: string; count: number | null; action?: { href: string; label: string }; children?: ReactNode }) {
  return (
    <Card>
      <h2 className="font-semibold">{title}{count === null ? '' : ` (${count})`}</h2>
      {count === null && <p className="text-sm text-muted-foreground">Not checked: no cycle is active.</p>}
      {count === 0 && <p className="text-sm text-muted-foreground">Nothing to do.</p>}
      {!!count && <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto text-sm">{children}</ul>}
      {action && !!count && (
        <div className="mt-3 flex justify-end text-sm">
          <Link className="rounded-md border border-border px-3 py-1.5" href={action.href}>{action.label}</Link>
        </div>
      )}
    </Card>
  );
}

function People({ title, list, note }: { title: string; list: AdminList; note?: boolean }) {
  if (list.status !== 'ok') return <Section title={title} count={null} />;
  return (
    <Section title={title} count={list.total}>
      {list.rows.map((r) => (
        <li key={r.id}>
          <Link className="underline" href={person(r.id)}>{r.name}</Link>
          {[r.code, r.unit, note && r.note?.kind === 'words' ? r.note.text : null].filter(Boolean).map((x) => ` · ${x}`).join('')}
        </li>
      ))}
      {list.total > list.rows.length && <li className="text-muted-foreground">{list.total - list.rows.length} more not shown</li>}
    </Section>
  );
}

const dots = (parts: (string | null | false | undefined)[]) => parts.filter(Boolean).map((x) => ` · ${x}`).join('');

function Settle({ line, to }: { line: HeldLine; to: 'loaded' | 'dropped' }) {
  const what = `${HELD_KINDS[line.kind]} for ${line.name}`, load = to === 'loaded';
  return (
    <form action={settleHeldLineAction}>
      <input type="hidden" name="id" value={line.id} />
      <input type="hidden" name="to" value={to} />
      <ConfirmSubmit size="sm" variant={load ? 'default' : 'outline'} confirmVariant={load ? 'default' : 'destructive'}
        title={load ? `Mark ${what} as loaded?` : `Drop ${what}?`}
        description={load
          ? `This only records it. Load the lines through their import first: OneHR has ${line.now} of ${line.lines} now.`
          : `The ${line.lines === 1 ? 'line' : `${line.lines} lines`} from ${line.sourceFile} will not be loaded. This cannot be undone.`}
        confirmLabel={load ? 'Mark loaded' : 'Drop'}>{load ? 'Mark loaded' : 'Drop'}</ConfirmSubmit>
    </form>
  );
}

function Held({ title, lines, checked = true, load }: { title: string; lines: HeldLine[]; checked?: boolean; load?: boolean }) {
  return (
    <Section title={title} count={checked ? lines.length : null}>
      {lines.map((l) => (
        <li key={l.id} className="border-b border-border py-2 last:border-0">
          <Link className="underline" href={person(l.employmentId)}>{l.name || 'Not in OneHR'}</Link>
          {dots([l.code, l.unit, `${HELD_KINDS[l.kind]}: ${l.now} of ${l.lines} in OneHR`])}
          <p className="text-muted-foreground">
            {l.reason}{dots([`frees it: ${WAITS_FOR[l.waitsFor]}`, l.place === 'waiting' && l.takesPart && l.now >= l.lines && 'OneHR already has these lines',
              l.sourceFile, l.sourceRows && `rows ${l.sourceRows}`, `held ${l.heldOn}${l.heldBy ? ` by ${l.heldBy}` : ''}`])}
          </p>
          {l.place === 'ready' && l.waitsFor !== 'taking_part' && <p>Check before loading: {WAITS_FOR[l.waitsFor].toLowerCase()} may still be needed.</p>}
          {l.place !== 'short' && (
            <div className="mt-1 flex justify-end gap-2"><Settle line={l} to="dropped" />{load && <Settle line={l} to="loaded" />}</div>
          )}
        </li>
      ))}
    </Section>
  );
}

function Nothing({ title, people }: { title: string; people: NotSetUp[] | null }) {
  const groups = new Map<string, number>();
  for (const p of people ?? []) groups.set(p.group, (groups.get(p.group) ?? 0) + 1);
  return (
    <Section title={title} count={people?.length ?? null}>
      <li className="text-muted-foreground">{[...groups].map(([g, n]) => `${g} ${n}`).join(' · ')}</li>
      {people?.map((p) => (
        <li key={p.employmentId}>
          <Link className="underline" href={person(p.employmentId)}>{p.name}</Link>
          {dots([p.code, p.unit, p.grade && `grade ${p.grade}`, p.addedByHand ? 'added by hand' : p.confirmedOn && `confirmed ${p.confirmedOn}`,
            p.noLineManager && 'no line manager', p.noHod && 'no HOD', p.held && 'lines held'])}
        </li>
      ))}
    </Section>
  );
}

export default async function RosterCheckPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await getSession();
  let check: RosterCheck, lines: HeldCheck;
  try {
    [check, lines] = await Promise.all([rosterCheck(session), heldCheck(session)]);
  } catch (e) {
    if (e instanceof ImportRefusal) notFound();
    throw e;
  }
  const noHod = check.units?.filter((u) => u.noHod) ?? null;
  const noPlace = check.units?.filter((u) => u.noCalibration) ?? null;
  const { error } = await searchParams;
  const at = (place: HeldLine['place']) => lines.held.filter((l) => l.place === place);
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PageHeader title="What OneHR still needs" />
      {error ? <ErrorBanner message={error} /> : null}
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Held title="Held lines ready to load" lines={at('ready')} checked={lines.cycle} load />
        <Held title="Held lines still waiting" lines={at('waiting')} load />
        {(!lines.cycle || lines.noKpis) && <Nothing title="Taking part with no KPIs" people={lines.noKpis} />}
        {(!lines.cycle || lines.noPanel) && <Nothing title="Taking part with no 360 raters" people={lines.noPanel} />}
        {at('gone').length > 0 && <Held title="Held lines for people who left" lines={at('gone')} />}
        {at('short').length > 0 && <Held title="Marked loaded, not all there" lines={at('short')} />}
        <People title="No line manager" list={check.noLineManager} />
        <Section title="Units with people who have no HOD" count={noHod?.length ?? null}>
          {noHod?.map((u) => <li key={u.companyId}>{u.name} · {u.noHod} of {u.people} without a HOD</li>)}
        </Section>
        <Section title="Units with no calibration place" count={noPlace?.length ?? null} action={{ href: '/performance/leaders', label: 'Leaders' }}>
          {noPlace?.map((u) => <li key={u.companyId}>{u.name} · {u.people} taking part</li>)}
        </Section>
        <Section title="Leavers holding a seat" count={check.leavers.length} action={{ href: '/performance/leaders', label: 'Leaders' }}>
          {check.leavers.map((l, i) => (
            <li key={i}>
              <Link className="underline" href={person(l.employmentId)}>{l.name}</Link>
              {[l.code, SEAT[l.seat], l.unit, l.people ? `${l.people} people` : null, `leaving date ${l.leftOn}`].filter(Boolean).map((x) => ` · ${x}`).join('')}
            </li>
          ))}
        </Section>
        <People title="Changes OneHR could not follow" list={check.notFollowed} note />
      </div>
      <HoldForm people={lines.people} />
    </div>
  );
}
