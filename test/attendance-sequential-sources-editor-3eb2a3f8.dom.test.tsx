// Board 3eb2a3f8: Approval Mode shows only Any One Approver and Everyone Needs to Approve; Sequential approval is a
// per-level tick box under the approver sources. Fictional data only.
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { AttendanceStageEditorV4 } from '../app/admin/attendance/approval-workflow/stage-editor-v4';
import { attendanceV4EditorLevels, type AttendanceV4Level } from '../lib/attendance-workflow-v4';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';

const locales = { en, ms, zh, ta, th, vi } as const;
const [a, b, c] = [1, 2, 3].map(n => `00000000-0000-4000-8000-00000000030${n}`);
const employees = [{ id: a, name: 'Fictional Approver A', employeeCode: 'A1' }, { id: b, name: 'Fictional Approver B', employeeCode: 'B1' }, { id: c, name: 'Fictional Approver C', employeeCode: 'C1' }];
function Harness({ initial, converted }: { initial: AttendanceV4Level[]; converted?: { count: number; split: boolean } | null }) {
    const [stages, setStages] = useState(initial);
    return <><AttendanceStageEditorV4 stages={stages} employees={employees} problems={[]} converted={converted} onChange={setStages}/><output data-testid="route">{JSON.stringify(stages)}</output></>;
}
const one = (): AttendanceV4Level[] => [{ name: 'Level 1', mode: 'any_one', sources: [{ kind: 'direct_manager', depth: 1 }], hrAlternative: false }];
const two = (): AttendanceV4Level[] => [{ name: 'Level 1', mode: 'all_required', sources: [{ kind: 'specific_employee', employmentIds: [a, b] }, { kind: 'direct_manager', depth: 1 }], hrAlternative: false }];
const show = (initial: AttendanceV4Level[], locale: keyof typeof locales = 'en', converted?: { count: number; split: boolean } | null) =>
    render(<NextIntlClientProvider locale={locale} messages={locales[locale]}><Harness initial={initial} converted={converted}/></NextIntlClientProvider>);
const saved = (): AttendanceV4Level[] => JSON.parse(screen.getByTestId('route').textContent!);
const t = en.attendanceWorkflow.v4, v3 = en.attendanceWorkflow.v3;
afterEach(cleanup);

