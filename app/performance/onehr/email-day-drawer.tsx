'use client';
/** One day of the email calendar in the shared drawer. Counts load with the day; an email's people when it is opened. */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchIn } from '@/components/search-in';
import { Button } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { Segmented } from '@/components/ui/segmented';
import { matchesPerson, type PeopleSearchField } from '@/lib/people-search';
import type { DayEmail } from '@/packs/performance/onehr/email-day';
import type { About, DayList, ListedPerson } from '@/packs/performance/onehr/email-day-list';

const fields: readonly PeopleSearchField[] = ['all', 'name', 'eid', 'unit'];
const PAGE = 50;

export type ListState = 'loading' | { list: DayList } | { error: string };

export function EmailDayDrawer({ title, error, emails, lists, names, line, skipControl, onOpenList, onStep, onClose }: {
  title: string;
  error: string;
  /** Undefined while the counts are being worked out. */
  emails: DayEmail[] | undefined;
  lists: Readonly<Record<string, ListState | undefined>>;
  names: Readonly<Record<DayEmail['email'], string>>;
  line: (x: DayEmail) => string;
  skipControl: (x: DayEmail) => ReactNode;
  onOpenList: (x: DayEmail) => void;
  onStep: { previous?: () => void; next?: () => void };
  onClose: () => void;
}) {
  const t = useTranslations('onehr.emailCalendar');
  const [open, setOpen] = useState<readonly string[]>([]);
  const toggle = (x: DayEmail) => {
    setOpen(open.includes(x.email) ? open.filter((e) => e !== x.email) : [...open, x.email]);
  };
  return (
    <Drawer open onOpenChange={(o) => { if (!o) onClose(); }} title={title}
      headerExtra={<div className="flex gap-1">
        <Button type="button" size="sm" variant="outline" aria-label={t('previousDay')} disabled={!onStep.previous} onClick={onStep.previous}>
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <Button type="button" size="sm" variant="outline" aria-label={t('nextDay')} disabled={!onStep.next} onClick={onStep.next}>
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>}>
      <div className="space-y-3 text-sm" aria-live="polite">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!emails ? !error && <p role="status" className="text-muted-foreground">{t('loading')}</p>
          : !emails.length ? <p className="text-muted-foreground">{t('noneThatDay')}</p>
            : <p className="text-xs text-muted-foreground">{t('dayHelp')}</p>}
        {emails?.map((x) => {
          const shown = open.includes(x.email);
          return (
            <section key={x.email} aria-label={names[x.email]} className="space-y-2 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{names[x.email]}</h3>
                  <p className="text-muted-foreground">{line(x)}</p>
                  {x.people !== null && <p>{[t('would', { count: x.people }), t('leftCount', { count: x.left }),
                    x.optedOut ? t('optedOut', { count: x.optedOut }) : null,
                    x.noEmail ? t('noEmail', { count: x.noEmail }) : null].filter(Boolean).join(' · ')}</p>}
                  {x.skip && <p className="break-words text-muted-foreground">{x.skip.reason}</p>}
                  {x.skip?.held && <p className="text-muted-foreground">{t('held')}</p>}
                </div>
                <div className="ml-auto flex justify-end">{skipControl(x)}</div>
              </div>
              <Button type="button" size="sm" variant="ghost" className="h-8 gap-1 px-2" aria-expanded={shown} data-disclosure
                onClick={() => toggle(x)}>
                <ChevronDown className={`size-4 ${shown ? 'rotate-180' : ''}`} aria-hidden />
                {shown ? t('hidePeople') : t('showPeople')}
              </Button>
              {shown && <EmailPeople state={lists[x.email]} onAsk={() => onOpenList(x)} />}
            </section>
          );
        })}
      </div>
    </Drawer>
  );
}

type Row = ListedPerson & { note: string | null };

