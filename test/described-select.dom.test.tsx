/**
 * 2e1666ba rev 4 — components/ui/described-select.tsx, the ONE dropdown whose options carry their own descriptions
 * (Leave Cycle, Earning Method and both Credit on fields). What the reporter approved, as behaviour:
 *   · every option's description is inside the list, under its name, never cut off;
 *   · options that cannot be chosen are greyed out, and cannot be picked by mouse or keyboard. 2bea4d8e: one that says why shows
 *     the reason in place of its description, and is reached by the keyboard and the pointer, so the reason is read out;
 *   · the chosen option is ticked, and its description shows under the closed field;
 *   · it posts like a native select (a hidden input under `name`), and `required` refuses a blank form.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { DescribedSelect, type DescribedSelectOption } from '../components/ui/described-select';
import { ENTER_OWNER_SELECTOR } from '../lib/tab-save-dom';

afterEach(cleanup);

const OPTIONS: DescribedSelectOption[] = [
  { value: 'c2c', label: 'Calendar Year', description: '1 January to 31 December.' },
  { value: 'a2a', label: 'Anniversary Year', description: 'From the joining date to the day before the next anniversary.' },
  { value: 'a2c', label: 'Anniversary to Calendar', description: 'From the joining date to 31 December.', disabled: true },
  { value: 'event', label: 'Event / Lifetime Quota', description: 'Days per event.' },
];

function Harness({
  initial = '',
  required = false,
  noName = false,
  onChange,
  showChosenDescription,
}: {
  initial?: string;
  required?: boolean;
  noName?: boolean;
  onChange?: (v: string) => void;
  showChosenDescription?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form data-testid="form">
      <DescribedSelect
        label="Leave cycle"
        name={noName ? undefined : 'cycle'}
        value={value}
        options={OPTIONS}
        placeholder="Choose a leave cycle"
        required={required}
        testId="field"
        showChosenDescription={showChosenDescription}
        onValueChange={(v) => {
          onChange?.(v);
          setValue(v);
        }}
      />
      <button type="button">elsewhere</button>
    </form>
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Leave cycle' });
const posted = () => new FormData(screen.getByTestId('form') as HTMLFormElement).get('cycle');
const rows = () => within(screen.getByRole('listbox')).getAllByRole('option');
const active = () => {
  const id = trigger().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id)?.getAttribute('data-value') : null;
};

describe('closed', () => {
  it('names itself from its caption, shows the placeholder, and posts the value under its name', () => {
    render(<Harness />);
    expect(trigger()).toHaveTextContent('Choose a leave cycle');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(trigger()).toHaveAttribute('aria-haspopup', 'listbox');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(posted()).toBe('');
  });

  it('shows the chosen option and its description under the field', () => {
    render(<Harness initial="a2a" />);
    expect(trigger()).toHaveTextContent('Anniversary Year');
    const help = screen.getByTestId('field').querySelector('[data-described-select-help]');
    expect(help?.textContent).toBe('From the joining date to the day before the next anniversary.');
    expect(trigger().getAttribute('aria-describedby')).toBe(help?.id);
    expect(posted()).toBe('a2a');
  });

  it('can leave the chosen description out', () => {
    render(<Harness initial="a2a" showChosenDescription={false} />);
    expect(screen.getByTestId('field').querySelector('[data-described-select-help]')).toBeNull();
  });

  it('posts nothing without a name', () => {
    render(<Harness initial="a2a" noName />);
    expect(screen.getByTestId('field').querySelector('input[type="hidden"]')).toBeNull();
  });

  it('owns the Enter key, so a surrounding tab does not save on it', () => {
    render(<Harness />);
    expect(trigger().closest(ENTER_OWNER_SELECTOR)).not.toBeNull();
  });
});

describe('open', () => {
  it('lists every option with its description, ticks the chosen one, greys the disabled one with no reason', async () => {
    const user = userEvent.setup();
    render(<Harness initial="c2c" />);
    await user.click(trigger());
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(rows().map((o) => [o.getAttribute('data-value'), o.textContent])).toEqual([
      ['c2c', 'Calendar Year1 January to 31 December.'],
      ['a2a', 'Anniversary YearFrom the joining date to the day before the next anniversary.'],
      ['a2c', 'Anniversary to CalendarFrom the joining date to 31 December.'],
      ['event', 'Event / Lifetime QuotaDays per event.'],
    ]);
    expect(rows().map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false']);
    expect(rows().map((o) => !!o.querySelector('[data-selected-tick]'))).toEqual([true, false, false, false]);
    expect(rows().map((o) => o.getAttribute('aria-disabled'))).toEqual([null, null, 'true', null]);
    // The description is allowed to wrap, never truncated.
    const description = rows()[1]!.querySelector('[data-option-description]') as HTMLElement;
    expect(description.className).toContain('whitespace-normal');
    expect(description.className).not.toContain('truncate');
  });

  it('a click picks an option, closes the list and keeps focus on the field', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(trigger());
    await user.click(rows()[3]!);
    expect(onChange).toHaveBeenCalledWith('event');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger()).toHaveTextContent('Event / Lifetime Quota');
    expect(trigger()).toHaveFocus();
    expect(posted()).toBe('event');
  });

  it('a disabled option cannot be clicked into the value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="c2c" onChange={onChange} />);
    await user.click(trigger());
    await user.click(rows()[2]!);
    expect(onChange).not.toHaveBeenCalled();
    expect(posted()).toBe('c2c');
  });

  it('a press outside closes it and changes nothing', async () => {
    const user = userEvent.setup();
    render(<Harness initial="c2c" />);
    await user.click(trigger());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(posted()).toBe('c2c');
  });
});

describe('keyboard', () => {
  it('arrows open the list and move past disabled options; Enter picks', async () => {
    const user = userEvent.setup();
    render(<Harness initial="c2c" />);
    trigger().focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(active()).toBe('c2c');
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('a2a');
    await user.keyboard('{ArrowDown}'); // skips the disabled a2c
    expect(active()).toBe('event');
    await user.keyboard('{ArrowDown}'); // the last enabled row stays
    expect(active()).toBe('event');
    await user.keyboard('{ArrowUp}'); // skips a2c going up too
    expect(active()).toBe('a2a');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(posted()).toBe('a2a');
  });

  it('Home and End go to the first and last enabled options; Space picks', async () => {
    const user = userEvent.setup();
    render(<Harness initial="a2a" />);
    trigger().focus();
    await user.keyboard('{Enter}');
    expect(active()).toBe('a2a');
    await user.keyboard('{End}');
    expect(active()).toBe('event');
    await user.keyboard('{Home}');
    expect(active()).toBe('c2c');
    await user.keyboard(' ');
    expect(posted()).toBe('c2c');
  });

  it('Escape and Tab close the list without changing the value', async () => {
    const user = userEvent.setup();
    render(<Harness initial="a2a" />);
    trigger().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(posted()).toBe('a2a');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await user.tab();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(posted()).toBe('a2a');
  });
});

describe('a disabled option that says why (2bea4d8e)', () => {
  const REASON = 'Not for Annual Leave: its days are given each leave year.';
  const WITH_REASON: DescribedSelectOption[] = [
    ...OPTIONS.slice(0, 3),
    { value: 'event', label: 'Event / Lifetime Quota', description: 'Days per event.', disabled: true, disabledReason: REASON },
  ];
  function Reasoned({ initial = 'c2c', onChange }: { initial?: string; onChange?: (v: string) => void }) {
    const [value, setValue] = useState(initial);
    return (
      <form data-testid="form">
        <DescribedSelect label="Leave cycle" name="cycle" value={value} options={WITH_REASON} onValueChange={(v) => { onChange?.(v); setValue(v); }} />
      </form>
    );
  }

  it('shows the reason in place of its description, and only there', async () => {
    const user = userEvent.setup();
    render(<Reasoned />);
    await user.click(trigger());
    expect(rows().map((o) => o.querySelector('[data-option-description]')?.textContent)).toEqual([
      '1 January to 31 December.',
      'From the joining date to the day before the next anniversary.',
      'From the joining date to 31 December.',
      REASON,
    ]);
    expect(rows().map((o) => o.getAttribute('aria-disabled'))).toEqual([null, null, 'true', 'true']);
  });

  it.each(['{Enter}', ' '])('the arrows and End reach it, a screen reader is told of it with its reason, and %j does not pick it', async (key) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Reasoned initial="a2a" onChange={onChange} />);
    trigger().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}'); // opens; then past the disabled a2c, which has no reason
    expect(active()).toBe('event');
    const named = document.getElementById(trigger().getAttribute('aria-activedescendant')!)!;
    expect([named.getAttribute('role'), named.getAttribute('aria-disabled'), named.textContent]).toEqual(['option', 'true', `Event / Lifetime Quota${REASON}`]);
    await user.keyboard(key);
    expect(screen.getByRole('listbox'), 'the list stays open').toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(posted()).toBe('a2a');
    await user.keyboard('{Home}');
    expect(active()).toBe('c2c');
    await user.keyboard('{End}');
    expect(active()).toBe('event');
    await user.keyboard('{ArrowUp}');
    expect(active()).toBe('a2a');
  });

  it('a click does not pick it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Reasoned onChange={onChange} />);
    await user.click(trigger());
    await user.click(rows()[3]!);
    expect(onChange).not.toHaveBeenCalled();
    expect(posted()).toBe('c2c');
  });

  it('while it is the saved value it is ticked, posts it, and another can be chosen', async () => {
    const user = userEvent.setup();
    render(<Reasoned initial="event" />);
    expect(trigger()).toHaveTextContent('Event / Lifetime Quota');
    expect(posted()).toBe('event');
    await user.click(trigger());
    expect(rows().map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'false', 'false', 'true']);
    await user.click(rows()[0]!);
    expect(posted()).toBe('c2c');
  });
});

describe('required', () => {
  it('refuses a blank form, hands the browser’s focus to the field, and is met by any option', async () => {
    const user = userEvent.setup();
    render(<Harness required />);
    const form = screen.getByTestId('form') as HTMLFormElement;
    expect(trigger()).toHaveAttribute('aria-required', 'true');
    expect(form.checkValidity()).toBe(false);
    form.reportValidity();
    expect(trigger()).toHaveFocus();
    await user.click(trigger());
    await user.click(rows()[0]!);
    expect(form.checkValidity()).toBe(true);
    // The proxy carries no name: only the hidden input posts.
    expect([...new FormData(form).keys()]).toEqual(['cycle']);
  });

  it('a stored value that is no option at all counts as blank', () => {
    render(<Harness required initial="something_else" />);
    expect(trigger()).toHaveTextContent('Choose a leave cycle');
    expect((screen.getByTestId('form') as HTMLFormElement).checkValidity()).toBe(false);
  });
});
