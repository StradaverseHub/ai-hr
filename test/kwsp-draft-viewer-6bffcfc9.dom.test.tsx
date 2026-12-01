/**
 * Board 6bffcfc9 — THE DRAFT IN THE VIEWER. When a Borang A or BBCD still has gaps, its preview frames the draft
 * route with no downloads and no "Open in new tab" (`openInNewTabLabel` is optional for exactly this); when it is
 * ready, the same viewer frames the download route inline with its downloads, as before. Rendered in a DOM. All data
 * is fictional.
 */
import { describe, expect, it, vi } from 'vitest';
import { render as mount, screen } from '@testing-library/react';
import * as React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { StatutoryPdfViewer } from '../components/statutory-pdf-viewer';

const render = (ui: React.ReactElement) => mount(<NextIntlClientProvider locale="en" messages={en}>{ui}</NextIntlClientProvider>);
const DOC = 'companyId=33333333-3333-4333-8333-333333333333&periodKey=2026-07&run=1';
const BACK = '/payroll/statutory-forms/open?form=my.borang-a';

describe('6bffcfc9 — the draft in the viewer', () => {
  it('not ready: frames the draft, offers no download and no "Open in new tab", keeps Back', () => {
    const { container } = render(
      <StatutoryPdfViewer
        title="Borang A — monthly contribution form (KWSP)"
        subtitle="Contoh Teknologi Sdn Bhd · July 2026"
        pdfUrl={`/payroll/borang-a/draft?${DOC}`}
        downloads={[]}
        back={{ href: BACK, label: 'Back' }}
        backPlacement="leading"
        frameTitle="Borang A — preview"
        sidePanel={<p data-draft-notice>{en.payroll.borangA.draftNotice}</p>}
      />,
    );
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe(`/payroll/borang-a/draft?${DOC}#view=FitH`);
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    // Back is the only link: no download, no open-in-new-tab of the draft.
    expect(links).toEqual([BACK]);
    expect(screen.queryByText('Open in new tab')).toBeNull();
    expect(screen.getByText(en.payroll.borangA.draftNotice)).toBeTruthy();
  });

  it('ready: frames the download route inline, with its downloads and "Open in new tab"', () => {
    const { container } = render(
      <StatutoryPdfViewer
        title="Borang A — monthly contribution form (KWSP)"
        pdfUrl={`/payroll/borang-a/pdf?${DOC}&disposition=inline`}
        downloads={[
          { href: `/payroll/borang-a/pdf?${DOC}`, label: 'Download PDF' },
          { href: `/payroll/borang-a/text?${DOC}`, label: 'Download text' },
        ]}
        back={{ href: BACK, label: 'Back' }}
        backPlacement="leading"
        openInNewTabLabel="Open in new tab"
        frameTitle="Borang A — preview"
      />,
    );
    expect(container.querySelector('iframe')!.getAttribute('src')).toBe(`/payroll/borang-a/pdf?${DOC}&disposition=inline#view=FitH`);
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain(`/payroll/borang-a/pdf?${DOC}`);
    expect(links).toContain(`/payroll/borang-a/text?${DOC}`);
    expect(screen.getByText('Open in new tab').getAttribute('href')).toBe(`/payroll/borang-a/pdf?${DOC}&disposition=inline`);
  });
});
