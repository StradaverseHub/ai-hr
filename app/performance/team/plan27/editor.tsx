'use client';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ErrorBanner, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import {
  CAPS, KIND_LABEL, KIND_PART, PART_KINDS, POINT_KIND, planMissing,
  type Kind, type Part, type PlanBody, type PlanItem,
} from '@/packs/performance/onehr/idp27-plan-model';
import { applyDraft } from '@/packs/performance/onehr/idp27-draft-model';
import { draftIdp27Action, saveIdp27Action, shareIdp27Action } from '@/app/performance/idp27-actions';

export interface EditorView {
  year: number; plan: PlanBody; revision: number; final: boolean; editable: boolean; shut: string | null;
}

const STEPS: readonly Part[] = [70, 20, 10];
const PART_NAME: Record<Part, string> = { 70: '70 · on the job', 20: '20 · from others', 10: '10 · courses' };
const PART_HINT: Record<Part, string> = { 70: 'Job shadowing, a special project or both', 20: 'Mentor, coach or both', 10: '1 to 3 programmes' };
const CHOICES: Record<70 | 20, readonly (readonly [string, string])[]> = {
  70: [['shadowing', 'Job shadowing'], ['project', 'Special project'], ['both', 'Both']],
  20: [['mentor', 'Mentor'], ['coach', 'Coach'], ['both', 'Both']],
};
const POINTS: Partial<Record<Kind, readonly [string, string]>> = {
  shadowing: ["What they'll learn", '+ Add more'], project: ['Project KPIs', '+ Add more'],
  mentor: ['Topics', '+ Add topic'], coach: ['Topics', '+ Add topic'],
};

const itemsOf = (plan: PlanBody, part: Part) => plan.items.filter((i) => KIND_PART[i.kind] === part);
const filled = (it: PlanItem) => [it.personName, it.personRole, it.frequency, it.metric, it.title, it.details, it.fromOn, it.toOn, ...(it.points ?? [])].some(Boolean);
const ticked = (plan: PlanBody, part: Part) => !planMissing(plan, part).length;
const nextOpen = (plan: PlanBody) => STEPS.find((p) => !ticked(plan, p)) ?? null;

function summary(plan: PlanBody, part: Part) {
  return itemsOf(plan, part).map((it) => {
    const name = it.title ?? it.personName;
    return `${KIND_LABEL[it.kind]}${name ? `: ${name}` : ''}${it.fromOn && it.toOn ? `, ${it.fromOn} to ${it.toOn}` : ''}`;
  }).join(' · ');
}

