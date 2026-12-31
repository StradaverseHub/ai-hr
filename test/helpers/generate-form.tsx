/**
 * THE GENERATE ENTITLEMENT FORM, mounted over a stubbed server (board ae9af453), for the DOM tests of the screen.
 *
 * The stub answers what the real actions answer: a rehearsal, a page of employees to pick from, and what a pasted list names.
 * It keeps every rehearsal question, so a test compares what the screen ASKED with what it shows and posts. Fictional data only.
 */
import type { ComponentProps } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { GenerateForm } from '../../components/leave/generate-form';
import { L, TODAY, criteriaSections, leaveTypes, messages, type StubServer } from './generate-form-data';

export * from './generate-form-data';

export function generateElement(server: StubServer, over: Partial<ComponentProps<typeof GenerateForm>> = {}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateForm
        action={server.action}
        previewAction={server.preview}
        previewPageAction={server.previewPage}
        searchEmployees={server.search}
        readPasted={server.readPasted}
        years={[2025, 2026, 2027]}
        defaultYear={2026}
        today={TODAY}
        leaveTypes={leaveTypes}
        criteriaSections={criteriaSections}
        {...over}
      />
    </NextIntlClientProvider>
  );
}
export function mountGenerate(server: StubServer, over: Partial<ComponentProps<typeof GenerateForm>> = {}) {
  const user = userEvent.setup();
  return { user, ...render(generateElement(server, over)) };
}
export type User = ReturnType<typeof userEvent.setup>;
export type StepKey = 'types' | 'employees' | 'validate' | 'process';

export const form = () => screen.getByTestId<HTMLFormElement>('generate-form');
/** The rehearsal has answered what the form holds now. */
export const settled = () => waitFor(() => expectAnswered(), { timeout: 8000 });
function expectAnswered() {
  if (form().getAttribute('aria-busy') !== 'false') throw new Error('The rehearsal of what the form holds now has not answered yet.');
}

export const stepButton = (key: StepKey) => form().querySelector<HTMLButtonElement>(`[data-step="${key}"] button`)!;
export const openStep = (user: User, key: StepKey) => user.click(stepButton(key));
export const section = (key: StepKey) => form().querySelector<HTMLElement>(`section[data-generate-step="${key}"]`)!;
export const currentStep = () => form().querySelector<HTMLElement>('[data-step][data-state="current"]')?.dataset.step;
/** The foot of the page: the lists inside a step have a Next of their own. */
const foot = () => within(screen.getByTestId('generate-footer'));
export const nextButton = () => foot().queryByRole<HTMLButtonElement>('button', { name: L.adjustmentsNext });
export const backButton = () => foot().queryByRole<HTMLButtonElement>('button', { name: L.adjustmentsBack });
export const generateButton = () => foot().queryByRole<HTMLButtonElement>('button', { name: L.generateButton });

/** Ticks in one list, which is on the step on screen. */
export async function choose(user: User, list: string, ...names: string[]) {
  const trigger = screen.getByRole('button', { name: list });
  await user.click(trigger);
  for (const name of names) await user.click(screen.getByRole('checkbox', { name }));
  await user.click(trigger);
}

export const box = (name: string) => form().querySelector<HTMLInputElement>(`input[name="${name}"]:not([type="hidden"])`)!;
export const pasteBox = () => form().querySelector<HTMLTextAreaElement>('textarea[name="employmentIdsRaw"]')!;
export const hidden = (name: string) => [...form().querySelectorAll<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)].map((el) => el.value);
export const pickMethod = (user: User, method: 'criteria' | 'individual') =>
  user.click(screen.getByRole('radio', { name: method === 'criteria' ? L.adjustmentsByCriteria : L.adjustmentsByIndividual }));

/** Every figure of a block, by its name. */
export const figures = (block: HTMLElement) =>
  Object.fromEntries([...block.querySelectorAll<HTMLElement>('[data-figure]')].map((el) => [el.dataset.figure, el.textContent]));
export const employeeCount = () => figures(screen.getByTestId('generate-employee-count'));

/** Step 3 (fed8129b): the five figures, the button of each status, the list, and the lines of the page on screen. */
export const statusFigures = () => figures(within(section('validate')).getByTestId('generate-figures'));
export const peopleList = () => within(section('validate')).getByTestId('generate-people');
export const statusFilter = (key: string) => peopleList().querySelector<HTMLButtonElement>(`button[data-filter="${key}"]`)!;
export const personRows = () => [...peopleList().querySelectorAll<HTMLElement>('tr[data-employee]')];
/** What stands beside the button of the step. */
export const beside = () => screen.queryByTestId('generate-beside')?.textContent ?? null;

/** What the server action received, in order. */
export const posted = (data: FormData): [string, string][] => [...data.entries()].map(([name, value]) => [name, String(value)]);