describe('Approval Mode and the Sequential approval tick box', () => {
    it('offers only Any One Approver and Everyone Needs to Approve as modes', () => {
        show(two());
        const modes = within(screen.getByRole('group', { name: v3.mode })).getAllByRole('radio');
        expect(modes).toHaveLength(2);
        expect(screen.getByRole('radio', { name: new RegExp(v3.anyOne) })).toBeVisible();
        expect(screen.getByRole('radio', { name: new RegExp(t.allRequired) })).toBeChecked();
        expect(screen.queryByRole('radio', { name: new RegExp(v3.sequential) })).toBeNull();
    });
    it('hides the tick box with one source and shows it once a second source is added', () => {
        show(one());
        expect(screen.queryByRole('checkbox', { name: t.sequentialSources })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: t.addSource }));
        expect(screen.getByRole('checkbox', { name: t.sequentialSources })).not.toBeChecked();
        expect(saved()[0]).not.toHaveProperty('sequentialSources');
    });
    it('saves the key only when ticked, explains the order, and drops it when a level is left with one source', () => {
        show(two());
        expect(screen.getByText(t.sequentialSourcesHelp)).toBeVisible();
        fireEvent.click(screen.getByRole('checkbox', { name: t.sequentialSources }));
        expect(saved()[0]).toMatchObject({ mode: 'all_required', sequentialSources: true });
        expect(screen.getByText(t.sequentialSourcesOnHelp)).toBeVisible();
        expect(screen.getByText(t.allRequiredBySourceHelp)).toBeVisible();
        expect(screen.getByText('Everyone needs to approve within each source – 2 sources, one by one')).toBeVisible();
        // The mode still decides how many must approve within each source.
        fireEvent.click(screen.getByRole('radio', { name: new RegExp(v3.anyOne) }));
        expect(saved()[0]).toMatchObject({ mode: 'any_one', sequentialSources: true });
        expect(screen.getByText(t.anyOneBySourceHelp)).toBeVisible();
        fireEvent.click(screen.getByRole('checkbox', { name: t.sequentialSources }));
        expect(saved()[0]).not.toHaveProperty('sequentialSources');
        expect(screen.getByText('Any One Approver from the whole level – Selected Employees and 1 more source')).toBeVisible();
        fireEvent.click(screen.getByRole('checkbox', { name: t.sequentialSources }));
        fireEvent.click(screen.getAllByRole('button', { name: en.attendanceWorkflow.remove })[1]);
        expect(saved()[0].sources).toHaveLength(1);
        expect(saved()[0]).not.toHaveProperty('sequentialSources');
        expect(screen.queryByRole('checkbox', { name: t.sequentialSources })).toBeNull();
    });
    it('moving a source changes the order that is saved', () => {
        show([{ ...two()[0], sequentialSources: true }]);
        fireEvent.click(screen.getAllByRole('button', { name: v3.moveDown })[1]);
        expect(saved()[0].sources.map(source => source.kind)).toEqual(['direct_manager', 'specific_employee']);
        expect(saved()[0].sequentialSources).toBe(true);
    });
    it('is set per level', () => {
        show([{ ...two()[0], sequentialSources: true }, { ...two()[0], sources: [{ kind: 'specific_employee', employmentIds: [c] }, { kind: 'direct_manager', depth: 2 }] }]);
        const boxes = screen.getAllByRole('checkbox', { name: t.sequentialSources });
        expect(boxes.map(box => (box as HTMLInputElement).checked)).toEqual([true, false]);
    });
    it('opens a stored Sequential Approval level converted, with a notice, before anything is saved', () => {
        const stored: AttendanceV4Level[] = [{ name: 'Level 1', mode: 'sequential', sources: [{ kind: 'specific_employee', employmentIds: [a, b] }], hrAlternative: false }];
        const opened = attendanceV4EditorLevels(stored);
        show(opened.levels, 'en', { count: opened.converted.length, split: opened.split });
        const notice = screen.getAllByRole('status').find(node => node.hasAttribute('data-sequential-converted'))!;
        expect(notice).toHaveTextContent('One level here used Sequential Approval.');
        expect(notice).toHaveTextContent(t.sequentialSplit);
        expect(notice).toHaveTextContent(t.sequentialConvertedSave);
        expect(screen.getByRole('radio', { name: new RegExp(t.allRequired) })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: t.sequentialSources })).toBeChecked();
        expect(screen.getAllByText(/^Source \d$/).map(node => node.textContent)).toEqual(['Source 1', 'Source 2']);
        expect(saved()[0].sources).toEqual([{ kind: 'specific_employee', employmentIds: [a] }, { kind: 'specific_employee', employmentIds: [b] }]);
    });
    it.each(Object.keys(locales) as (keyof typeof locales)[])('renders the tick box and its help in %s', locale => {
        show(two(), locale);
        const v4 = locales[locale].attendanceWorkflow.v4;
        for (const key of ['sequentialSources', 'sequentialSourcesHelp', 'sequentialSourcesOnHelp', 'anyOneBySourceHelp', 'allRequiredBySourceHelp', 'levelSummaryBySource', 'levelSummaryWhole', 'levelAnyOneBySource', 'levelAllRequiredBySource', 'sequentialConverted', 'sequentialSplit', 'sequentialConvertedSave'] as const) expect(v4[key]?.trim()).toBeTruthy();
        expect(screen.getByRole('checkbox', { name: v4.sequentialSources })).toBeVisible();
        if (locale !== 'en') expect(v4.sequentialSources).not.toBe(t.sequentialSources);
    });
});
