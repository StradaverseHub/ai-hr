/**
 * Board 10581fd1 — the document of test/leave-type-back-10581fd1.browser.test.tsx: the list of leave types, and a leave type with one
 * field on each of two steps. The guard, its question and the listener before the router are the application's own. Fictional.
 */
import { useCallback, useRef, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { LeaveTypeUnsavedGuard } from '../../components/leave-type-unsaved-guard';
import { useLeaveTypeSave, useReportLeaveTypeUnsaved } from '../../components/leave-type-unsaved';
import { holdBack, listenBeforeTheRouter } from '../../lib/back-gate';
import { LEAVE_TYPE_HREF, LEAVE_TYPE_PARAM, leaveTypeScreenHref, leaveTypeViewFrom, LEAVE_VIEW_PARAM } from '../../lib/leave-configuration-tabs';
import en from '../../messages/en.json';
import { answers, startRouter, usePathname, useRouter, useSearchParams, writeEntry } from './leave-back-router';

const LEAVE_ID = '10581fd1-0000-4000-8000-000000000001';
/** What a test may set or call from outside. */
const hand = {
  answers,
  /** So many milliseconds until what was typed is drawn. */
  drawsAfter: 0,
  /** The router writes the entry the browser is on as soon as the screen has heard of the next Back. */
  writesAtBack: () => {
    const letGo = holdBack(() => {
      letGo();
      writeEntry();
    });
  },
};
Object.assign(window, { hand });

function Link({ href, children }: { href: string; children: string }) {
  const router = useRouter();
  const go = (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    router.push(href);
  };
  return <a href={href} onClick={go}>{children}</a>;
}

function LeaveType({ step }: { step: string }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const saved = useRef<Record<string, string>>({});
  const fields = useCallback(() => [...(box.current?.querySelectorAll('input') ?? [])], []);
  const count = useCallback(() => fields().filter((field) => field.value !== (saved.current[field.name] ?? '')).length, [fields]);
  const [changed, setChanged] = useState(0);
  useReportLeaveTypeUnsaved('cards', changed, count);
  const save = useCallback(async () => {
    saved.current = Object.fromEntries(fields().map((field) => [field.name, field.value]));
    setChanged(0);
    router.refresh();
    return true;
  }, [fields, router]);
  useLeaveTypeSave(save, 'Leave Policy');
  const typed = () => {
    if (hand.drawsAfter) setTimeout(() => setChanged(count()), hand.drawsAfter);
    else setChanged(count());
  };
  const discard = () => {
    for (const field of fields()) field.value = saved.current[field.name] ?? '';
    setChanged(0);
  };
  return (
    <div ref={box} onInput={typed}>
      <button onClick={() => void save()}>Save now</button>
      <button onClick={discard}>Discard</button>
      {['type', 'policy'].map((name) => (
        <p key={name} hidden={step !== name}>
          <input name={name} aria-label={name} />
        </p>
      ))}
    </div>
  );
}

function App() {
  const path = usePathname();
  const params = useSearchParams();
  const id = params.get(LEAVE_TYPE_PARAM);
  const step = leaveTypeViewFrom(params.get(LEAVE_VIEW_PARAM));
  const list = path === LEAVE_TYPE_HREF && !id;
  return (
    <>
      <nav>
        <Link href={LEAVE_TYPE_HREF}>List</Link> <Link href={leaveTypeScreenHref(LEAVE_ID)}>Type</Link> <Link href={leaveTypeScreenHref(LEAVE_ID, 'policy')}>Policy</Link>{' '}
        <Link href="/admin/fictional">Other</Link>{' '}
        {/* As a click on a page that is still loading: the router is not there yet, and the browser opens a new document. */}
        <a href={leaveTypeScreenHref(LEAVE_ID)}>Type at once</a> <a href="/admin/fictional">Other at once</a>
      </nav>
      <main data-drawn={list ? 'list' : id ? step : 'other'}>
        {id ? (
          <LeaveTypeUnsavedGuard key={id} name="Fictional Leave">
            <LeaveType step={step} />
          </LeaveTypeUnsavedGuard>
        ) : null}
      </main>
    </>
  );
}

listenBeforeTheRouter();
startRouter();
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
    <App />
  </NextIntlClientProvider>,
);
