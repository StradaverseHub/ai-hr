'use client';
/**
 * df384f3d — THE REASON SETTING of a leave type, on Application Rules > Application Fields: Required, Optional or Not shown,
 * and for Required the reasons employees can choose, ticked from Settings > Leave Reasons.
 *
 * IT CAN ONLY CHOOSE. Reasons are added, renamed and switched off on Leave Reasons; nothing here does any of it. The card posts
 * the setting and, while it is Required, the whole list of ticked reasons; the service checks both again under the leave
 * configuration lock (core/leave-type-reasons.ts). What the setting means on the application form is lib/leave-reason-choice.ts.
 *
 * The ticks stay in the card while HR looks at another setting, and stay stored when Optional or Not shown is saved.
 *
 * NOTHING MOVES WHILE HR TICKS. The tags stand above the search box, so their room is there from the start: as tall as the
 * tags of every reason would be, up to two rows, after which they scroll. The list opens over the page, and the message under
 * the box takes the place of the count.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown, X } from 'lucide-react';
import { inputCls } from '@/components/ui';
import { useFitToView } from '@/components/ui/fit-to-view';
import type { LeaveTypeReasonOption } from '@/core/leave-type-reasons';
import { LEAVE_REASON_SETTINGS, leaveReasonChoiceRefusal, type LeaveReasonSetting } from '@/lib/leave-reason-choice';
import { cn } from '@/lib/utils';

/** What is stored for the leave type: the setting, and every reason of the account with whether it is ticked. */
export type LeaveReasonSettingData = { setting: LeaveReasonSetting; options: readonly LeaveTypeReasonOption[] };

export type LeaveReasonSettingState = {
  stored: LeaveReasonSettingData;
  setting: LeaveReasonSetting;
  choose: (setting: LeaveReasonSetting) => void;
  ticked: readonly LeaveTypeReasonOption[];
  toggle: (id: string) => void;
  problem: 'chooseOne' | 'noneToChoose' | null;
  /** The id of the search box, where a refused choice is put right. */
  searchId: string;
  /** The card's own check when the tab is saved (tab-save.tsx `check`). */
  check: (changed: boolean) => string | null;
};

/** The setting as HR has it on the screen. Held by the card's form, which asks `check` before it is saved. */
export function useLeaveReasonSetting(stored: LeaveReasonSettingData): LeaveReasonSettingState {
  const searchId = useId();
  const [setting, setSetting] = useState(stored.setting);
  const [tickedIds, setTickedIds] = useState<readonly string[]>(() => stored.options.filter((option) => option.ticked).map((option) => option.id));
  const [problem, setProblem] = useState<LeaveReasonSettingState['problem']>(null);
  const ticked = stored.options.filter((option) => tickedIds.includes(option.id));
  return {
    stored,
    setting,
    choose: (next) => {
      setSetting(next);
      setProblem(null);
    },
    ticked,
    toggle: (id) => {
      setTickedIds((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));
      setProblem(null);
    },
    problem,
    searchId,
    check: (changed) => {
      const refusal = !changed ? null : leaveReasonChoiceRefusal({
        before: stored.setting,
        after: setting,
        ticksChange: stored.options.some((option) => option.ticked !== tickedIds.includes(option.id)),
        ticked,
        anyActive: stored.options.some((option) => option.active),
      });
      setProblem(refusal);
      return refusal ? searchId : null;
    },
  };
}

