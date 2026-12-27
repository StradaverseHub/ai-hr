/**
 * The shared search box (components/ui/combobox.tsx) and a mouse pointer that is NOT moving, in a real engine.
 *
 * When the rows of an open list come to lie under a resting pointer (the list opens there, scrolls, or changes as the
 * search is typed) the browser reports the row under the pointer as if the pointer had moved onto it. The box took that
 * for a choice: the highlight left the row the keyboard had reached, and Enter picked the other one. jsdom has no
 * layout and reports nothing here, so only a real browser can show it.
 *
 * Both ways the app reaches the box are run: the box itself, and ChoiceSelect, which draws it for five choices or more.
 * Names are examples only.
 */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render, waitFor } from '@testing-library/react';
import '../app/globals.css';
import { ChoiceSelect } from '../components/ui/choice-select';
import { Combobox } from '../components/ui/combobox';

const ITEMS = Array.from({ length: 30 }, (_, i) => {
  const no = String(i + 1).padStart(2, '0');
  return { value: `item-${no}`, label: `Pay item ${no}` };
});
/** The row chosen before the list is opened: the keyboard starts from it. */
const CHOSEN = ITEMS[0]!;

function BoxItself() {
  return (
    <Combobox name="item" value={CHOSEN.value} options={ITEMS} clearable={false} placeholder="Choose" searchPlaceholder="Search"
      noResultsLabel="No results" legacySuffix="(old)" />
  );
}
function ThroughChoiceSelect() {
  const [value, setValue] = useState(CHOSEN.value);
  return <ChoiceSelect name="item" value={value} onChange={setValue} options={ITEMS} searchPlaceholder="Search" noResultsLabel="No results" />;
}

const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]')!;
const searchBox = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const row = (label: string) => [...listbox().querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent === label)!;
const posted = () => document.querySelector<HTMLInputElement>('input[name="item"]')!.value;
/** The highlighted row, as a screen reader is told of it. */
const highlighted = () => document.getElementById(searchBox().getAttribute('aria-activedescendant') ?? '')?.textContent;
const label = (no: number) => ITEMS[no - 1]!.label;

/** The browser reports the row that came to lie under the pointer a moment after the rows have moved. */
const reported = () => new Promise((done) => setTimeout(done, 400));

/** Where the pointer is put before anything is open: under the field, where the third or so row will be drawn. */
const BELOW = { x: 80, y: 150 };
const below = () => document.querySelector<HTMLElement>('[data-testid="below"]')!;
/** What the page draws at that place now. */
const underPointer = () => {
  const at = below().getBoundingClientRect();
  return document.elementFromPoint(at.left + BELOW.x, at.top + BELOW.y)?.closest('[role="option"]')?.textContent ?? null;
};

async function mount(Field: () => React.JSX.Element) {
  await page.viewport(1000, 700);
  render(
    <div className="w-80 p-4">
      <Field />
      <div data-testid="below" className="h-96" />
    </div>,
  );
  expect(trigger().textContent).toBe(CHOSEN.label);
}
const restBelow = () => userEvent.hover(below(), { position: BELOW });
/** Opens the list from the keyboard alone, and waits until the search box has the focus. */
async function openByKeyboard() {
  trigger().focus();
  await userEvent.keyboard('{ArrowDown}');
  await waitFor(() => expect(document.activeElement).toBe(searchBox()));
}

afterEach(async () => {
  cleanup();
  await page.viewport(1280, 720);
});

