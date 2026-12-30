'use client';
// The role picker and its confirm box. Nothing is written until Save is confirmed.
import { useActionState, useState } from 'react';
import { Button, Card, ErrorBanner, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { PersonUserRole } from '@/packs/performance/onehr/person-user-role-service';
import { setPersonUserRoleAction } from './onehr-user-role-actions';

export function OneHrUserRoleForm({ employmentId, role, why, dateNote }: {
  employmentId: string; role: PersonUserRole; why: string; dateNote: string;
}) {
  const before = role.givenRoleId === null ? '' : String(role.givenRoleId);
  const [result, action, pending] = useActionState(setPersonUserRoleAction, null);
  const [chosen, setChosen] = useState(before);
  const [reason, setReason] = useState('');
  const option = role.options.find((o) => String(o.id) === chosen);
  const after = option ? `${option.name}, by hand` : `Automatic (${role.automaticName} today)`;
  const changed = chosen !== before;

  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-semibold">OneHR user role</h2>
      <p className="text-sm"><span className="font-medium">{role.roleName}</span> · {why}</p>
      <p className="text-sm text-muted-foreground">{dateNote} A confirmation date on or before today brings someone into the cycle. It is set under Employment Dates.</p>
      {result && !result.ok && <ErrorBanner message={result.message} />}
      {result?.ok && <p role="status" className="rounded-lg border border-border bg-muted px-4 py-2 text-sm">{result.message}</p>}
      <form action={action} className="space-y-3">
        <input type="hidden" name="employmentId" value={employmentId} />
        <input type="hidden" name="stamp" value={role.stamp} />
        <Field label="User role">
          <select className={inputCls} name="roleId" value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="">Automatic ({role.automaticName} today)</option>
            {role.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        {option && <p className="text-xs text-muted-foreground">Opens: {option.opens}.</p>}
        <Field label="Reason">
          <input className={inputCls} name="reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" disabled={!changed && !reason}
            onClick={() => { setChosen(before); setReason(''); }}>Cancel</Button>
          <ConfirmSubmit variant="default" disableWhilePending disabled={pending || !changed || !reason.trim()}
            title={`Save ${role.name}'s user role?`}
            description={`${role.name}: ${after}. ${dateNote} A confirmation date on or before today brings someone into the cycle. It goes in the audit log.`}
            confirmLabel="Save">Save</ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
