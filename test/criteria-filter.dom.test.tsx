/** 864b2f2d / ae9af453: the criteria filter (components/criteria-filter.tsx) inside a form, as both screens use it: what it
 *  posts, what it never tells the form, its tags, its counts, "Find a filter" and the warning. */
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { CriteriaFilter } from '../components/criteria-filter';
import type { CriteriaSection } from '../core/org-criteria-form';
import type { CriteriaValues } from '../lib/criteria-values';

const sections: CriteriaSection[] = [
  { key: 'org', title: 'Organisation', fields: [
    { name: 'companyIds', label: 'Company', kind: 'multi', options: [{ value: 'c1', label: 'Fictional Foods' }, { value: 'c2', label: 'Fictional Retail' }] },
    { name: 'departmentIds', label: 'Department', kind: 'multi', options: [{ value: 'd1', label: 'Finance' }] },
  ] },
  { key: 'place', title: 'Place and service', note: 'Years are counted to the effective date.', fields: [
    { name: 'branches', label: 'Branch', kind: 'multi', options: [{ value: 'b1', label: 'Harbour' }] },
    { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' },
    { name: 'minYearsOfService', label: 'Years of service', kind: 'number' },
  ] },
];
const WARNING = 'No filter chosen, so this covers every employee.';
const formChange = vi.fn();
const submit = vi.fn();

function Screen() {
  const [values, setValues] = useState<CriteriaValues>({});
  const [active, setActive] = useState(true);
  return (
    <form aria-label="flow" onChange={formChange} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <CriteriaFilter
        sections={sections} values={values} onChange={setValues} active={active} everyoneWarning={WARNING}
        leading={<button type="button" onClick={() => setActive((a) => !a)}>Change method</button>}
      />
      <button type="submit">Send</button>
    </form>
  );
}
const mount = () => render(<NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur"><Screen /></NextIntlClientProvider>);
const posted = () => [...new FormData(screen.getByRole<HTMLFormElement>('form', { name: 'flow' })).entries()].filter(([, v]) => v !== '');
const group = (title: string) => screen.getByRole('button', { name: new RegExp(`^${title}`) });
const choose = async (user: ReturnType<typeof userEvent.setup>, field: string, option: string) => {
  await user.click(screen.getByRole('button', { name: field }));
  await user.click(screen.getByRole('checkbox', { name: option }));
  await user.keyboard('{Escape}');
};
const tags = () => within(screen.getByRole('list', { name: 'Filters in use', hidden: true })).queryAllByRole('listitem', { hidden: true }).map((li) => li.textContent);

beforeEach(() => { formChange.mockReset(); submit.mockReset(); });

describe('criteria filter', () => {
  it('posts each field under its own name, from a closed group too, and shows it as a tag', async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, 'Company', 'Fictional Foods');
    await choose(user, 'Company', 'Fictional Retail');
    await user.click(group('Place and service'));
    await user.type(screen.getByLabelText('Hired on or after'), '2024-03-12');
    await user.type(screen.getByLabelText('Years of service'), '2');
    await user.click(group('Place and service'));
    expect(group('Place and service')).toHaveAttribute('aria-expanded', 'false');
    expect(posted()).toEqual([['companyIds', 'c1'], ['companyIds', 'c2'], ['hiredFrom', '2024-03-12'], ['minYearsOfService', '2']]);
    expect(tags()).toEqual(['Company: Fictional Foods', 'Company: Fictional Retail', 'Hired on or after: 12 Mar 2024', 'Years of service: 2']);
    expect(group('Organisation')).toHaveTextContent('1 chosen');
    expect(group('Place and service')).toHaveTextContent('2 chosen');
  });

  it('a tag removes its own value from the control and from what posts', async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, 'Company', 'Fictional Foods');
    await choose(user, 'Company', 'Fictional Retail');
    expect(screen.getByRole('button', { name: 'Company' })).toHaveTextContent('All selected');
    await user.click(screen.getByRole('button', { name: 'Remove Company: Fictional Foods' }));
    expect(posted()).toEqual([['companyIds', 'c2']]);
    expect(screen.getByRole('button', { name: 'Company' })).toHaveTextContent('Fictional Retail');
  });

  it('the warning goes with the first filter and comes back when the last is removed or all are cleared', async () => {
    const user = userEvent.setup();
    mount();
    const warning = screen.getByTestId('criteria-everyone');
    expect(warning).toHaveTextContent(WARNING);
    expect(warning).not.toHaveAttribute('aria-hidden');
    await choose(user, 'Department', 'Finance');
    expect(warning).toHaveAttribute('aria-hidden', 'true');
    await user.click(screen.getByRole('button', { name: 'Remove Department: Finance' }));
    expect(warning).not.toHaveAttribute('aria-hidden');

    await choose(user, 'Department', 'Finance');
    await user.click(group('Place and service'));
    await user.type(screen.getByLabelText('Hired on or after'), '2024-03-12');
    await user.type(screen.getByLabelText('Years of service'), '2');
    await user.click(screen.getByRole('button', { name: 'Clear All' }));
    expect(posted()).toEqual([]);
    expect(screen.getByLabelText('Hired on or after')).toHaveValue('');
    expect(screen.getByLabelText('Years of service')).toHaveValue(null);
    expect(warning).not.toHaveAttribute('aria-hidden');
  });

  it('"Find a filter" shows only the fields that match, opens their group, and Enter goes to the first', async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, 'Company', 'Fictional Foods');
    await user.type(screen.getByRole('searchbox', { name: 'Find a filter' }), 'bran');
    expect(screen.getByRole('button', { name: 'Branch' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Company' })).toBeNull();
    expect(posted(), 'a hidden field still posts').toEqual([['companyIds', 'c1']]);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Branch' })).toHaveFocus();
    expect(submit).not.toHaveBeenCalled();
    await user.clear(screen.getByRole('searchbox', { name: 'Find a filter' }));
    await user.type(screen.getByRole('searchbox', { name: 'Find a filter' }), 'zzz');
    expect(screen.getByRole('status')).toHaveTextContent('No filter matches “zzz”.');
  });

  it('never submits the form with Enter, and never reaches its change listener', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByRole('searchbox', { name: 'Find a filter' }), 'comp{Enter}');
    await user.click(screen.getByRole('button', { name: 'Company' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search…' }), 'Foods{Enter}');
    await user.keyboard('{Escape}');
    await user.clear(screen.getByRole('searchbox', { name: 'Find a filter' }));
    await user.click(group('Place and service'));
    await user.type(screen.getByLabelText('Years of service'), '2{Enter}');
    expect(submit).not.toHaveBeenCalled();
    expect(formChange).not.toHaveBeenCalled();
  });

  it('keeps the filters while people are picked one by one, and posts none of them', async () => {
    const user = userEvent.setup();
    mount();
    await choose(user, 'Company', 'Fictional Foods');
    await user.click(screen.getByRole('button', { name: 'Change method' }));
    expect(screen.getByTestId('criteria-filter')).not.toBeVisible();
    expect(screen.queryByRole('searchbox', { name: 'Find a filter' })).toBeNull();
    expect(posted()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Change method' }));
    expect(posted()).toEqual([['companyIds', 'c1']]);
  });
});