function EmailPeople({ state, onAsk }: { state: ListState | undefined; onAsk: () => void }) {
  const t = useTranslations('onehr.emailCalendar');
  const ts = useTranslations('onehr.peopleSearch');
  const [search, setSearch] = useState<{ field: PeopleSearchField; query: string }>({ field: 'all', query: '' });
  const [reason, setReason] = useState('all');
  // Asked for on opening, and again if what was shown has been dropped (a day skipped or restored). The asker
  // starts one request however often it is called.
  useEffect(() => { if (!state) onAsk(); });
  if (!state || state === 'loading') return <p role="status" className="text-muted-foreground">{t('listLoading')}</p>;
  if ('error' in state) {
    return <div className="space-y-2">
      <p role="alert" className="text-destructive">{state.error}</p>
      <Button type="button" size="sm" variant="outline" onClick={onAsk}>{t('retry')}</Button>
    </div>;
  }
  const { list } = state;
  if (list.kind === 'none') return <p className="text-muted-foreground">{t('nothingSent')}</p>;
  const matching = (rows: Row[]) => rows.filter((r) => matchesPerson({ name: r.name, code: r.eid, unit: r.unit }, search.query, search.field, fields));
  const about = (a: About | null) => !a ? null : 'tasks' in a ? t('tasks', { count: a.tasks }) : 'step' in a ? t(`step.${a.step}`)
    : 'units' in a ? a.units.join(', ') : 'role' in a ? t(`role.${a.role}`) : a.group;
  const box = <SearchIn fields={fields} label={ts('searchList')} onChange={(field, query) => setSearch({ field, query })} />;

  if (list.kind === 'sent') {
    const rows = list.rows.map((r) => ({ ...r, note: t(`status.${r.status}`) }));
    return <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{t('leftNotKept')}</p>
      {box}
      <People heading={t('queuedHeading', { count: rows.length })} rows={matching(rows)} of={rows.length} />
    </div>;
  }

  const reasons = [...new Set(list.left.map((r) => r.reason))];
  const count = (code: string) => list.left.filter((r) => r.reason === code).length;
  const chosen = reasons.find((r) => r === reason);
  const gets = list.gets.map((r) => ({ ...r, note: about(r.about) }));
  const left = list.left.map((r) => ({ ...r, note: t(`why.${r.reason}`), code: r.reason }));
  return (
    <div className="space-y-2">
      {list.held && <p className="text-muted-foreground">{t(`heldDay.${list.held}`)}</p>}
      {box}
      <People heading={t('getsHeading', { count: gets.length })} rows={matching(gets)} of={gets.length} />
      {!!left.length && <Segmented label={t('reasonFilter')} value={chosen ?? 'all'} onChange={setReason}
        options={[{ value: 'all', label: t('chip', { name: t('allReasons'), count: left.length }) },
          ...reasons.map((r) => ({ value: r as string, label: t('chip', { name: t(`why.${r}`), count: count(r) }) }))]} />}
      <People heading={t('leftHeading', { count: left.length })} of={left.length}
        rows={matching(chosen ? left.filter((r) => r.code === chosen) : left)} />
      {!!list.unnamed && <p className="text-xs text-muted-foreground">{t('unnamed', { count: list.unnamed })}</p>}
    </div>
  );
}

function People({ heading, rows, of }: { heading: string; rows: Row[]; of: number }) {
  const t = useTranslations('onehr.emailCalendar');
  const ts = useTranslations('onehr.peopleSearch');
  const [limit, setLimit] = useState(PAGE);
  return (
    <div className="space-y-1">
      <h4 className="font-medium">{heading}</h4>
      {!of ? <p className="text-muted-foreground">{t('nobody')}</p>
        : !rows.length ? <p role="status" className="text-muted-foreground">{ts('noMatch')}</p> : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {rows.slice(0, limit).map((r) => (
              <li key={r.key} className="px-3 py-2 [overflow-wrap:anywhere]">
                {r.eid && <span className="mr-2 text-muted-foreground">{r.eid}</span>}
                <span className="font-medium">{r.name}</span>
                {(r.unit || r.note) && <p className="text-xs text-muted-foreground">{[r.unit, r.note].filter(Boolean).join(' · ')}</p>}
              </li>
            ))}
          </ul>
        )}
      {rows.length > limit && <Button type="button" size="sm" variant="ghost" onClick={() => setLimit(limit + PAGE * 4)}>
        {t('more', { count: rows.length - limit })}
      </Button>}
    </div>
  );
}
