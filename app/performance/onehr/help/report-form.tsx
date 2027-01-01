'use client';

import { useState, useTransition } from 'react';

// Fields are held here so a refusal never loses what the person typed.
export function ReportForm({
  action,
  about,
  companies,
  maxText,
}: {
  action: (data: FormData) => Promise<{ error: string }>;
  about: readonly { key: string; label: string }[];
  companies: readonly { id: string; name: string }[];
  maxText: number;
}) {
  const [picked, setPicked] = useState('');
  const [detail, setDetail] = useState('');
  const [company, setCompany] = useState(companies.length === 1 ? companies[0]!.id : '');
  const [addBrowser, setAddBrowser] = useState(true);
  const [shot, setShot] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const field = 'w-full rounded-md border border-border bg-background px-3 py-2 text-sm';

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData();
        data.set('about', picked);
        data.set('detail', detail);
        data.set('companyId', company);
        if (addBrowser) data.set('addBrowser', '1');
        if (shot) data.set('shot', shot);
        setError('');
        start(async () => {
          const refused = await action(data);
          if (refused) setError(refused.error);
        });
      }}
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What&apos;s it about?</legend>
        {about.map((a) => (
          <label key={a.key} className="flex items-center gap-2 text-sm">
            <input type="radio" name="about" value={a.key} checked={picked === a.key} onChange={() => setPicked(a.key)} />
            {a.label}
          </label>
        ))}
      </fieldset>
      <label className="block space-y-1 text-sm font-medium">
        What happened?
        <textarea className={field} rows={4} value={detail} onChange={(e) => setDetail(e.target.value)} />
        <span className="flex justify-between gap-4 text-xs font-normal text-muted-foreground">
          <span>What were you trying to do, and what happened instead?</span>
          <span>
            {[...detail].length} / {maxText}
          </span>
        </span>
      </label>
      {companies.length > 1 ? (
        <label className="block space-y-1 text-sm font-medium">
          Company
          <select className={field} value={company} onChange={(e) => setCompany(e.target.value)}>
            <option value="">Choose</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="block space-y-1 text-sm font-medium">
        A screenshot <span className="font-normal text-muted-foreground">(optional)</span>
        <input className={field} type="file" accept="image/png,image/jpeg" onChange={(e) => setShot(e.target.files?.[0] ?? null)} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={addBrowser} onChange={(e) => setAddBrowser(e.target.checked)} />
        Add your browser and system for Group People. Never your results or remarks.
      </label>
      <p className="text-xs text-muted-foreground">
        Group People sees your report with your name, to sort it out. You get a reference now and their reply when it&apos;s done.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <button type="submit" disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {busy ? 'Sending' : 'Send'}
        </button>
      </div>
    </form>
  );
}
