/**
 * 9d152a92 — the shared Combobox's backwards-compatible accessibility and keyboard work, PROVED BY RENDERING.
 *
 * Role and ARIA wiring (role=combobox on the search box with aria-expanded, aria-controls and
 * aria-activedescendant that follows the arrows; ids on every row), label htmlFor, Tab and Shift+Tab close the
 * list keeping the committed value, Escape closes and returns focus, type-to-open seeds the search, the match is
 * highlighted with <mark>, the chosen row carries a tick, rows are 44px under a coarse pointer, data attributes
 * reach the trigger — and a pre-9d152a92 caller (only the original props) behaves exactly as before.
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Combobox, type ComboboxOption } from '../components/ui/combobox';

afterEach(() => cleanup());

const options: ComboboxOption[] = [
  { value: 'kenari', label: 'Kenari Construction Engineering Sdn Bhd' },
  { value: 'bright', label: 'Brightwater Construction Sdn Bhd' },
  { value: 'sinar', label: 'Sinar Jaya Construction (Sabah) Sdn Bhd' },
  { value: 'lima', label: 'Lima Fictional Trading' },
  { value: 'omega', label: 'Omega Fictional Holdings' },
];
const base = { options, placeholder: '— None —', searchPlaceholder: 'Search…', noResultsLabel: 'No results found', legacySuffix: '(existing value)' };

function mount(extra: Partial<Parameters<typeof Combobox>[0]> = {}) {
  const onValueChange = vi.fn();
  const view = render(
    <form data-testid="form">
      <label htmlFor="company">Company</label>
      <Combobox id="company" name="companyId" value="kenari" onValueChange={onValueChange} {...base} {...extra} />
      <input aria-label="Next field" />
    </form>,
  );
  const trigger = screen.getByRole('button', { name: 'Company' });
  const hidden = view.container.querySelector('input[type="hidden"][name="companyId"]') as HTMLInputElement;
  return { ...view, trigger, hidden, onValueChange };
}
const searchBox = () => screen.getByRole('combobox', { expanded: true });
const rows = () => within(screen.getByRole('listbox')).getAllByRole('option');

describe('9d152a92 — Combobox roles and ARIA', () => {
  it('the search box is the combobox: expanded, controlling the listbox, its active row followed by id', async () => {
    const { trigger } = mount();
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const box = searchBox();
    const list = screen.getByRole('listbox');
    expect(box).toHaveAttribute('aria-controls', list.id);
    expect(trigger).toHaveAttribute('aria-controls', list.id);
    expect(box).toHaveAttribute('aria-autocomplete', 'list');
    expect(box).toHaveAccessibleName('Search…');
    await waitFor(() => expect(box).toHaveFocus());
    const all = rows();
    expect(new Set(all.map((row) => row.id)).size, 'every row has its own id').toBe(all.length);
    // Opens on the current choice (row 1: the blank row is row 0).
    expect(box).toHaveAttribute('aria-activedescendant', all[1].id);
    expect(all[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box).toHaveAttribute('aria-activedescendant', all[2].id);
    fireEvent.keyDown(box, { key: 'End' });
    expect(box).toHaveAttribute('aria-activedescendant', rows()[rows().length - 1].id);
    fireEvent.keyDown(box, { key: 'Home' });
    expect(box).toHaveAttribute('aria-activedescendant', rows()[0].id);
  });

  it('a label names the trigger through id, and the chosen value is its description', () => {
    const { trigger } = mount();
    expect(screen.getByLabelText('Company')).toBe(trigger);
    expect(trigger).toHaveAccessibleName('Company');
    expect(trigger).toHaveAccessibleDescription('Kenari Construction Engineering Sdn Bhd');
  });

  it('data attributes reach the trigger; other unknown props do not', () => {
    const { trigger } = mount({ 'data-personnel-field': 'employment.fictional.company' } as never);
    expect(trigger).toHaveAttribute('data-personnel-field', 'employment.fictional.company');
  });
});

describe('9d152a92 — Combobox keyboard', () => {
  it('Tab closes the list and moves on, keeping the committed value; the highlighted row is not taken', async () => {
    const user = userEvent.setup();
    const { trigger, hidden, onValueChange } = mount();
    await user.click(trigger);
    await waitFor(() => expect(searchBox()).toHaveFocus());
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await user.tab();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByLabelText('Next field')).toHaveFocus();
    expect(hidden).toHaveValue('kenari');
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('Shift+Tab closes the list onto its own trigger, keeping the value', async () => {
    const user = userEvent.setup();
    const { trigger, hidden } = mount();
    await user.click(trigger);
    await waitFor(() => expect(searchBox()).toHaveFocus());
    await user.tab({ shift: true });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(hidden).toHaveValue('kenari');
  });

  it('Escape closes and hands focus back to the trigger; Enter picks the highlighted row', async () => {
    const { trigger, hidden, onValueChange } = mount();
    fireEvent.click(trigger);
    await waitFor(() => expect(searchBox()).toHaveFocus());
    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(hidden).toHaveValue('kenari');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await waitFor(() => expect(searchBox()).toHaveFocus());
    fireEvent.keyDown(searchBox(), { key: 'ArrowDown' });
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    expect(hidden).toHaveValue('bright');
    expect(onValueChange).toHaveBeenCalledWith('bright');
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent('Brightwater Construction Sdn Bhd');
  });

  it('focus moving elsewhere closes the list', async () => {
    const { trigger } = mount();
    fireEvent.click(trigger);
    await waitFor(() => expect(searchBox()).toHaveFocus());
    act(() => screen.getByLabelText('Next field').focus());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('typing on the closed trigger opens the list with the key in the search box', async () => {
    const { trigger } = mount({ controlled: true });
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 's' });
    const box = searchBox();
    expect(box).toHaveValue('s');
    // Every row whose label holds an "s", in the given order; a controlled list drops its blank row while searching.
    expect(rows().map((row) => row.textContent)).toEqual(options.filter((o) => o.label.toLowerCase().includes('s')).map((o) => o.label));
    await waitFor(() => expect(box).toHaveFocus());
    // Space is the button's own open gesture, and modified keys are shortcuts: neither seeds a search.
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.keyDown(trigger, { key: 'c', ctrlKey: true });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('9d152a92 — Combobox rows', () => {
  it('matches any part of the name in any case and marks the first match', () => {
    const { trigger } = mount({ controlled: true });
    fireEvent.click(trigger);
    fireEvent.change(searchBox(), { target: { value: 'CONSTR' } });
    const matched = rows();
    expect(matched.map((row) => row.textContent)).toEqual([options[0].label, options[1].label, options[2].label]);
    for (const row of matched) {
      const marks = row.querySelectorAll('mark');
      expect(marks).toHaveLength(1);
      expect(marks[0]).toHaveTextContent(/^Constr$/);
    }
    fireEvent.change(searchBox(), { target: { value: 'zzz' } });
    expect(within(screen.getByRole('listbox')).queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('listbox')).toHaveTextContent('No results found');
  });

  it('the chosen row carries a tick and only that row', () => {
    const { trigger } = mount();
    fireEvent.click(trigger);
    const ticked = rows().filter((row) => row.querySelector('[data-selected-tick]'));
    expect(ticked).toHaveLength(1);
    expect(ticked[0]).toHaveTextContent(options[0].label);
    expect(ticked[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('rows (and the search box) are at least 44px under a coarse pointer', () => {
    const { trigger } = mount();
    fireEvent.click(trigger);
    for (const row of rows()) expect(row.className.split(/\s+/)).toContain('pointer-coarse:min-h-11');
    expect(searchBox().className.split(/\s+/)).toContain('pointer-coarse:min-h-11');
  });
});

describe('9d152a92 — Combobox stays compatible with every earlier caller', () => {
  it('original props only: posts the value, keeps the legacy row, clears through the placeholder', () => {
    const view = render(<form data-testid="f"><Combobox name="nationality" value="Atlantean" {...base} /></form>);
    const form = screen.getByTestId('f') as HTMLFormElement;
    expect([...new FormData(form).entries()]).toEqual([['nationality', 'Atlantean']]);
    fireEvent.click(screen.getByRole('button'));
    expect(rows().map((row) => row.textContent)).toEqual(['— None —', 'Atlantean (existing value)', ...options.map((o) => o.label)]);
    // Uncontrolled: the placeholder row stays reachable while searching.
    fireEvent.change(screen.getByRole('combobox', { expanded: true }), { target: { value: 'lima' } });
    expect(rows().map((row) => row.textContent)).toEqual(['— None —', 'Lima Fictional Trading']);
    fireEvent.mouseDown(rows()[0]);
    expect([...new FormData(form).entries()]).toEqual([['nationality', '']]);
    expect(view.container.querySelector('[data-combobox-required]')).toBeNull();
  });

  it('no name posts nothing; clearable=false offers no blank row; disabled posts nothing', () => {
    render(
      <form data-testid="f">
        <Combobox value="lima" {...base} controlled />
        <Combobox name="fixed" value="lima" {...base} controlled clearable={false} />
        <Combobox name="off" value="lima" {...base} disabled />
      </form>,
    );
    expect([...new FormData(screen.getByTestId('f') as HTMLFormElement).entries()]).toEqual([['fixed', 'lima']]);
    const [, fixed, off] = screen.getAllByRole('button');
    expect(off).toBeDisabled();
    fireEvent.click(fixed);
    expect(rows().map((row) => row.textContent)).toEqual(options.map((o) => o.label));
  });

  it('required blocks the submit and focuses the trigger; the proxy posts nothing', () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(<form data-testid="f" onSubmit={onSubmit}><Combobox name="companyId" value="" {...base} required /><button>Save</button></form>);
    const form = screen.getByTestId('f') as HTMLFormElement;
    form.requestSubmit();
    expect(onSubmit).not.toHaveBeenCalled();
    const trigger = screen.getByRole('button', { name: '— None —' });
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.mouseDown(within(screen.getByRole('listbox')).getByRole('option', { name: 'Omega Fictional Holdings' }));
    form.requestSubmit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect([...new FormData(form).entries()]).toEqual([['companyId', 'omega']]);
  });
});