describe.each([
  ['the box itself', BoxItself],
  ['through ChoiceSelect', ThroughChoiceSelect],
] as const)('%s', (_name, Field) => {
  it('a list that opens under a resting pointer keeps the highlight on the chosen row', async () => {
    await mount(Field);
    await restBelow();
    await openByKeyboard();
    await reported();
    expect(underPointer(), 'a row really was drawn under the pointer').toMatch(/^Pay item 0[2-9]$/);
    expect(highlighted()).toBe(CHOSEN.label);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(posted()).toBe('item-02');
    expect(trigger().textContent).toBe(label(2));
  });

  it('Enter picks the row the arrow keys reached, whatever row the list scrolled under a resting pointer', async () => {
    await mount(Field);
    await restBelow();
    await openByKeyboard();
    await reported();
    const before = listbox().scrollTop;
    // From the last row upwards, so the row to be picked does not depend on where the highlight was.
    await userEvent.keyboard(`{End}${'{ArrowUp}'.repeat(5)}`);
    await waitFor(() => expect(listbox().scrollTop).toBeGreaterThan(before));
    await reported();
    expect(underPointer(), 'another row really was drawn under the pointer').toMatch(/^Pay item (?!25)\d\d$/);
    await userEvent.keyboard('{Enter}');
    expect(posted()).toBe('item-25');
    expect(trigger().textContent).toBe(label(25));
  });

  it('a pointer that was moved on the list and then rests does not take the highlight back when the list scrolls', async () => {
    await mount(Field);
    await openByKeyboard();
    for (const no of [2, 4, 3]) await userEvent.hover(row(label(no)));
    await waitFor(() => expect(highlighted()).toBe(label(3)));
    await userEvent.keyboard('{End}');
    await reported();
    expect(highlighted()).toBe(label(30));
    await userEvent.keyboard('{Enter}');
    expect(posted()).toBe('item-30');
  });

  it('typing in the search keeps the highlight on the first match, whatever match is drawn under a resting pointer', async () => {
    await mount(Field);
    await restBelow();
    await openByKeyboard();
    await userEvent.keyboard('item 1');
    await reported();
    expect(underPointer(), 'another match really was drawn under the pointer').toMatch(/^Pay item 1[1-9]$/);
    expect(highlighted()).toBe(label(10));
    await userEvent.keyboard('{Enter}');
    expect(posted()).toBe('item-10');
  });

  it('a pointer that left a short list does not take the highlight when the list grows over it again', async () => {
    await mount(Field);
    await openByKeyboard();
    await userEvent.keyboard('30');
    await waitFor(() => expect(listbox().querySelectorAll('[role="option"]')).toHaveLength(1));
    // Over the one match, then off the list to a place the whole list covers.
    await userEvent.hover(row(label(30)));
    await restBelow();
    expect(underPointer(), 'the short list does not reach the pointer').toBeNull();
    await userEvent.keyboard('{Backspace}{Backspace}');
    await waitFor(() => expect(listbox().querySelectorAll('[role="option"]')).toHaveLength(ITEMS.length));
    await reported();
    expect(underPointer(), 'the whole list does').toMatch(/^Pay item 0[2-9]$/);
    expect(highlighted()).toBe(label(1));
    await userEvent.keyboard('{Enter}');
    expect(posted()).toBe('item-01');
  });

  it('a pointer that really moves highlights the row it is on, also after the arrow keys, and Enter picks that row', async () => {
    await mount(Field);
    await openByKeyboard();
    for (const no of [2, 4]) await userEvent.hover(row(label(no)));
    await waitFor(() => expect(highlighted()).toBe(label(4)));
    await userEvent.hover(row(label(5)));
    await waitFor(() => expect(highlighted()).toBe(label(5)));
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}');
    await waitFor(() => expect(highlighted()).toBe(label(2)));
    await userEvent.hover(row(label(3)));
    await waitFor(() => expect(highlighted()).toBe(label(3)));
    await userEvent.keyboard('{Enter}');
    expect(posted()).toBe('item-03');
  });

  it('a click picks the row it is on, wherever the highlight is', async () => {
    await mount(Field);
    await userEvent.click(trigger());
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    await userEvent.click(row(label(4)));
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(posted()).toBe('item-04');
    expect(trigger().textContent).toBe(label(4));
    expect(document.activeElement).toBe(trigger());
    // And again, now that a row was picked before.
    await userEvent.click(trigger());
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    await userEvent.click(row(label(6)));
    expect(posted()).toBe('item-06');
  });
});
