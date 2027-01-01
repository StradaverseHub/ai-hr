/**
 * ae9af453: GENERATE ENTITLEMENT, ENTER NEVER STARTS A RUN.
 *
 * The page is one form and its submit is a real entitlement run. The Generate button used to stay in the page while its
 * step was hidden, so Enter in "Hired on or after", or in the search box of a filter, pressed it. Here Enter is pressed in
 * every field of steps 1 and 2, in every selection method, after the selection has been answered: nothing may be posted. Then the button on the last step is pressed, and exactly one run is posted.
 *
 * user-event sends the form as a browser does: Enter in a box submits it when it holds a submit button, shown or not.
 * Fictional data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  G, L, backButton, box, form, generateButton, mountGenerate, nextButton, openStep, pasteBox, pickMethod, section, settled, stubServer,
  type StepKey, type StubServer, type User,
} from './helpers/generate-form';

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
});

/** Enter in every box, list, tick box and radio of one step, whether or not a closed group hides it. */
async function enterEverywhere(user: User, key: StepKey) {
  const fields = [...section(key).querySelectorAll<HTMLElement>('input:not([type="hidden"]), select')].filter((el) => !el.matches(':disabled'));
  expect(fields.length, `${key}: non-vacuous`).toBeGreaterThan(0);
  for (const field of fields) {
    field.focus();
    if (document.activeElement !== field) continue;
    await user.keyboard('{Enter}');
    expect(server.action, field.getAttribute('name') ?? field.getAttribute('aria-label') ?? field.outerHTML).not.toHaveBeenCalled();
  }
  return fields.map((field) => field.getAttribute('name') ?? field.getAttribute('aria-label'));
}

describe('ae9af453: Enter in a field posts nothing', () => {
  it('step 1: the year, and the search box of the leave types', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await user.click(screen.getByRole('button', { name: G.types.label }));
    await user.type(screen.getByRole('searchbox', { name: L.adjustmentsSearchPlaceholder }), 'a{Enter}');
    expect(server.action).not.toHaveBeenCalled();
    expect(await enterEverywhere(user, 'types')).toContain('year');
  });

  it('step 2, by criteria: Find a filter, every box, and the search box a filter opens', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await settled();
    await user.click(screen.getByRole('button', { name: 'Department' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search…' }), 'a{Enter}');
    expect(server.action).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /Service Information/ }));
    const seen = await enterEverywhere(user, 'employees');
    expect(seen).toEqual(expect.arrayContaining(['targetModeRadio', 'Find a filter', 'hiredFrom', 'minYearsOfService']));
    // A value typed and confirmed with Enter is kept, and still posts nothing.
    await user.type(box('minYearsOfService'), '3{Enter}');
    expect(box('minYearsOfService').value).toBe('3');
    expect(server.action).not.toHaveBeenCalled();
  });

  it('step 2, pick individually: both searches, a tick box and the paste box', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await screen.findByRole('checkbox', { name: /Irwin Tan/ });
    expect(await enterEverywhere(user, 'employees')).toEqual(expect.arrayContaining(['Search employees', 'Search selected employees']));
    await user.type(pasteBox(), 'EMP-0008{Enter}EMP-0005');
    expect(pasteBox().value, 'Enter starts a new line in the paste box').toBe('EMP-0008\nEMP-0005');
    expect(server.action).not.toHaveBeenCalled();
  });

  it('the Generate Entitlement button is in the page only on the last step, and pressing it posts one run', async () => {
    const { user } = mountGenerate(server);
    await settled();
    const submits = () => form().querySelectorAll('button:not([type="button"]), input[type="submit"], input[type="image"]').length;
    for (const step of ['types', 'employees'] as const) {
      await openStep(user, step);
      expect(submits(), step).toBe(0);
    }
    await openStep(user, 'process');
    expect(submits()).toBe(1);
    await user.click(generateButton()!);
    await waitFor(() => expect(server.action).toHaveBeenCalledTimes(1));
  });

  it('step 2, the entitlement tables: the search of the list posts nothing', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await settled();
    expect(await enterEverywhere(user, 'employees')).toEqual(expect.arrayContaining(['targetModeRadio', G.search]));
  });

  it('the second click of a double click on Next does not start the run that took its place', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'employees');
    await settled();
    fireEvent.click(nextButton()!, { detail: 1 });
    fireEvent.click(generateButton()!, { detail: 2 });
    expect(server.action).not.toHaveBeenCalled();
    await user.click(backButton()!);
    expect(generateButton()).toBeNull();
  });
});
