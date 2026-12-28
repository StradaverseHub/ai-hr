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

// 565e61c4 — the steps of a leave type carry a description, and their words wrap. Every other flow's bar is as it was.
it('a step without a description keeps its one line, cut with the whole name on hover, and none of the wrapping', () => {
  bar();
  for (const li of screen.getAllByRole('listitem')) {
    expect(li).not.toHaveAttribute('class');
    expect(li.innerHTML).not.toMatch(/subgrid|data-label|break-words/);
    const name = li.querySelector('[title]')!;
    expect(name).toHaveClass('hidden', 'truncate', 'sm:block');
  }
  expect(screen.getByRole('list')).toHaveClass('gap-2', 'sm:gap-4');
});

it('a step with a description says it, its name and its state once each to a screen reader, and has every state\'s room', () => {
  bar({ steps: steps.map((s) => ({ ...s, href: `/${s.key}`, description: `About ${s.label}` })), finished: ['type'] });
  const words = messages.components.stepProgress;
  expect(screen.getAllByRole('link').map((a) => a.querySelector('.sr-only')!.textContent)).toEqual([
    `Leave type: ${words.stateCompleted}`, `Details: ${words.stateUpcoming}`, `Review: ${words.stateUpcoming}`,
  ]);
  for (const li of screen.getAllByRole('listitem')) {
    const room = [...li.querySelectorAll('[data-label]')];
    expect(room.map((el) => el.getAttribute('data-label')).slice(1)).toEqual([words.stateCurrent, words.stateCompleted, words.stateNotCompleted, words.stateUpcoming]);
    for (const el of room) {
      expect(el, 'no text of its own').toBeEmptyDOMElement();
      expect(el.closest('[aria-hidden]'), 'and unseen').not.toBeNull();
    }
    expect(li.querySelector('.truncate, [title]')).toBeNull();
  }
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
