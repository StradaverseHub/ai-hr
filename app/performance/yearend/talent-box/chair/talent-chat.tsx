'use client';
/** The Executive Chairman's talent chat: the same left panel, bubbles and chips as Ask OneHR. The tables are drawn from what the server
 * worked out; a kept chat brings back its words only, so a table is asked for again. */
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { inputCls } from '@/components/ui';
import { ThinkingIndicator } from '@/components/assistant/thinking-indicator';
import type { ChairRender, ChairState, PersonRow } from '@/packs/performance/onehr/chair-talent-model';
import type { ChairChat, ChairPanel, ChairReply } from '@/packs/performance/onehr/chair-talent-service';
import { askChairTalentAction, hideChairChatAction } from './actions';

type Turn = { question: string; say?: string; render?: ChairRender; failed?: boolean };
const START: ChairState = { listed: [], reading: null, waiting: null };
const BUBBLE = 'rounded-xl bg-muted px-3 py-2 text-sm whitespace-pre-wrap leading-relaxed';
const CHIP = 'min-h-11 rounded-full border border-border px-3 py-2 text-left text-sm hover:bg-muted';

export function ChairTalentChat({ panel }: { panel: ChairPanel }) {
  const t = useTranslations('onehr.chairTalent'), router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLTextAreaElement>(null), bottom = useRef<HTMLDivElement>(null);
  const [turns, setTurns] = useState<Turn[]>([]), [question, setQuestion] = useState(''), [chatId, setChatId] = useState<string | null>(null);
  const [state, setState] = useState<ChairState>(START), [quick, setQuick] = useState<string[]>(panel.chips), [old, setOld] = useState(false);
  const [asking, setAsking] = useState<string | null>(null), [pending, start] = useTransition();
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [turns]);

  function fresh() { setTurns([]); setChatId(null); setState(START); setQuick(panel.chips); setOld(false); }
  function open(chat: ChairChat) {
    const list: Turn[] = [];
    for (const m of chat.messages) if (m.role === 'user') list.push({ question: m.text }); else if (list.length) list[list.length - 1]!.say = m.text;
    setTurns(list); setChatId(chat.id); setState(START); setQuick([]); setOld(false);
  }
  function send(raw: string) {
    const message = raw.trim();
    if (!message || pending) return;
    setQuestion(''); setQuick([]); setTurns((list) => [...list, { question: message }]);
    start(async () => {
      let reply: ChairReply | null = null;
      try { reply = await askChairTalentAction({ message, chatId, state }); } catch { /* shown as a failed turn below */ }
      setTurns((list) => list.map((turn, i) => (i !== list.length - 1 ? turn : reply ? { ...turn, say: reply.say, render: reply.render } : { ...turn, failed: true })));
      if (reply) { setChatId(reply.chatId); setState(reply.state); setQuick(reply.quick); }
      input.current?.focus();
    });
  }
  function remove(id: string) {
    start(async () => {
      try { await hideChairChatAction(id); } catch { /* the list is read again and shows what stands */ }
      setAsking(null);
      if (id === chatId) fresh();
      router.refresh();
    });
  }
  return <>
    <div className="mt-4 flex justify-end"><Button type="button" onClick={() => dialog.current?.showModal()}>{t('open')}</Button></div>
    <dialog ref={dialog} aria-label={t('title')} onClose={() => router.refresh()} className="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-dvh w-full max-w-lg border-r border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/30">
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="min-w-0"><h2 className="font-semibold">{t('title')}</h2><p className="text-xs text-muted-foreground">{t('tagline')}</p></div>
          <div className="flex items-center">
            {turns.length ? <button type="button" disabled={pending} onClick={fresh} className="min-h-11 px-3 text-sm hover:bg-muted">{t('newChat')}</button> : null}
            {panel.chats.length ? <button type="button" aria-expanded={old} onClick={() => setOld(!old)} className="min-h-11 px-3 text-sm hover:bg-muted">{t('past')}</button> : null}
            <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 px-3 text-sm hover:bg-muted">{t('close')}</button>
          </div>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {old ? <ul className="space-y-2">{panel.chats.map((chat) => <li key={chat.id} className="rounded-md border border-border p-3 text-sm">
            <button type="button" disabled={pending} onClick={() => open(chat)} className="block w-full text-left"><span className="line-clamp-2">{chat.messages[0]?.text}</span>
              <span className="text-xs text-muted-foreground">{new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(chat.at))}</span></button>
            {asking === chat.id ? <p role="status" className="mt-2">{t('removeAsk')}</p> : null}
            <div className="mt-2 flex justify-end gap-2">{asking === chat.id ? <>
              <Button type="button" variant="outline" size="sm" onClick={() => setAsking(null)}>{t('keep')}</Button>
              <ActionButton type="button" aria-busy={pending} disabled={pending} onClick={() => remove(chat.id)} className="min-h-9 rounded-md bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50">{t('remove')}</ActionButton>
            </> : <Button type="button" variant="outline" size="sm" onClick={() => setAsking(chat.id)}>{t('remove')}</Button>}</div>
          </li>)}</ul> : null}
          <p className={BUBBLE}>{t('greeting')}</p>
          <div role="log" aria-live="polite" aria-label={t('title')} className="space-y-4">
            {turns.map((turn, i) => <section key={i} className="space-y-3">
              <p className="ml-8 rounded-xl border border-border px-3 py-2 text-sm">{turn.question}</p>
              {turn.failed ? <p role="alert" className="text-sm text-destructive">{t('failed')}</p> : turn.say ? <><p className={BUBBLE}>{turn.say}</p>
                {turn.render ? <Drawn render={turn.render} last={i === turns.length - 1 && !pending} onAsk={send} /> : null}</> : <ThinkingIndicator label={t('thinking')} />}
            </section>)}
            <div ref={bottom} />
          </div>
          {quick.length && !pending ? <div className="flex flex-wrap gap-2">{quick.map((q) => <button key={q} type="button" onClick={() => send(q)} className={CHIP}>{q}</button>)}</div> : null}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); send(question); }} className="space-y-2 border-t border-border p-4">
          <label htmlFor="chair-talent-question" className="sr-only">{t('placeholder')}</label>
          <textarea ref={input} id="chair-talent-question" value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={600} rows={2} placeholder={t('placeholder')} className={`${inputCls} resize-none`} disabled={pending} />
          <p className="text-xs text-muted-foreground">{t('foot')}</p>
          <div className="flex justify-end"><ActionButton aria-busy={pending} disabled={pending || !question.trim()} className="min-h-11 rounded-md bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50">{t('send')}</ActionButton></div>
        </form>
      </div>
    </dialog>
  </>;
}

