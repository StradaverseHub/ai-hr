'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { TitleWithNote, type LongHelp } from './policy-box';

/**
 * acf8325b — SETTINGS THAT ARE SHOWN ONLY WHEN A CHOICE NEEDS THEM, one drawing for every section of Application Rules that has
 * some: the choice, and right under it the settings that belong to it, along one line at the left.
 *
 * OFF, THEY STAY IN THE PAGE, `hidden` and `disabled`. What HR typed is there again when the choice is switched back; and a disabled
 * field posts nothing and is asked nothing, so a hidden setting can neither be saved nor stop a save. What the server does with
 * a setting that is not posted is its own rule (app/admin/actions.ts); a card that must post something in its place says so.
 *
 * There is no animation. The choice is above its settings, so opening them moves only what is below it.
 */
export function DependentSettings({
  id,
  shown,
  labelledBy,
  children,
}: {
  id: string;
  shown: boolean;
  /** The id of the name of these settings: the title of their section, or a heading inside. */
  labelledBy: string;
  children: ReactNode;
}) {
  return (
    <fieldset
      id={id}
      hidden={!shown}
      disabled={!shown}
      aria-labelledby={labelledBy}
      data-dependent-settings={shown ? 'shown' : 'hidden'}
      className="min-w-0 space-y-3 border-l-2 border-border pl-4"
    >
      {children}
    </fieldset>
  );
}

/**
 * A choice, as stored until HR makes another one. When what is stored changes under an open page (a save, or another administrator),
 * the choice follows it, unless HR has made another one here and not saved it. So the page never shows, or saves, "off" for a setting
 * that somebody has switched on meanwhile. `followed` counts how often it did: the `key` of a field that keeps its own text.
 */
export function useStoredChoice<T extends string | boolean>(stored: T): [value: T, choose: (value: T) => void, followed: number] {
  const [choice, setChoice] = useState({ stored, value: stored, followed: 0 });
  if (choice.stored !== stored) {
    setChoice(choice.value === choice.stored ? { stored, value: stored, followed: choice.followed + 1 } : { ...choice, stored });
  }
  return [choice.value, (value) => setChoice((now) => ({ ...now, value })), choice.followed];
}

/**
 * How often a hidden part has been drawn afresh, for its `key`. It is, when what is stored changed while it was hidden: after a
 * save the settings under a choice that is off are the stored ones, not what was typed before. While they are shown nothing is
 * drawn afresh, so nobody loses what they are typing.
 */
export function useDrawnAfresh(stored: string, shown: boolean): number {
  const [drawn, setDrawn] = useState({ stored, times: 0 });
  if (drawn.stored !== stored) setDrawn({ stored, times: shown ? drawn.times : drawn.times + 1 });
  return drawn.times;
}

/** One setting of a card, with a line between it and the one above. */
export const SETTING_CLS = 'flex min-w-0 flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0';
/** The fields under a choice: beside each other where each has room for its words, else one below the other. */
export const SETTING_FIELDS_CLS = 'grid gap-x-4 gap-y-3 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]';
/** A tick with its words. */
export const TICK_ROW_CLS = 'flex min-w-0 items-start gap-2 text-sm text-foreground max-sm:items-center pointer-coarse:items-center';
export const TICK_CLS = 'mt-0.5 size-4 shrink-0 rounded border-border max-sm:mt-0 pointer-coarse:mt-0';

/** A field under a choice, with its name above it. Fields beside each other stand level, also when one name takes two lines. */
export function SettingField({ id, label, more, children }: { id: string; label: string; more?: LongHelp; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-end gap-1">
      <TitleWithNote title={label} more={more} htmlFor={id} />
      {children}
    </div>
  );
}

/**
 * The main choice of a setting: its possible values side by side, the chosen one in bold.
 *
 * `name`: the field it is posted as. Without one the choice belongs to the page alone: the radios are part of no form (`form=""`),
 * and what is stored follows from the settings under it.
 */
export function ChoiceRow<V extends string>({
  labelledBy,
  describedBy,
  name,
  value,
  options,
  opens,
  onChoose,
}: {
  labelledBy: string;
  describedBy?: string;
  name?: string;
  value: V;
  options: readonly { value: V; label: string }[];
  /** The value that shows the settings under the choice, and the id of those settings. */
  opens?: { by: V; id: string };
  onChoose: (value: V) => void;
}) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} aria-describedby={describedBy} className="flex flex-wrap gap-x-5 gap-y-1">
      {options.map((option) => (
        <label key={option.value} className="flex min-w-0 items-center gap-2 text-sm text-foreground max-sm:min-h-11 pointer-coarse:min-h-11">
          <input
            type="radio"
            {...(name ? { name } : { name: `${labelledBy}-choice`, form: '' })}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChoose(option.value)}
            aria-controls={opens?.by === option.value ? opens.id : undefined}
            className="size-4 shrink-0 border-border"
          />
          <Weighted strong={value === option.value}>{option.label}</Weighted>
        </label>
      ))}
    </div>
  );
}

/** Words that are bold while they are the chosen ones. Their bold copy holds the room, unseen and unread, so choosing makes no line
 *  longer and moves nothing beside them. */
export function Weighted({ strong, children }: { strong: boolean; children: string }) {
  return (
    <span data-room={children} className="grid min-w-0 *:col-start-1 *:row-start-1 before:invisible before:col-start-1 before:row-start-1 before:font-semibold before:content-[attr(data-room)]">
      <span className={cn(strong && 'font-semibold')}>{children}</span>
    </span>
  );
}

/**
 * Keeps the choice HR made where it is on the screen when settings close under it. Near the end of the page the page then becomes
 * shorter than where it stands, and the browser would pull everything down. The room that is missing is kept below the cards,
 * and goes as soon as it is off the screen.
 */
export function HoldStill({ children }: { children: ReactNode }) {
  const room = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = (event: Event) => {
      const scroller = event.target instanceof Document ? event.target.scrollingElement : event.target;
      if (room.current && scroller instanceof Element && scroller.contains(room.current)) giveBack(scroller, room.current);
    };
    // A scroll event does not bubble; it is heard on its way down.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  const hold = (control: Element) => {
    const stood: [Element, number][] = [];
    for (let el = control.parentElement; el; el = el.parentElement) if (el.scrollTop > 0) stood.push([el, el.scrollTop]);
    if (stood.length === 0) return;
    // After React has drawn the change, and before the browser paints it.
    requestAnimationFrame(() => {
      const below = room.current;
      if (!below) return;
      for (const [scroller, top] of stood) {
        const missing = Math.ceil(top - scroller.scrollTop);
        if (missing > 0) {
          below.style.height = `${below.offsetHeight + missing}px`;
          scroller.scrollTop = top;
        } else giveBack(scroller, below);
      }
    });
  };

  return (
    <div onChangeCapture={(event) => hold(event.target as Element)}>
      {children}
      <div ref={room} aria-hidden data-testid="application-rules-room" />
    </div>
  );
}

/** Takes away what of the room is below the screen, so nothing on the screen moves. */
function giveBack(scroller: Element, room: HTMLElement) {
  if (room.offsetHeight === 0) return;
  const unseen = Math.max(0, Math.floor(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop));
  const left = room.offsetHeight - unseen;
  room.style.height = left > 0 ? `${left}px` : '';
}