export function LeaveReasonSettingField({ state, reasonsHref }: { state: LeaveReasonSettingState; reasonsHref: string }) {
  const t = useTranslations('admin.leaveTypeReason');
  const tRules = useTranslations('admin.leaveConfigTypes.step1Rules');
  const hintId = useId();
  const labels: Record<LeaveReasonSetting, string> = { required: tRules('required'), optional: tRules('optional'), hidden: t('notShown') };
  return (
    <div data-testid="leave-reason-setting" className="space-y-2">
      <fieldset className="space-y-1" aria-describedby={state.setting === 'required' ? undefined : hintId}>
        <legend className="text-xs font-medium text-foreground">{tRules('reasonLabel')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {LEAVE_REASON_SETTINGS.map((setting) => (
            <label key={setting} className="flex items-center gap-1.5 text-xs text-foreground">
              <input
                type="radio"
                name="leaveReasonSetting"
                value={setting}
                checked={state.setting === setting}
                onChange={() => state.choose(setting)}
                className="size-3.5 border-border"
              />
              {labels[setting]}
            </label>
          ))}
        </div>
      </fieldset>
      {state.setting === 'required' ? (
        <ReasonPicker state={state} reasonsHref={reasonsHref} />
      ) : (
        <p id={hintId} data-testid="leave-reason-hint" className="text-xs text-muted-foreground">
          {t(state.setting === 'optional' ? 'optionalHint' : 'hiddenHint')}
        </p>
      )}
    </div>
  );
}

// Two rows of tags: 20 px each, or 48 px where a finger has to press the cross (app/globals.css gives every button 44 px).
const TAGS = 'flex max-h-12 flex-wrap content-start gap-1.5 max-sm:max-h-26 pointer-coarse:max-h-26';
const TAG = 'inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-xs font-medium text-primary';
const TAG_BUTTON = 'grid size-4 shrink-0 place-items-center rounded-full';

/** The searchable list of reasons: the ticked ones as tags, and a box that searches the active ones and opens their list. */
function ReasonPicker({ state, reasonsHref }: { state: LeaveReasonSettingState; reasonsHref: string }) {
  const t = useTranslations('admin.leaveTypeReason');
  const tNav = useTranslations('nav');
  const { stored, ticked, toggle, problem, searchId } = state;
  const listId = useId();
  const statusId = useId();
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);

  const choices = stored.options.filter((option) => option.active);
  const search = query.trim().toLocaleLowerCase();
  const shown = search ? choices.filter((option) => option.name.toLocaleLowerCase().includes(search)) : choices;
  const active = shown.find((option) => option.id === activeId) ?? null;
  const isTicked = (id: string) => ticked.some((option) => option.id === id);
  const rowId = (id: string) => `${listId}-${id}`;
  useFitToView(open, panel, shown.length);

  const close = () => {
    setOpen(false);
    setQuery('');
    setActiveId(null);
  };
  const activate = (option: LeaveTypeReasonOption | undefined) => {
    setActiveId(option?.id ?? null);
    if (option) document.getElementById(rowId(option.id))?.scrollIntoView?.({ block: 'nearest' });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (shown.length === 0) return;
      const at = active ? shown.indexOf(active) : -1;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activate(shown[at < 0 ? (step > 0 ? 0 : shown.length - 1) : (at + step + shown.length) % shown.length]);
    } else if (event.key === 'Enter') {
      // Ticks the reason the keyboard is on; it never saves the page from here.
      event.preventDefault();
      if (!open) setOpen(true);
      else if (active) toggle(active.id);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  // A tag taken away hands the focus to the one beside it. After the last, the keyboard goes on in the search box; a finger
  // does not, which would open the phone's own keyboard.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    const button = next ? root.current?.querySelector<HTMLElement>(`[data-remove-reason="${next}"]`) : null;
    (button ?? box.current)?.focus({ preventScroll: true });
  }, [ticked.length]);

  const screen = {
    place: tNav('leaveReasons'),
    link: (chunks: ReactNode) => (
      <Link href={reasonsHref} className="font-medium text-primary underline-offset-4 hover:underline">
        {chunks}
      </Link>
    ),
  };
  const chosen = ticked.filter((option) => option.active).length;
  // A type that was Required before any reason could be ticked: its applicants see the whole list until some are.
  const allUntilChosen = stored.setting === 'required' && chosen === 0 && !stored.options.some((option) => option.active && option.ticked);

  return (
    <div
      ref={root}
      data-testid="leave-reason-picker"
      className="max-w-xl space-y-1.5"
    >
      <label htmlFor={searchId} className="block text-xs font-medium text-foreground">
        {t('choices')}
      </label>
      <input type="hidden" name="leaveTypeReasonIds" value={ticked.map((option) => option.id).join(',')} />
      {stored.options.length > 0 ? (
        <div className="grid grid-cols-[minmax(0,1fr)] *:col-start-1 *:row-start-1">
          {/* The room of the tags, drawn unseen and unread. */}
          <div aria-hidden className={cn(TAGS, 'invisible overflow-hidden')}>
            {stored.options.filter((option) => option.active || option.ticked).map((option) => (
              <span key={option.id} className={TAG}>
                <span data-room={option.active ? option.name : `${option.name} · ${t('inactive')}`} className="min-w-0 break-words before:content-[attr(data-room)]" />
                <button type="button" tabIndex={-1} disabled className={TAG_BUTTON} />
              </span>
            ))}
          </div>
          <ul data-testid="leave-reason-tags" className={cn(TAGS, 'overflow-y-auto')}>
            {ticked.map((option, index) => (
              <li key={option.id} className={cn(TAG, !option.active && 'bg-muted text-muted-foreground')}>
                <span className="min-w-0 break-words">{option.active ? option.name : `${option.name} · ${t('inactive')}`}</span>
                <button
                  type="button"
                  data-remove-reason={option.id}
                  aria-label={t('remove', { name: option.name })}
                  title={t('remove', { name: option.name })}
                  onClick={(event) => {
                    focusNext.current = ticked[index + 1]?.id ?? ticked[index - 1]?.id ?? (event.detail === 0 ? '' : null);
                    toggle(option.id);
                  }}
                  className={cn(TAG_BUTTON, 'transition-colors hover:bg-primary/20 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring')}
                >
                  <X aria-hidden className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div
        className="relative"
        onBlur={(event) => {
          if (open && !event.currentTarget.contains(event.relatedTarget)) close();
        }}
      >
        {/* No name: what is typed here is a search and is never posted. */}
        <input
          ref={box}
          id={searchId}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && active ? rowId(active.id) : undefined}
          aria-invalid={problem ? true : undefined}
          aria-describedby={statusId}
          value={query}
          placeholder={t('search')}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            const typed = event.target.value;
            const first = choices.find((option) => option.name.toLocaleLowerCase().includes(typed.trim().toLocaleLowerCase()));
            setQuery(typed);
            setOpen(true);
            // Enter then ticks the first match.
            setActiveId(typed.trim() ? (first?.id ?? null) : null);
          }}
          onKeyDown={onKeyDown}
          className={cn(inputCls, 'pr-9', problem && 'border-destructive')}
        />
        <ChevronDown aria-hidden className="pointer-events-none absolute inset-y-0 right-3 my-auto size-4 text-muted-foreground" />
        {open ? (
          <div
            ref={panel}
            tabIndex={-1}
            className="absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none"
          >
            <div id={listId} role="listbox" aria-multiselectable="true" aria-label={t('choices')}>
              {shown.map((option) => (
                <div
                  key={option.id}
                  id={rowId(option.id)}
                  role="option"
                  aria-selected={isTicked(option.id)}
                  // The focus stays in the search box, so HR can go on typing.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setActiveId(option.id);
                    toggle(option.id);
                  }}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted max-sm:min-h-11 pointer-coarse:min-h-11',
                    isTicked(option.id) && 'bg-primary/5',
                    active?.id === option.id && 'bg-muted outline-2 -outline-offset-2 outline-ring',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-4 shrink-0 place-items-center rounded border',
                      isTicked(option.id) ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card',
                    )}
                  >
                    {isTicked(option.id) ? <Check className="size-3" /> : null}
                  </span>
                  <span className="min-w-0 break-words">{option.name}</span>
                </div>
              ))}
            </div>
            {shown.length === 0 ? (
              <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
                {choices.length === 0 ? t('noneActive') : t('noMatch')}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <div id={statusId} data-testid="leave-reason-status" className="grid grid-cols-[minmax(0,1fr)] text-xs *:col-start-1 *:row-start-1">
        {choices.length === 0 ? (
          <p role={problem ? 'alert' : undefined} className={problem ? 'text-destructive' : 'text-muted-foreground'}>
            {t.rich('noneToChoose', screen)}
          </p>
        ) : (
          <>
            <p aria-live="polite" className={cn('text-muted-foreground', problem && 'invisible')}>
              {t.rich('count', { chosen, total: choices.length, ...screen })}
              {allUntilChosen ? ` ${t('allUntilChosen')}` : null}
            </p>
            {problem ? (
              <p role="alert" className="text-destructive">
                {t('refused.chooseOne')}
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
