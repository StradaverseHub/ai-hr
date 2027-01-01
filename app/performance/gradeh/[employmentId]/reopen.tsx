'use client';
/** A person's submitted steps, each with one box: what goes back, what goes with it, the reason, then a confirm. */
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { dayWords, lateFor, passesToGive, stagesOf, type ReopenBox, type ReopenForm, type ReopenPart } from '@/packs/performance/onehr/gradeh-reopen-model';
import { reopenGradehAction, type ReopenGradehState } from '../actions';

const pick = 'flex items-center gap-2 text-sm';

/** The message outlives its box: a step sent back is no longer on the page. */
export function ReopenGradeh({ employmentId, form }: { employmentId: string; form: ReopenForm | null }) {
  const t = useTranslations('gradehReopen');
  const [state, action, pending] = useActionState<ReopenGradehState, FormData>(reopenGradehAction, {});
  if (!form && !state.message) return null;
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      {form?.boxes.map((box) => (
        <Box key={`${box.kind}:${box.target}:${box.seen}`} {...{ box, form, employmentId, action, pending }} />
      ))}
    </Card>
  );
}

function Box({ box, form, employmentId, action, pending }: {
  box: ReopenBox; form: ReopenForm; employmentId: string; action: (data: FormData) => void; pending: boolean;
}) {
  const t = useTranslations('gradehReopen');
  const potSigned = box.submitted.some((s) => s.part === 'pot'), perfSigned = box.submitted.some((s) => s.part === 'perf');
  const [part, setPart] = useState<ReopenPart>(perfSigned ? 'perf' : 'pot');
  const [fresh, setFresh] = useState(false);
  const [reason, setReason] = useState('');
  const unit = box.unit ?? '';
  const title = box.kind === 'bu' ? t('bu', { unit }) : t(box.kind);
  const on = box.submitted.map((s) => (s.part ? t('partOn', { part: t(s.part), on: s.on }) : s.on)).join(', ');
  const clears = box.kind === 'lm' ? [
    t('clearLm', { person: box.person }),
    ...(box.acknowledged ? [t('clearAck', { person: box.person })] : []),
    ...(box.agreed ? [t('clearAgreed', { count: box.agreed })] : []),
  ] : box.kind === 'hod' ? [t('clearHod', { count: box.people }), ...box.units.map((u) => t('clearUnit', { unit: u }))]
    : [t('clearBu', { unit })];
  const removed = box.kind === 'lm' ? t('freshLm') : box.kind === 'bu' ? t('freshBu') : t('freshHod', {
    part: part === 'pot' ? t('potBoth') : t('perf'),
    count: box.own && typeof box.own === 'object' ? stagesOf(part).reduce((n, p) => n + (box.own as Record<ReopenPart, number>)[p], 0) : 0,
  });
  const late = lateFor(box, part), give = passesToGive(late);
  // One line a person, however many parts have closed.
  const lateLines = [...new Set(late.map((l) => (l.standing ? t('lateStands', { name: l.name, until: l.standing })
    : t(l.can ? 'lateNeeded' : 'lateNo', { name: l.name }))))];
  const verb = fresh ? t('reopenFresh') : give.length ? t('reopenPass', { count: new Set(give.map((l) => l.holder)).size }) : t('reopen');
  return (
    <form action={action} className="space-y-3 border-t border-border pt-4">
      <input type="hidden" name="cycleId" value={form.cycleId} />
      <input type="hidden" name="employmentId" value={employmentId} />
      <input type="hidden" name="kind" value={box.kind} />
      <input type="hidden" name="target" value={box.target} />
      <input type="hidden" name="seen" value={box.seen} />
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{box.leader ? t('by', { name: box.leader, on }) : t('submittedOn', { on })}</p>
      </div>
      {box.kind === 'hod' && (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t('which')}</legend>
          {perfSigned && (
            <label className={pick}><input type="radio" name="part" value="perf" checked={part === 'perf'} onChange={() => setPart('perf')} />{t('perfOnly')}</label>
          )}
          {(potSigned || perfSigned) && (
            <label className={pick}><input type="radio" name="part" value="pot" checked={part === 'pot'} onChange={() => setPart('pot')} />{t('potBoth')}</label>
          )}
        </fieldset>
      )}
      <div className="text-sm">
        <p className="font-medium">{t('clears')}</p>
        <ul className="list-disc space-y-1 pl-5">{[...clears, ...lateLines].map((line) => <li key={line}>{line}</li>)}</ul>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t('start')}</legend>
        <label className={pick}><input type="radio" name="start" value="keep" checked={!fresh} onChange={() => setFresh(false)} />{t('keep')}</label>
        <label className={pick}><input type="radio" name="start" value="fresh" checked={fresh} onChange={() => setFresh(true)} />{t('fresh')}</label>
        {fresh && <p className="text-sm text-muted-foreground">{removed} {t('freshWarn')}</p>}
      </fieldset>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t('reason')}</span>
        <textarea name="reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm" />
      </label>
      {give.length > 0 && <p className="text-sm text-muted-foreground">{t('lateRange', { last: dayWords(`${form.lastDay}T12:00:00Z`) })}</p>}
      <div className="flex justify-end">
        <ConfirmSubmit variant={fresh ? 'destructive' : 'default'} size="sm" disableWhilePending disabled={pending || !reason.trim()}
          title={t('ask', { what: title })} subtitle={box.kind === 'bu' ? form.cycleName : `${box.kind === 'lm' ? box.person : box.leader ?? box.person}, ${form.cycleName}`}
          confirmLabel={verb} dateField={give.length ? { name: 'until', label: t('lateUntil'), defaultValue: form.day } : undefined}
          description={t('confirm', { clears: [...clears, ...(fresh ? [removed, t('freshWarn')] : []), ...lateLines].join(' '), reason: reason.trim() })}>
          {verb}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
