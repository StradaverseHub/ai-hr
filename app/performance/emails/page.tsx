import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Button, ErrorBanner, Field, PageHeader, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { withTenant } from '@/db/client';
import { getSession } from '@/lib/session';
import { loadAccess } from '@/packs/performance/onehr/access-store';
import { IDP27_DAY_KINDS } from '@/packs/performance/onehr/idp27-mail-model';
import { idp27MailTrial } from '@/packs/performance/onehr/idp27-mail-service';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { previewTemplate } from '@/packs/performance/onehr/email-layout';
import { EMAIL_TIMING } from '@/packs/performance/onehr/email-rules';
import { queueWithRedoWords } from '@/packs/performance/onehr/redo-email';
import { emailWaves, progressSchedule, reminderCopiesManager } from '@/packs/performance/onehr/email-schedule';
import { catalogueEntry, emailSettings } from '@/packs/performance/onehr/email-service';
import {
  cancelQueuedAction, saveEmailWavesAction, saveEmailWordsAction, saveProgressScheduleAction, setEmailSwitchAction,
} from './actions';
import { CopyManagerForm } from './copy-manager-form';
import { OptedOutList } from './opted-out-list';
import { readOptOutList } from '@/packs/performance/service';

/**
 * Email: the super admin's alone. Every Performance email with its on/off switch, editable words and preview, then the
 * queue. Every kind is off until switched on here.
 */
