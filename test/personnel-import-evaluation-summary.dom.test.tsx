/** Authored UNRUN: mounted local receipt summary, not production/time/cost improvement evidence. */
// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PersonnelImportEvaluationSummary } from '../components/personnel-import-evaluation-summary';
import type { EmployeeImportEvaluationReceipt } from '../lib/personnel-import-evaluation';
import { choiceControl, choiceLabels, isSearchableChoice, pickOption } from './helpers/choice-select';
vi.mock('next-intl', () => ({ useTranslations: () => ((key: string, values?: Record<string, unknown>) => values ? `${key} ${JSON.stringify(values)}` : key) }));
vi.mock('../components/ui', () => ({ inputCls: '' }));
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`, company = uuid(1), cohort = uuid(2);
function receipt(n: number, patch: Partial<EmployeeImportEvaluationReceipt> = {}): EmployeeImportEvaluationReceipt { return { attemptId: uuid(100 + n), attemptVersion: 2, companyId: company, cohortId: cohort, mode: 'assisted', state: 'committed', createdAt: '2026-10-26T00:00:00Z', canonicalCompletionMarkedAt: '2026-10-26T00:00:01Z', observedAt: '2026-10-26T00:00:02Z', serverWorkflowMilliseconds: n, serverWritePhaseMilliseconds: 1, canonicalCounts: { imported: 1, failed: 0, skipped: 0, dependents: 0, qualification: 0, emergency: 0 }, reusedProposals: 0, reuseAttribution: 'none', accounting: { admittedRuns: 0, pendingRuns: 0, failedRuns: 0, canonicalActualTokens: 0, providerReportedTokens: null, accountCostCredits: '0', unit: null, observedRoundTripMilliseconds: 0, complete: true, attribution: 'this_job_admissions' }, observations: [], ...patch }; }
const charge = (credits: string): EmployeeImportEvaluationReceipt['accounting'] => ({ admittedRuns: 1, pendingRuns: 0, failedRuns: 0, canonicalActualTokens: 10, providerReportedTokens: 10, accountCostCredits: credits, unit: 'openrouter_account_credits', observedRoundTripMilliseconds: 10, complete: true, attribution: 'this_job_admissions' });
afterEach(cleanup);
function field(article: HTMLElement, key: string) { return within(article).getByText(key).nextElementSibling?.textContent; }
describe('visible cohort summary with evidence limits', () => {
    it('separates baseline and assisted samples and includes failed/uncommitted charges in the exact success ratio', () => { const good = receipt(1, { accounting: charge('0.1') }), failed = receipt(2, { state: 'collecting', canonicalCompletionMarkedAt: null, serverWritePhaseMilliseconds: null, canonicalCounts: null, accounting: { ...charge('0.2'), failedRuns: 1 } }); render(<PersonnelImportEvaluationSummary companyId={company} receipts={[good, failed, receipt(3, { mode: 'baseline' })]}/>); const assisted = screen.getByRole('heading', { name: 'assisted' }).closest('article')!; expect(field(assisted, 'workflows')).toBe('2'); expect(field(assisted, 'successful')).toBe('1'); expect(field(assisted, 'failedCalls')).toBe('1'); expect(field(assisted, 'totalCost')).toBe('0.3 credits'); expect(field(assisted, 'costPerSuccess')).toBe('0.3 credits'); expect(screen.getByText(/successDefinition.*percentileRule/)).toBeTruthy(); expect(screen.queryByText(cohort)).toBeNull(); });
    it('labels invalid and lost-window evidence rather than rendering a zero-cost comparison', () => { const { rerender } = render(<PersonnelImportEvaluationSummary companyId={company} receipts={[receipt(1), { ...receipt(2), accounting: { ...charge('8'), unit: 'USD' } }]}/>); expect(screen.getByRole('alert').textContent).toContain('invalidEvidence'); let assisted = screen.getByRole('heading', { name: 'assisted' }).closest('article')!; expect(field(assisted, 'costPerSuccess')).toBe('invalid_evidence'); expect(field(assisted, 'totalCost')).toBe('unknown '); rerender(<PersonnelImportEvaluationSummary companyId={company} receipts={[receipt(1)]} windowIncomplete/>); expect(screen.getByRole('status').textContent).toBe('windowIncomplete'); assisted = screen.getByRole('heading', { name: 'assisted' }).closest('article')!; expect(field(assisted, 'costPerSuccess')).toBe('incomplete_window'); });
    it('selects human-labelled groups by timestamps without exposing IDs or including another company', () => { render(<PersonnelImportEvaluationSummary companyId={company} receipts={[receipt(1), receipt(2, { cohortId: uuid(3), createdAt: '2026-10-25T00:00:00Z' }), receipt(3, { companyId: uuid(4), cohortId: uuid(5) })]}/>); const select = screen.getByRole('combobox') as HTMLSelectElement; expect(select.options).toHaveLength(2); expect(select.textContent).not.toContain(uuid(3)); fireEvent.change(select, { target: { value: uuid(3) } }); expect(select.value).toBe(uuid(3)); const assisted = screen.getByRole('heading', { name: 'assisted' }).closest('article')!; expect(field(assisted, 'workflows')).toBe('1'); expect(screen.getByText('scope')).toBeTruthy(); });
    it('shows a refusal for overflow or all-invalid evidence even with no usable group', () => { render(<PersonnelImportEvaluationSummary companyId={company} receipts={Array.from({ length: 257 }, () => null)}/>); expect(screen.getByRole('alert').textContent).toContain('invalidEvidence'); expect(screen.getByRole('status').textContent).toBe('windowIncomplete'); expect(screen.getByText('empty')).toBeTruthy(); expect(screen.queryByRole('article')).toBeNull(); });
    /** 9d152a92 — five or more groups open the comparison with a search box; the picked group is the one summarised, as with the plain select. */
    it('9d152a92: compares a group picked from the searchable list once there are five groups, and switches mode only when the count crosses five', () => {
        const groups = [2, 3, 4, 5, 6].map((n, index) => receipt(n, { cohortId: uuid(10 + n), createdAt: `2026-10-2${index}T00:00:00Z`, mode: index === 2 ? 'baseline' : 'assisted' }));
        const { rerender } = render(<PersonnelImportEvaluationSummary companyId={company} receipts={groups.slice(0, 4)}/>);
        expect(isSearchableChoice(screen.getByRole('combobox'))).toBe(false);
        expect((screen.getByRole('combobox') as HTMLSelectElement).options).toHaveLength(4);
        rerender(<PersonnelImportEvaluationSummary companyId={company} receipts={groups}/>);
        const picker = screen.getByRole('button', { name: 'comparison' });
        expect(isSearchableChoice(picker)).toBe(true);
        const labels = choiceLabels(picker);
        expect(labels).toHaveLength(5);
        expect(labels.every(label => label.startsWith('groupAt {"date":'))).toBe(true);
        expect(labels.join(' ')).not.toContain(uuid(14));
        // The rows keep receipt order; the first group is summarised until another is picked.
        expect(choiceControl(picker)).toHaveTextContent(labels[0]);
        expect(field(screen.getByRole('heading', { name: 'baseline' }).closest('article')!, 'workflows')).toBe('0');
        pickOption(picker, labels[2]);
        expect(choiceControl(screen.getByRole('button', { name: 'comparison' }))).toHaveTextContent(labels[2]);
        // Only the third group was measured in baseline mode, so the summary now counts it there and nothing assisted.
        const baseline = screen.getByRole('heading', { name: 'baseline' }).closest('article')!, assisted = screen.getByRole('heading', { name: 'assisted' }).closest('article')!;
        expect(field(baseline, 'workflows')).toBe('1');
        expect(field(assisted, 'workflows')).toBe('0');
    });
});
