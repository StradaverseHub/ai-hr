// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TODO_SLOT, WorkspaceRail } from '../app/performance/workspace/workspace-rail';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

afterEach(cleanup);

describe('the phone button for the left list', () => {
  it('sits in the place beside Mine and Team, with what waits on it', async () => {
    render(<><div id={TODO_SLOT} /><WorkspaceRail beside label="To do" count={3}>list</WorkspaceRail></>);
    const button = await screen.findByRole('button', { name: 'To do3' });
    expect(button.parentElement?.id).toBe(TODO_SLOT);
  });
  it('stays with its own list when the page has no place for it, and counts nothing as no number', () => {
    render(<WorkspaceRail beside label="To do" count={0}>list</WorkspaceRail>);
    expect(screen.getByRole('button').textContent).toBe('☰To do');
  });
});
