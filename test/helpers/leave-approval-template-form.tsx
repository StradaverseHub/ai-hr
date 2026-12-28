/**
 * The leave approval template form for the tests that use it as a person does (d2736b4c, fda51b37, bf9cab9e): the mounted form
 * of ./leave-approval-template-form-mount, and the steps that find and choose an employee. A test file that uses it must mock
 * `next/navigation`.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import en from '../../messages/en.json';
import { LA } from './leave-approval-template-form-mount';

export * from './leave-approval-template-form-mount';

const inside = (element: HTMLElement) => within(element);
export const section = (title: string) => inside(screen.getByRole('region', { name: new RegExp(title) }));

/** Tick (or untick) an employee in the one employee table of a section (or of any element), found by typing. */
export async function tickEmployee(area: ReturnType<typeof inside>, typed: string, name: string) {
  const box = area.getByRole('searchbox', { name: en.components.employeePicker.search });
  await userEvent.clear(box);
  await userEvent.type(box, typed);
  await userEvent.click(await area.findByRole('checkbox', { name: new RegExp(name) }));
}

/** Pick the one employee of a Preview, found by typing. */
export async function pickEmployee(area: ReturnType<typeof inside>, typed: string, name: string) {
  const box = area.getByRole('combobox', { name: LA.previewSearchAria });
  await userEvent.clear(box);
  await userEvent.type(box, typed);
  await userEvent.click(await within(await screen.findByRole('listbox')).findByRole('option', { name: new RegExp(name) }));
}