export function Idp27Editor({ cycleId, employmentId, view, ai }: {
  cycleId: string; employmentId: string; view: EditorView; ai: boolean;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState<PlanBody>(view.plan);
  const [revision, setRevision] = useState(view.revision);
  const [kept, setKept] = useState(() => JSON.stringify(view.plan));
  const [open, setOpen] = useState<Part | null>(() => nextOpen(view.plan));
  const [tried, setTried] = useState<readonly Part[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [sharing, setSharing] = useState(false);
  const [dropping, setDropping] = useState<{ part: 70 | 20; choice: string; lose: PlanItem[] } | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [before, setBefore] = useState<PlanBody | null>(null);
  const [drafting, startDraft] = useTransition();
  const can = view.editable;
  const dirty = can && JSON.stringify(plan) !== kept;

  useEffect(() => {
    if (!dirty) return;
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    // A link inside the app does not unload the page, so it asks here.
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
      // Another tab keeps this page; another site is caught by the unload warning above.
      if (!a || a.target === '_blank' || a.origin !== window.location.origin || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault(); e.stopPropagation();
      setLeaving(a.pathname + a.search + a.hash);
    };
    window.addEventListener('beforeunload', hold);
    document.addEventListener('click', click, true);
    return () => { window.removeEventListener('beforeunload', hold); document.removeEventListener('click', click, true); };
  }, [dirty]);

  const send = (share: boolean, after?: () => void) => start(async () => {
    setError(''); setNote('');
    const sent = JSON.stringify(plan);
    try {
      const reply = await (share ? shareIdp27Action : saveIdp27Action)(cycleId, employmentId, revision, plan);
      setRevision(reply.revision);
      // A share can keep the draft and then refuse to make it final.
      if (reply.revision !== revision) setKept(sent);
      if (reply.error) { setError(reply.error); return; }
      setKept(sent); setNote(share ? 'Final' : 'Saved'); after?.(); router.refresh();
    } catch { setError("That didn't save. What you typed is still here; try again."); }
  });

  const change = (at: PlanItem, patch: Partial<PlanItem>) =>
    setPlan((p) => ({ ...p, items: p.items.map((i) => i === at || (i.kind === at.kind && i.kind !== 'programme' && i.kind !== 'proposal') ? { ...i, ...patch } : i) }));

  const apply = (part: 70 | 20, choice: string) => setPlan((p) => {
    const want: readonly Kind[] = choice === 'both' ? PART_KINDS[part] : [choice as Kind];
    const items = (at: Part) => at !== part ? itemsOf(p, at) : want.map((kind) => p.items.find((i) => i.kind === kind)
      ?? { kind, part, points: [''] });
    return { ...p, [`c${part}`]: choice, items: STEPS.flatMap(items) };
  });
  const pick = (part: 70 | 20, choice: string) => {
    const lose = itemsOf(plan, part).filter((i) => choice !== 'both' && i.kind !== choice && filled(i));
    if (lose.length) setDropping({ part, choice, lose }); else apply(part, choice);
  };

  const draft = () => startDraft(async () => {
    setError(''); setNote('');
    try {
      const reply = await draftIdp27Action(cycleId, employmentId);
      if ('error' in reply) { setError(reply.error); return; }
      // What is typed while the model works is kept: the draft fills only what is still empty.
      setPlan((p) => { setBefore(p); return applyDraft(p, reply.words); });
      setOpen(70);
    } catch { setError("That draft didn't come out right. Try again, or write it yourself."); }
  });

  const savePart = (part: Part) => {
    setTried((t) => [...t, part]);
    send(false, () => { if (ticked(plan, part)) setOpen(nextOpen(plan)); });
  };
  const share = () => {
    setTried(STEPS);
    const missing = STEPS.find((p) => !ticked(plan, p));
    if (missing) { setOpen(missing); return; }
    setSharing(true);
  };

  const field = (it: PlanItem, label: string, key: 'personName' | 'personRole' | 'frequency' | 'metric' | 'title' | 'details' | 'fromOn' | 'toOn', o: { max?: number; type?: 'date'; area?: boolean } = {}) => (
    <label className={`flex min-w-0 flex-col gap-1 text-sm ${o.area || key === 'metric' ? 'sm:col-span-2' : ''}`}>
      <span className="text-muted-foreground">{label}</span>
      {o.area
        ? <textarea className={`${inputCls} h-auto`} rows={2} maxLength={o.max} value={it[key] ?? ''} onChange={(e) => change(it, { [key]: e.target.value })} />
        : <input className={inputCls} type={o.type ?? 'text'} maxLength={o.max}
            min={o.type ? `${view.year}-01-01` : undefined} max={o.type ? `${view.year + 1}-01-31` : undefined}
            value={it[key] ?? ''} onChange={(e) => change(it, { [key]: e.target.value })} />}
    </label>
  );

  const card = (it: PlanItem) => {
    const points = POINT_KIND[it.kind] ? POINTS[it.kind] : undefined;
    const list = it.points ?? [];
    return (
      <div key={it.kind} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3">
        <b className="text-sm">{KIND_LABEL[it.kind]}</b>
        <div className="grid gap-2 sm:grid-cols-2">
          {it.kind !== 'project' && field(it, it.kind === 'shadowing' ? "Who they'll shadow" : `The ${it.kind}'s name`, 'personName', { max: CAPS.name })}
          {it.kind !== 'project' && field(it, 'Their role', 'personRole', { max: CAPS.role })}
          {it.kind === 'project' && field(it, 'Project title', 'title', { max: CAPS.short })}
          {it.kind === 'project' && field(it, 'Project details', 'details', { max: CAPS.details, area: true })}
          {it.kind !== 'project' && field(it, 'How often', 'frequency', { max: CAPS.short })}
          {it.kind === 'shadowing' && field(it, 'Success metric', 'metric', { max: CAPS.metric })}
          {field(it, 'From', 'fromOn', { type: 'date' })}
          {field(it, 'To', 'toOn', { type: 'date' })}
        </div>
        {points && (
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="text-muted-foreground">{points[0]}</legend>
            {list.map((text, i) => (
              <div key={i} className="flex gap-2">
                <input className={inputCls} aria-label={`${points[0]} ${i + 1}`} maxLength={CAPS.point} value={text}
                  onChange={(e) => change(it, { points: list.map((t, j) => j === i ? e.target.value : t) })} />
                {list.length > 1 && <Button type="button" variant="outline" size="sm" onClick={() => change(it, { points: list.filter((_, j) => j !== i) })}>Remove</Button>}
              </div>
            ))}
            {list.length < CAPS.points && <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => change(it, { points: [...list, ''] })}>{points[1]}</Button>}
          </fieldset>
        )}
      </div>
    );
  };

  const readCard = (it: PlanItem, i: number) => (
    <div key={`${it.kind}-${i}`} className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3 text-sm">
      <b>{KIND_LABEL[it.kind]}</b>
      {[it.title, it.personName, it.personRole, it.frequency, it.details, it.metric].filter(Boolean).map((t, j) => <p key={j} className="break-words">{t}</p>)}
      {it.fromOn && it.toOn && <p className="text-muted-foreground">{it.fromOn} to {it.toOn}</p>}
      {!!it.points?.length && <ul className="list-disc pl-5">{it.points.map((t, j) => <li key={j} className="break-words">{t}</li>)}</ul>}
    </div>
  );

  const part = (p: Part) => {
    if (can && p !== open) {
      const done = ticked(plan, p);
      const text = done ? summary(plan, p) : PART_HINT[p];
      return (
        <div key={p} className="flex items-center gap-3 rounded-md border border-border px-3 py-2 text-sm">
          <b className="whitespace-nowrap">{done ? '✓ ' : ''}{PART_NAME[p]}</b>
          <span className="min-w-0 flex-1 truncate text-muted-foreground" title={text}>{text}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(p)}>{done ? 'Edit' : 'Open'}</Button>
        </div>
      );
    }
    const items = itemsOf(plan, p);
    return (
      <div key={p} className="flex flex-col gap-3 rounded-md border border-border p-3">
        <div className="flex flex-wrap items-center gap-3">
          <b className="text-sm">{PART_NAME[p]}</b>
          {can && p !== 10 && (
            <div role="radiogroup" aria-label={p === 70 ? 'On the job' : 'From others'} className="flex flex-wrap gap-2">
              {CHOICES[p].map(([value, label]) => (
                <Button key={value} type="button" size="sm" role="radio" aria-checked={plan[`c${p}`] === value}
                  variant={plan[`c${p}`] === value ? 'default' : 'outline'} onClick={() => pick(p, value)}>{label}</Button>
              ))}
            </div>
          )}
          {can && p !== 10 && <span className="text-sm text-muted-foreground">{p === 70 ? 'Both = one of each' : 'Both = two different people'}</span>}
        </div>
        {!items.length && <p className="text-sm text-muted-foreground">{!can ? 'Not set.'
          : p === 70 ? 'Pick job shadowing, a special project or both.' : p === 20 ? 'Pick a mentor, a coach or both.' : 'Programmes are not open to pick here yet.'}</p>}
        {/* The 10 has no picker yet: what is stored is shown and sent back unchanged. */}
        {items.map((it, i) => can && p !== 10 ? card(it) : readCard(it, i))}
        {can && tried.includes(p) && planMissing(plan, p).map((line) => <p key={line} className="text-sm text-destructive">{line}</p>)}
        {can && <div className="flex justify-end"><Button type="button" variant="outline" disabled={busy} onClick={() => savePart(p)}>Save</Button></div>}
      </div>
    );
  };

  return (
    <section className="flex flex-col gap-3" aria-label={`Their 70-20-10 for ${view.year}`}>
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="font-semibold">Their 70-20-10 for {view.year}</h2>
        <span className="text-sm text-muted-foreground">{view.final ? 'Final' : `required for a Star or Super Star · their ${view.year} plan at Done`}</span>
      </div>
      {view.shut && !view.final && <p className="text-sm text-muted-foreground">{view.shut}</p>}
      {can && ai && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">Draft with AI suggests the words; you type the people and pick the programmes. It never fills a name.</span>
          {before && <Button type="button" variant="outline" size="sm" onClick={() => { setPlan(before); setBefore(null); }}>Undo the draft</Button>}
          <Button type="button" variant="outline" size="sm" disabled={busy || drafting} onClick={draft}>{drafting ? 'Drafting with AI…' : 'Draft with AI'}</Button>
        </div>
      )}
      {STEPS.map(part)}
      {error && <ErrorBanner message={error} />}
      {can && (
        <div className="flex items-center justify-end gap-3">
          <span role="status" className="text-sm text-muted-foreground">{dirty ? 'Not saved' : note}</span>
          <Button type="button" disabled={busy} onClick={share}>Share</Button>
        </div>
      )}
      {leaving && <ConfirmDialog title="Leave without saving?" description="What you typed since the last save will be lost."
        confirmLabel="Leave" cancelLabel="Stay" onConfirm={() => { setLeaving(null); router.push(leaving); }} onCancel={() => setLeaving(null)} />}
      {sharing && <ConfirmDialog variant="default" title={`Share their ${view.year} 70-20-10 as final?`}
        description="They can then read it, and it can't be changed." confirmLabel="Share"
        onConfirm={() => { setSharing(false); send(true); }} onCancel={() => setSharing(false)} />}
      {dropping && <ConfirmDialog title={`Keep ${CHOICES[dropping.part].find((c) => c[0] === dropping.choice)![1].toLowerCase()} only?`}
        description={`The ${dropping.lose.map((i) => KIND_LABEL[i.kind].toLowerCase()).join(' and the ')} you've entered will be cleared. This can't be undone.`}
        confirmLabel="Clear" cancelLabel="Keep both"
        onConfirm={() => { apply(dropping.part, dropping.choice); setDropping(null); }} onCancel={() => setDropping(null)} />}
    </section>
  );
}