export default async function EmailsPage({ searchParams }: { searchParams: Promise<{ kind?: string; error?: string; saved?: string; trial?: string }> }) {
  const s = await getSession();
  const { kind, error, saved, trial } = await searchParams;
  const trialDay = trial && /^\d{4}-\d{2}-\d{2}$/.test(trial) && !Number.isNaN(Date.parse(trial)) ? trial : null;
  const data = await withTenant(s, async (tx) => {
    if (!(await loadAccess(tx, s)).isSuper) return null;
    return {
      settings: await emailSettings(tx, s.tenantId), queue: await queueWithRedoWords(tx, s.tenantId),
      waves: await emailWaves(tx, s.tenantId), schedule: await progressSchedule(tx, s.tenantId),
      copyManager: await reminderCopiesManager(tx, s.tenantId),
      trial: trialDay ? await idp27MailTrial(tx, s.tenantId, trialDay) : null,
    };
  });
  if (!data) notFound();
  const selected = data.settings.find((x) => x.kind === kind) ?? data.settings[0]!;
  const entry = catalogueEntry(selected.kind);
  const preview = previewTemplate(entry, selected.words);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader back={{ href: '/performance', label: 'Performance' }} title="Email" description="Performance emails: switches, words, preview and the queue." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <ul className="divide-y divide-border rounded-md border border-border">
          {data.settings.map((x) => {
            const e = catalogueEntry(x.kind);
            return (
              <li key={x.kind} className={`flex items-center justify-between gap-3 px-3 py-2 ${x.kind === selected.kind ? 'bg-muted/50' : ''}`}>
                <Link href={`/performance/emails?kind=${x.kind}`} className="min-w-0 text-sm">
                  <span className="block font-medium">{e.title}</span>
                  <span className="block text-muted-foreground">{e.who}</span>
                </Link>
                <form action={setEmailSwitchAction}>
                  <input type="hidden" name="kind" value={x.kind} />
                  <input type="hidden" name="on" value={x.on ? '0' : '1'} />
                  <ConfirmSubmit
                    title={x.on ? `Turn off "${e.title}"?` : `Turn on "${e.title}"?`}
                    description={`${e.who}.`}
                    confirmLabel={x.on ? 'Turn off' : 'Turn on'}
                    variant={x.on ? 'default' : 'outline'}
                    aria-pressed={x.on}
                  >
                    {x.on ? 'On' : 'Off'}
                  </ConfirmSubmit>
                </form>
              </li>
            );
          })}
        </ul>
        <div className="space-y-4">
          <h2 className="text-base font-semibold">{entry.title}</h2>
          <p className="text-sm text-muted-foreground">{EMAIL_TIMING[selected.kind]?.when}</p>
          <ErrorBanner message={error} />
          {saved ? <p role="status" className="text-sm">Saved.</p> : null}
          <form key={selected.kind} action={saveEmailWordsAction} className="space-y-3">
            <input type="hidden" name="kind" value={selected.kind} />
            {entry.fields.map(([field, label, ceiling, required]) => (
              <Field key={field} label={label}>
                {entry.multiline.includes(field) ? (
                  <textarea name={field} defaultValue={selected.words[field] ?? ''} maxLength={ceiling} required={required} rows={3} className={`${inputCls} h-auto`} />
                ) : (
                  <input name={field} defaultValue={selected.words[field] ?? ''} maxLength={ceiling} required={required} className={inputCls} />
                )}
              </Field>
            ))}
            {entry.placeholders.length ? (
              <p className="text-sm text-muted-foreground">Fill-ins: {entry.placeholders.map((p) => `{${p}}`).join(' ')}</p>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit">Save</Button>
            </div>
          </form>
          <p className="text-sm font-medium">{preview.subject}</p>
          <iframe title="Preview" sandbox="" srcDoc={preview.html} className="h-[32rem] w-full rounded-md border border-border bg-white" />
        </div>
      </div>
      {(IDP27_DAY_KINDS as readonly string[]).includes(selected.kind) ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">Check-in emails: trial run</h2>
          <p className="text-sm text-muted-foreground">Counts what a day would queue. Nothing is queued or sent.</p>
          <form className="flex flex-wrap items-end justify-end gap-3">
            <input type="hidden" name="kind" value={selected.kind} />
            <Field label="Day"><input className={inputCls} type="date" name="trial" defaultValue={trialDay ?? todayInKualaLumpur()} required /></Field>
            <Button type="submit">Run</Button>
          </form>
          {data.trial ? (
            <div className={tableWrapCls}>
              <table className="w-full text-sm">
                <thead className={theadCls}>
                  <tr>{['Email', 'Switch', 'Would queue', 'Already queued', 'No sign-in'].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr>
                </thead>
                <tbody className={tbodyCls}>
                  {data.trial.map((t) => (
                    <tr key={t.kind}>
                      <td className="px-3 py-2">{catalogueEntry(t.kind).title}</td>
                      <td className="px-3 py-2">{t.on ? 'On' : 'Off'}</td>
                      <td className="px-3 py-2 tabular-nums">{t.send}</td>
                      <td className="px-3 py-2 tabular-nums">{t.already}</td>
                      <td className="px-3 py-2 tabular-nums">{t.noAccount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
      <section className="grid gap-6 lg:grid-cols-2">
        <form action={saveEmailWavesAction} className="space-y-3">
          <h2 className="text-base font-semibold">Waves</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="on" defaultChecked={data.waves.on} />Send mass emails in waves</label>
          <Field label="People per wave"><input className={inputCls} type="number" name="size" min={25} max={2000} defaultValue={data.waves.size} required /></Field>
          <Field label="Minutes between waves"><input className={inputCls} type="number" name="gap" min={5} max={240} defaultValue={data.waves.gap} required /></Field>
          <Button type="submit">Save</Button>
        </form>
        <form action={saveProgressScheduleAction} className="space-y-3">
          <h2 className="text-base font-semibold">Leader progress schedule</h2>
          <Field label="How often">
            <select className={inputCls} name="freq" defaultValue={data.schedule.freq}>
              <option value="weekly">Weekly</option>
              <option value="every">Every few days</option>
            </select>
          </Field>
          <Field label="Day, when weekly">
            <select className={inputCls} name="weekday" defaultValue={data.schedule.weekday}>
              {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </Field>
          <Field label="Days between, when every few days"><input className={inputCls} type="number" name="everyDays" min={1} max={30} defaultValue={data.schedule.everyDays} required /></Field>
          <Field label="Send time (MYT)"><input className={inputCls} type="time" name="sendTime" defaultValue={data.schedule.sendTime} required /></Field>
          <Button type="submit">Save</Button>
        </form>
      </section>
      <CopyManagerForm key={String(data.copyManager)} on={data.copyManager} />
      <OptedOutList rows={await readOptOutList(s)} />
      <section className="space-y-3">
        <h2 className="text-base font-semibold">Queue</h2>
        {data.queue.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is queued.</p>
        ) : (
          <div className={`${tableWrapCls} max-h-96 overflow-y-auto`}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>
                  {['To', 'Subject', 'Due', 'Status', ''].map((h) => <th key={h} className={thCls}>{h}</th>)}
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {data.queue.map((q) => (
                  <tr key={q.id}>
                    <td className="px-3 py-2">{q.name ?? q.address}</td>
                    <td className="px-3 py-2">{q.subject}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{q.sendAfter ? dueInMyt(q.sendAfter) : ''}</td>
                    <td className="px-3 py-2" title={q.error ?? undefined}>{q.status}</td>
                    <td className="px-3 py-2 text-right">
                      {q.status === 'queued' ? (
                        <form action={cancelQueuedAction}>
                          <input type="hidden" name="id" value={q.id} />
                          <ConfirmSubmit title="Cancel this email?" description={q.subject} confirmLabel="Cancel email" cancelLabel="Keep">Cancel</ConfirmSubmit>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const dueInMyt = (at: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
