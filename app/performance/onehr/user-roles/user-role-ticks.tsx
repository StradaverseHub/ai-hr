'use client';
// What one user role can use. Ticks change only what is on screen; nothing is written until Save is confirmed.
import { useState } from 'react';
import { Button } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { holderWords, userModulesShown, USER_ROLE_LABELS } from '@/packs/performance/onehr/user-role-admin-model';
import { saveUserRoleTicksAction } from './actions';

export function UserRoleTicks({ roleId, name, stamp, people, modules }: {
  roleId: number; name: string; stamp: string; people: number; modules: readonly string[];
}) {
  const offered = userModulesShown();
  const before = offered.filter((m) => modules.includes(m));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(before));
  const changed = ticked.size !== before.length || before.some((m) => !ticked.has(m));
  const flip = (m: string) => {
    const next = new Set(ticked);
    if (!next.delete(m)) next.add(m);
    setTicked(next);
  };

  return (
    <form action={saveUserRoleTicksAction} className="space-y-3">
      <input type="hidden" name="roleId" value={roleId} />
      <input type="hidden" name="stamp" value={stamp} />
      {offered.map((m) => <input key={m} type="hidden" name="shown" value={m} />)}
      {offered.filter((m) => ticked.has(m)).map((m) => <input key={m} type="hidden" name="ticked" value={m} />)}
      <ul className="space-y-2 text-sm">
        {offered.map((m) => (
          <li key={m}>
            <label className="flex gap-2">
              <input type="checkbox" checked={ticked.has(m)} onChange={() => flip(m)} />
              <span>{USER_ROLE_LABELS[m][0]}<span className="block text-xs text-muted-foreground">{USER_ROLE_LABELS[m][1]}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!changed && <span className="mr-auto text-sm text-muted-foreground">Nothing changed</span>}
        <Button type="button" variant="outline" disabled={!changed} onClick={() => setTicked(new Set(before))}>Cancel</Button>
        <ConfirmSubmit variant="default" disabled={!changed} disableWhilePending title={`Save ${name}?`}
          description={`${holderWords(people)} on ${name}. It applies from their next click and goes in the audit log.`}
          confirmLabel="Save">Save</ConfirmSubmit>
      </div>
    </form>
  );
}
