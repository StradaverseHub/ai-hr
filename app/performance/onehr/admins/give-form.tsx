'use client';
// Give or change one person's role. The person, role, group and units are all picked; the confirm box says them back.
import { useState } from 'react';
import Link from 'next/link';
import { Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { GroupOption, PersonRow, RoleOption } from '@/packs/performance/onehr/admin-holder-service';
import { giveAdminRoleAction } from './actions';

const label = (p: PersonRow) => (p.code ? `${p.name} (${p.code})` : p.name);

export function GiveForm({ people, roles, groups, change }: {
  people: PersonRow[]; roles: RoleOption[]; groups: GroupOption[]; change: boolean;
}) {
  const start = change ? people[0] : undefined;
  const [userId, setUserId] = useState(start?.userId ?? '');
  const [roleId, setRoleId] = useState(roles.some((r) => r.id === start?.roleId) ? start!.roleId! : '');
  const [groupId, setGroupId] = useState(start?.groupId ?? '');
  const [unitIds, setUnitIds] = useState<string[]>(start?.unitIds ?? []);
  const person = people.find((p) => p.userId === userId);
  const role = roles.find((r) => r.id === roleId);
  const group = groups.find((g) => g.id === groupId);
  const units = group?.units.filter((u) => unitIds.includes(u.id)) ?? [];
  const needsUnits = role?.scope === 'units';
  const ready = Boolean(person && role && group && (!needsUnits || units.length));
  const where = !group ? '' : needsUnits ? `${group.name}: ${units.map((u) => u.name).join(', ')}` : `All of ${group.name}`;
  const verb = change ? 'Change' : 'Give';

  return (
    <form action={giveAdminRoleAction} className="space-y-3">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="stamp" value={person?.stamp ?? ''} />
      <div className="flex flex-wrap items-end gap-3">
        {!change && (
          <Field label="Person">
            <select className={inputCls} value={userId} onChange={(e) => setUserId(e.target.value)} required>
              <option value="">Choose a person</option>
              {people.map((p) => <option key={p.userId} value={p.userId}>{label(p)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Role">
          <select className={inputCls} name="roleId" value={roleId} onChange={(e) => setRoleId(e.target.value)} required>
            <option value="">Choose a role</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
        <Field label="Business group">
          <select className={inputCls} name="groupId" value={groupId} required
            onChange={(e) => { setGroupId(e.target.value); setUnitIds([]); }}>
            <option value="">Choose a business group</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
      </div>
      {needsUnits && group && (
        <fieldset className="flex max-h-60 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
          <legend className="text-sm font-medium">Business units</legend>
          {group.units.map((u) => (
            <label key={u.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="unitId" value={u.id} checked={unitIds.includes(u.id)}
                onChange={(e) => setUnitIds(e.target.checked ? [...unitIds, u.id] : unitIds.filter((id) => id !== u.id))} />
              {u.name}
            </label>
          ))}
          {!group.units.length && <p className="text-sm text-muted-foreground">{group.name} has no business unit.</p>}
        </fieldset>
      )}
      <div className="flex justify-end gap-2">
        {change && <Link className="self-center text-sm text-primary" href="/performance/onehr/admins">Cancel</Link>}
        <ConfirmSubmit variant="default" disableWhilePending disabled={!ready} confirmLabel={verb}
          title={person ? `${verb} ${person.name}'s role?` : `${verb} this role?`}
          description={ready ? `${label(person!)}. Role: ${role!.name}. Acts in: ${where}. It applies from their next click.` : ''}>
          {verb}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
