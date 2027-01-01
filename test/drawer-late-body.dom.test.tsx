/**
 * The shared side panel (components/ui/drawer.tsx) opened by a page that came from the server, when what it holds arrives a
 * moment after the page does.
 *
 * Radix draws a panel's contents one step AFTER the page that opens it (its portal waits for the first layout effect). So the
 * server's contents are first read in an urgent update, not in the navigation, which would have waited for them. Without a
 * boundary of its own in the panel, React then falls back to the nearest one: the route's loading.tsx around the whole page.
 * HR saw the page behind View Details go away for a moment and come back scrolled to the top.
 */
import { lazy, startTransition, Suspense, useState, type ReactNode } from 'react';
import { expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { Drawer } from '../components/ui/drawer';

/** A part of a server answer: not here until `arrive`. */
function late(words: string) {
  let arrive!: () => void;
  const Part = lazy(() => new Promise<{ default: () => ReactNode }>((done) => { arrive = () => done({ default: () => <p>{words}</p> }); }));
  return { part: <Part />, arrive: () => act(async () => arrive()) };
}

let show!: (body: ReactNode) => void;
/** A route: its loading.tsx around a page whose panel is open when the address names a record. */
function Route() {
  const [body, setBody] = useState<ReactNode>(null);
  show = (next) => startTransition(() => setBody(next));
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <Suspense fallback={<div data-testid="route-loading" />}>
        <h1>Fictional page</h1>
        <Drawer open={body !== null} onOpenChange={() => {}} title="Fictional details">{body}</Drawer>
      </Suspense>
    </NextIntlClientProvider>
  );
}

it('keeps the page on the screen while the contents of the panel are still on their way', async () => {
  const first = late('The first record');
  render(<Route />);
  const page = screen.getByText('Fictional page');

  await act(async () => show(first.part));
  expect(screen.queryByTestId('route-loading'), 'the loading state of the route is not drawn').toBeNull();
  expect(page, 'the page is still there').toBeVisible();
  const panel = screen.getByRole('dialog', { name: 'Fictional details' });
  expect(panel, 'the panel opens with its heading').toBeVisible();
  expect(within(panel).getByRole('status'), 'and says that the rest is coming').toHaveTextContent(messages.common.loading);

  await first.arrive();
  expect(screen.getByText('The first record')).toBeVisible();
  expect(within(panel).queryByRole('status')).toBeNull();

  // Moving on to another record inside the open panel is part of the navigation: the record on show stays until the next is here.
  const second = late('The second record');
  await act(async () => show(second.part));
  expect(screen.getByText('The first record')).toBeVisible();
  expect(page).toBeVisible();
  await second.arrive();
  expect(screen.getByText('The second record')).toBeVisible();
  expect(screen.queryByText('The first record')).toBeNull();
});
