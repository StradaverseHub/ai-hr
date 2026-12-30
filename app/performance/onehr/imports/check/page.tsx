import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { getSession } from '@/lib/session';
import { Card, PageHeader } from '@/components/ui';
import type { AdminList } from '@/packs/performance/onehr/admin-lists';
import { ImportRefusal } from '@/packs/performance/onehr/imports-model';
import { rosterCheck, type LeaverSeat, type RosterCheck } from '@/packs/performance/onehr/roster-check-service';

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

export default async function RosterCheckPage() {
  const session = await getSession();
  let check: RosterCheck;
  try {
    check = await rosterCheck(session);
  } catch (e) {
    if (e instanceof ImportRefusal) notFound();
    throw e;
  }
  const noHod = check.units?.filter((u) => u.noHod) ?? null;
  const noPlace = check.units?.filter((u) => u.noCalibration) ?? null;
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PageHeader title="What OneHR still needs" />
      <div className="grid items-start gap-4 md:grid-cols-2">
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
    </div>
  );
}
