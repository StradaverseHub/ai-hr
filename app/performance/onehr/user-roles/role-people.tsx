'use client';
// The people behind a role's count, with Search in. Super admin only: the page passes what the service returned.
import { useState } from 'react';
import Link from 'next/link';
import { Card, inputCls } from '@/components/ui';
import { holderWords } from '@/packs/performance/onehr/user-role-admin-model';
import type { RoleHolder } from '@/packs/performance/onehr/user-role-admin-service';

export function RolePeople({ name, people, closeHref }: { name: string; people: readonly RoleHolder[]; closeHref: string }) {
  const [q, setQ] = useState('');
  const want = q.trim().toLowerCase();
  const found = want
    ? people.filter((p) => `${p.name} ${p.employeeId}`.toLowerCase().includes(want))
    : people;

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{holderWords(people.length)} on {name}</h2>
        <Link className="text-sm text-primary" href={closeHref}>Close</Link>
      </div>
      <input className={inputCls} type="search" value={q} onChange={(e) => setQ(e.target.value)}
        aria-label={`Search in ${name}`} placeholder="Search in this list: name or Employee ID" />
      {found.length === 0 ? <p className="text-sm text-muted-foreground">{want ? 'Nobody matches.' : 'Nobody holds it.'}</p> : (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
          {found.map((p, i) => (
            <li key={`${p.employeeId}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3.5 py-2">
              <span>{p.name} <span className="text-muted-foreground">{p.employeeId}</span></span>
              <span className="text-muted-foreground">{p.how === 'hand' ? 'Given by hand' : 'Automatic'}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
