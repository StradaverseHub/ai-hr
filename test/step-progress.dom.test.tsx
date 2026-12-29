/** 864b2f2d / ae9af453: the step bar of a full-page flow (components/ui/step-progress.tsx), and the wide drawer. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { Drawer } from '../components/ui/drawer';
import { StepProgress } from '../components/ui/step-progress';

const steps = [
  { key: 'type', label: 'Leave type', summary: 'Annual Leave' },
  { key: 'who', label: 'Employees' },
  { key: 'what', label: 'Details' },
  { key: 'review', label: 'Review' },
];
const bar = (props: Partial<Parameters<typeof StepProgress>[0]> = {}) => {
  const onSelect = vi.fn();
  const ui = (p: typeof props) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <StepProgress steps={steps} current="who" finished={['type']} onSelect={onSelect} ariaLabel="Adjustment steps" {...p} />
    </NextIntlClientProvider>
  );
  const view = render(ui(props));
  return { onSelect, again: (p: typeof props) => view.rerender(ui({ ...props, ...p })) };
};
const states = () => screen.getAllByRole('listitem').map((li) => li.getAttribute('data-state'));

describe('step bar', () => {
  it('says which step is finished, current and coming, in words as well as colour', () => {
    bar();
    expect(states()).toEqual(['finished', 'current', 'upcoming', 'upcoming']);
    const nav = screen.getByRole('navigation', { name: 'Adjustment steps' });
    const [first, second, third] = within(nav).getAllByRole('button');
    expect(first).toHaveAccessibleName('Leave type: Finished, Annual Leave');
    expect(second).toHaveAccessibleName('Employees: You are here');
    expect(second).toHaveAttribute('aria-current', 'step');
    expect(third).toHaveAccessibleName('Details: Not started');
    expect(screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-current'))).toHaveLength(1);
  });

  it('opens a finished step and never a coming one', async () => {
    const user = userEvent.setup();
    const { onSelect } = bar();
    await user.click(screen.getByRole('button', { name: /^Leave type/ }));
    expect(onSelect).toHaveBeenLastCalledWith('type');
    expect(screen.getByRole('button', { name: /^Details/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /^Details/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('opens a coming step too when the screen allows it', async () => {
    const user = userEvent.setup();
    const { onSelect } = bar({ allowUpcoming: true });
    await user.click(screen.getByRole('button', { name: /^Review/ }));
    expect(onSelect).toHaveBeenLastCalledWith('review');
  });

  it('ticks what the screen says is finished, not what comes before the current step', () => {
    const { again } = bar({ current: 'review', finished: ['type', 'what'] });
    expect(states()).toEqual(['finished', 'upcoming', 'finished', 'current']);
    again({ finished: ['type'] });
    expect(states(), 'a step can lose its tick').toEqual(['finished', 'upcoming', 'upcoming', 'current']);
  });
});

// 10581fd1 — the steps of a leave type carry a description and are drawn as boxes. Every other flow's bar is as it was, to the
// class, so it takes the same pixels (Generate and Leave Adjustments use it).
it('a bar without descriptions is drawn with the very elements and classes it had', () => {
  bar();
  const step = 'relative block w-full border-t-4 pt-2 text-left text-sm transition-colors disabled:cursor-default';
  const inside = (bold = '') => [
    'span sr-only', 'span flex min-w-0 gap-1.5 h-6 items-center', `span flex w-4 shrink-0 justify-center tabular-nums${bold}`,
    `span hidden truncate sm:block${bold}`, 'span hidden h-5 truncate text-xs sm:block',
  ];
  const coming = ['li ', `button ${step} border-border text-muted-foreground enabled:hover:text-foreground`, ...inside()];
  const nav = screen.getByRole('navigation');
  expect(nav).not.toHaveAttribute('class');
  expect([...nav.querySelectorAll('*')].filter((el) => !el.closest('svg')).map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute('class') ?? ''}`)).toEqual([
    'ol grid gap-2 sm:gap-4',
    'li ', `button ${step} border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400 enabled:hover:text-foreground`, ...inside(),
    'li ', `button ${step} border-foreground text-foreground`, ...inside(' font-semibold'),
    ...coming, ...coming,
    'p mt-1 truncate text-sm font-semibold sm:hidden',
  ]);
});

it('a step without a description keeps its one line, cut with the whole name on hover, and none of the wrapping', () => {
  bar();
  for (const li of screen.getAllByRole('listitem')) {
    expect(li).not.toHaveAttribute('class');
    expect(li.innerHTML).not.toMatch(/data-label|break-words|rounded-lg|bg-blue|bg-emerald/);
    const name = li.querySelector('[title]')!;
    expect(name).toHaveClass('hidden', 'truncate', 'sm:block');
  }
  expect(screen.getByRole('list')).toHaveClass('gap-2', 'sm:gap-4');
  expect(screen.queryByTestId('step-progress-description')).toBeNull();
  expect(screen.getByRole('navigation')).not.toHaveClass('@container');
});

describe('steps with a description', () => {
  const words = messages.components.stepProgress;
  const described = steps.map((s) => ({ ...s, href: `/${s.key}`, description: `About ${s.label}` }));

  it('each says its name and its state to a screen reader, and shows the state by colour and by a tick or its number', () => {
    bar({ steps: described, finished: ['type'] });
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.sr-only')!.textContent)).toEqual([
      `Leave type: ${words.stateCompleted}`, `Employees: ${words.stateCurrent}`, `Details: ${words.stateUpcoming}`, `Review: ${words.stateUpcoming}`,
    ]);
    expect(states()).toEqual(['finished', 'current', 'upcoming', 'upcoming']);
    expect(items.map((li) => li.querySelector('.tabular-nums')!.textContent), 'a tick stands for the number').toEqual(['', '2', '3', '4']);
    expect(items[0]!.querySelector('.tabular-nums svg')).not.toBeNull();
    expect(items.map((li) => /bg-(emerald|blue|card)/.exec(li.firstElementChild!.className)![0])).toEqual(['bg-emerald', 'bg-blue', 'bg-card', 'bg-card']);
    // Every step but the open one is a link, whatever its state; what is seen is not read out a second time.
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/type', '/what', '/review']);
    expect(items[1]!.querySelector('[aria-current="step"]')).not.toBeNull();
    for (const li of items) {
      expect(li.firstElementChild!.querySelectorAll(':scope > :not(.sr-only):not([aria-hidden])')).toHaveLength(0);
      expect(li).toHaveTextContent(`About ${described[items.indexOf(li)]!.label}`);
    }
  });

  it('a step before the open one that lacks something is Not completed, and looks like one still to come', () => {
    bar({ steps: described, current: 'what', finished: ['type'] });
    expect(screen.getAllByRole('listitem').map((li) => li.querySelector('.sr-only')!.textContent)).toEqual([
      `Leave type: ${words.stateCompleted}`, `Employees: ${words.stateNotCompleted}`, `Details: ${words.stateCurrent}`, `Review: ${words.stateUpcoming}`,
    ]);
    const [, second, , fourth] = screen.getAllByRole('listitem');
    expect(second!.firstElementChild!.className).toBe(fourth!.firstElementChild!.className);
  });

  it('the line below says the open step\'s description and keeps the room of all of them, unseen', () => {
    bar({ steps: described });
    const line = screen.getByTestId('step-progress-description');
    expect(line).toHaveTextContent(/^About Employees$/);
    expect(line).toHaveAttribute('aria-hidden', 'true');
    const room = [...line.querySelectorAll('[data-label]')];
    expect(room.map((el) => el.getAttribute('data-label'))).toEqual(described.map((s) => s.description));
    for (const el of room) {
      expect(el, 'no text of its own').toBeEmptyDOMElement();
      expect(el).toHaveClass('invisible');
    }
  });
});

it('a wide drawer is two thirds of the window from lg up and full width below', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Drawer open onOpenChange={() => {}} title="Adjustment" width="wide">
        <p>Rows</p>
      </Drawer>
    </NextIntlClientProvider>,
  );
  const classes = screen.getByRole('dialog', { name: 'Adjustment' }).className.split(/\s+/);
  expect(classes).toContain('lg:w-2/3');
  expect(classes).toContain('w-full');
});
