import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { AttendanceResolvedRoutePreview } from '../components/attendance-resolved-route-preview';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import { createTranslator } from 'next-intl';
/** Every locale's catalogue has English's shape (test/i18n-catalogs checks it). Typing each as English keeps the
 *  translator's keys and arguments typed, and avoids handing the compiler a union of six catalogue types, which is
 *  what grows past its instantiation depth (TS2589) as strings are added. */
type Catalogue = typeof en;
const CATALOGUES = [['en', en], ['ms', ms as Catalogue], ['zh', zh as Catalogue], ['ta', ta as Catalogue], ['th', th as Catalogue], ['vi', vi as Catalogue]] as const;
afterEach(cleanup);
describe('resolved Attendance route presentation', () => {
    it.each(CATALOGUES)('renders resolved people and explicit HR alternatives in %s', (locale, messages) => {
        const t = createTranslator({ locale, messages, namespace: 'attendanceWorkflow' });
        render(<AttendanceResolvedRoutePreview stages={[
            { name: 'Level 1', approvers: [{ kind: 'direct_manager', employmentId: 'frozen-manager', name: 'Fictional supervisor' }, { kind: 'hr_admin', employmentId: null, name: 'HR administrators' }] },
            { name: 'Level 2', approvers: [{ kind: 'direct_manager', employmentId: 'frozen-superior', name: 'Fictional superior' }] },
        ]} routingVersion={2} levelName={number => t('stageNumber', { number })} hrLabel={t('hr')} alternativeLabel={t('or')}/>);
        const levels = screen.getAllByRole('listitem');
        expect(levels).toHaveLength(2);
        expect(within(levels[0]).getByText(t('stageNumber', { number: 1 }))).toBeVisible();
        expect(levels[0]).toHaveTextContent(`Fictional supervisor ${t('or')} ${t('hr')}`);
        expect(levels[1]).toHaveTextContent('Fictional superior');
        expect(screen.queryByText('frozen-manager')).toBeNull();
    });
    it('retains the historic custom level name for a legacy route', () => {
        render(<AttendanceResolvedRoutePreview stages={[{ name: 'Original payroll review', approvers: [{ kind: 'hr_admin', employmentId: null, name: 'HR administrators' }] }]} routingVersion={1} levelName={number => `Level ${number}`} hrLabel="HR" alternativeLabel="or"/>);
        expect(screen.getByText('Original payroll review')).toBeVisible();
    });
    it('does not fabricate a resolved route for empty or refused preview rows', () => {
        const { container } = render(<AttendanceResolvedRoutePreview stages={[]} routingVersion={2} levelName={number => `Level ${number}`} hrLabel="HR" alternativeLabel="or"/>);
        expect(container).toBeEmptyDOMElement();
    });
});