const CARD = 'rounded-md border border-border p-3 text-sm';
function Gaps({ gaps, more }: { gaps: string[]; more: number }) {
  const t = useTranslations('onehr.chairTalent');
  return gaps.length ? <p className="text-xs text-muted-foreground">{t('gaps', { skills: gaps.join(', '), more })}</p> : null;
}
function Who({ p }: { p: PersonRow }) {
  const t = useTranslations('onehr.chairTalent');
  return <>
    <p className="flex flex-wrap items-center gap-2 font-medium">{p.name}{p.key ? <span className="rounded-full border border-border px-2 text-xs">{t('key')}</span> : null}{p.incumbent ? <span className="rounded-full border border-border px-2 text-xs">{t('incumbent')}</span> : null}</p>
    <p>{[p.title, `JG ${p.grade}`].filter(Boolean).join(' · ')}</p>
    <p className="text-xs text-muted-foreground">{[p.unit, p.group, p.yearsWord, p.talent].filter(Boolean).join(' · ')}</p>
  </>;
}
function Drawn({ render, last, onAsk }: { render: ChairRender; last: boolean; onAsk: (q: string) => void }) {
  const t = useTranslations('onehr.chairTalent');
  if (render.type === 'link') return <div className={`${CARD} flex items-center justify-between gap-3`}><span>{render.label}</span><Button asChild><Link href={render.href}>{t('openLink')}</Link></Button></div>;
  if (render.type === 'shortlist') return <div className={CARD}>
    <p className="font-medium">{render.title}</p>
    {render.rows.length ? <ol className="mt-2 divide-y divide-border">{render.rows.map((p) => <li key={p.id} className="py-2"><Who p={p} />{render.hasMatch && p.match ? <p className="text-sm">{p.match}</p> : null}<Gaps gaps={p.gaps} more={p.gapsMore} /></li>)}</ol> : null}
    {render.note ? <p className="mt-2 text-xs text-muted-foreground">{render.note}</p> : null}
  </div>;
  if (render.type === 'keyPeople') return <div className={CARD}>
    <p className="text-xs text-muted-foreground">{render.rule}</p>
    <ol className="mt-2 divide-y divide-border">{render.rows.map((p) => <li key={p.id} className="py-2"><Who p={p} /><p className="text-sm">{p.why}</p>
      <p className={`text-sm ${p.uncovered ? 'text-destructive' : ''}`}>{t('cover', { who: p.cover })}</p></li>)}</ol>
  </div>;
  if (render.type === 'compare') return <div className={`${CARD} overflow-x-auto`}><table className="w-full text-left text-sm">
    <thead><tr><th scope="col" className="sr-only">{t('title')}</th>{render.names.map((n, i) => <th key={i} scope="col" className="p-1 align-top font-medium">{n}</th>)}</tr></thead>
    <tbody>{render.rows.map((r) => <tr key={r.label} className="border-t border-border"><th scope="row" className="p-1 align-top font-normal text-muted-foreground">{r.label}</th>{r.values.map((v, i) => <td key={i} className="p-1 align-top">{v}</td>)}</tr>)}</tbody>
  </table></div>;
  if (render.type === 'role') { const r = render.reading; return <div className={CARD}>
    <p className="font-medium">{r.title}</p>
    <p>{r.gradeMax === null ? t('gradeFrom', { grade: r.gradeMin }) : t('gradeRange', { from: r.gradeMin, to: r.gradeMax })}</p>
    <div className="mt-2 flex flex-wrap gap-2">{r.skills.map((s) => <span key={s} className="rounded-full border border-border px-2 py-0.5 text-xs">{s}</span>)}{r.newSkills.map((s) => <span key={s} className="rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground">{s}</span>)}</div>
    {r.newSkills.length ? <p className="mt-2 text-xs text-muted-foreground">{t('newSkills')}</p> : null}
    {last ? <div className="mt-3 flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onAsk('Change the skills')}>{t('changeSkills')}</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => onAsk('Change the grade')}>{t('changeGrade')}</Button>
      <Button type="button" size="sm" onClick={() => onAsk('Yes, find people')}>{t('findPeople')}</Button>
    </div> : null}
  </div>; }
  const p = render.person;
  const facts: [string, string][] = [['manager', p.manager || t('say.notOnRecord')], ['promotion', t('noPromotion')], ['jobProfile', p.jobProfile || t('say.noneOnRecord')],
    ['yearEnds', p.history.map((h) => [`${h.year} ${h.status}`, h.performance, h.potential, h.imported ? t('fact.imported') : ''].filter(Boolean).join(' · ')).join('\n') || t('say.noRecord')]];
  return <div className={CARD}>
    <Who p={p} />
    {p.keyWhy ? <p className="mt-1 text-sm">{p.keyWhy}</p> : null}
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{t(`fact.${k}` as never)}</dt><dd className="whitespace-pre-line">{v}</dd></div>)}</dl>
    {p.nextRoles.length ? <><p className="mt-3 font-medium">{t('nextRoles')}</p><ul className="divide-y divide-border">{p.nextRoles.map((r, i) => <li key={i} className="py-2"><p>{[r.title, r.grade ? `JG ${r.grade}` : ''].filter(Boolean).join(' · ')}</p>{r.match ? <p>{r.match}</p> : null}<Gaps gaps={r.gaps} more={r.gapsMore} /></li>)}</ul></> : null}
    <p className="mt-3 text-xs text-muted-foreground">{t('neverShown')}</p>
  </div>;
}
