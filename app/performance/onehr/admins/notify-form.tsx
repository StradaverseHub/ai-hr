'use client';
// Add one notification email to an admin account. The confirm box says the address and the account back.
import { useState } from 'react';
import { Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { NotifyAccount } from '@/packs/performance/onehr/admin-notify-service';
import { addNotifyEmailAction } from './actions';

const label = (a: NotifyAccount) => (a.code ? `${a.name} (${a.code})` : a.name);

export function NotifyForm({ accounts }: { accounts: NotifyAccount[] }) {
  const [userId, setUserId] = useState('');
  const [email, setEmail] = useState('');
  const account = accounts.find((a) => a.userId === userId);
  const ready = Boolean(account && /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(email.trim()));

  return (
    <form action={addNotifyEmailAction} className="space-y-3">
      <input type="hidden" name="stamp" value={account?.stamp ?? ''} />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Admin">
          <select className={inputCls} name="userId" value={userId} onChange={(e) => setUserId(e.target.value)} required>
            <option value="">Choose an admin</option>
            {accounts.map((a) => <option key={a.userId} value={a.userId}>{label(a)}</option>)}
          </select>
        </Field>
        <Field label="Email address">
          <input className={inputCls} type="email" name="email" maxLength={200} value={email}
            onChange={(e) => setEmail(e.target.value)} required />
        </Field>
      </div>
      <div className="flex justify-end">
        <ConfirmSubmit variant="default" disableWhilePending disabled={!ready} confirmLabel="Add address"
          title="Add this notification email?"
          description={ready ? `Send ${label(account!)}'s pending tasks to ${email.trim().toLowerCase()} too? It goes in the trail.` : ''}>
          Add address
        </ConfirmSubmit>
      </div>
    </form>
  );
}
