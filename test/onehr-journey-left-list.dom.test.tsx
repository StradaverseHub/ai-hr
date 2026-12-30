/**
 * The left list as OneHR draws it (_journey_nav.html): full height, coloured progress with its legend, Done
 * pinned at the bottom.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { ItemNavigator } from '../app/performance/workspace/item-navigator';
import { WorkspaceRail } from '../app/performance/workspace/workspace-rail';

beforeEach(() => { vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const draw = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>);
const item = (id: string, done: boolean) => ({ id, title: id, meta: '', done, fields: [] });

describe('the left list', () => {
  it('says its progress in colour with a legend and pins Done at the bottom', () => {
    draw(<ItemNavigator title="Results" items={[item('a', false), item('b', true), item('c', false)]} />);
    expect(screen.getByRole('img', { name: '3 in all: 2 to do, 1 done' }).querySelectorAll('i')).toHaveLength(3);
    const folds = [...document.querySelectorAll('details')];
    expect(folds[1].className).toContain('mt-auto');
    expect(folds[0].className).not.toContain('mt-auto');
  });
  it('is full height beside the panel, with its foot under the scrolling list', () => {
    draw(<WorkspaceRail label="To do" foot={<a href="/x">Record</a>}><p>rows</p></WorkspaceRail>);
    const aside = document.querySelector('aside') as HTMLElement;
    expect(aside.className).toContain('h-[max(420px,calc(100dvh-16.75rem))]');
    expect(aside.className).toContain('lg:flex');
    expect(aside.lastElementChild?.textContent).toBe('Record');
    expect(aside.firstElementChild?.className).toContain('overflow-y-auto');
  });
});
