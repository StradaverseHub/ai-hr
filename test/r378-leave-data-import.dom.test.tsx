/**
 * r378 (8fcf22cd) combined the two leave imports behind one Import Type choice. 91a2a986 + 623cd002 split them
 * again: Import Leave History and Import Carry Forward are two Leave > Settings cards, each opening straight
 * on its own steps with its own log. UPDATED, NOT DELETED: the safeguards this file pinned on the combined
 * screen are pinned here on the two real workbenches — a wrong file is refused locally (now naming the card it
 * belongs on), no server action runs for it, and a carry-forward batch keeps its one-time Roll back.
 */
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import type { LeaveBfRunRow } from '../lib/leave-bf-import-schema';
import { LeaveHistoryImport } from '../app/admin/leave-config/history-import/leave-history-import';
import { LeaveBfImport } from '../app/admin/leave-config/bf-import/leave-bf-import';

const actions = vi.hoisted(() => ({ validate: vi.fn(), commit: vi.fn(), bfValidate: vi.fn(), bfCommit: vi.fn(), reverse: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: actions.refresh }) }));
vi.mock('../app/admin/leave-config/history-import/actions', () => ({ validateLeaveHistoryImportAction: actions.validate, commitLeaveHistoryImportAction: actions.commit }));
vi.mock('../app/admin/leave-config/bf-import/actions', () => ({ validateLeaveBfImportAction: actions.bfValidate, commitLeaveBfImportAction: actions.bfCommit, reverseLeaveBfImportAction: actions.reverse }));

const HISTORY_CSV = 'Employee No.,Leave Reference,Leave Code,Leave Start Date,Leave End Date,Number of Day\nA100,R1,AL,2026-01-01,2026-01-01,1';
const BF_CSV = 'Employee No.,Leave Code,Entitlement Year,B/F Days\nA100,AL,2026,4';
/** A batch made through the combined screen before the split: same run table, same id, nothing to migrate. */
const pastRun = (over: Partial<LeaveBfRunRow> = {}): LeaveBfRunRow => ({ id: '3c1e5a77-0b2d-4c8e-9f10-2a4b6c8d0e1f', actorName: 'Synthetic HR', fileName: 'synthetic-bf.csv', mode: 'replace', totalRows: 1, importedRows: 1, failedRows: 0, ledgerRows: 1, errors: [], errorsTruncated: false, reversedAt: null, createdAt: '2026-11-20T02:00:00.000Z', ...over });
const wrap = (node: ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);

beforeEach(() => vi.clearAllMocks());

describe('Import Leave History (91a2a986) — history only', () => {
  it('opens straight on its steps: no Import Type to choose', () => {
    wrap(<LeaveHistoryImport runs={[]} />);
    // The combined screen's Import Type radios (name leaveImportType) are gone; the island's own radios stay.
    expect(document.querySelector('input[name="leaveImportType"]')).toBeNull();
    expect(screen.queryByText(messages.admin.leaveDataImport.chooseType)).toBeNull();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('refuses a carry-forward file locally, naming Import Carry Forward, without calling its server action', async () => {
    const user = userEvent.setup(); wrap(<LeaveHistoryImport runs={[]} />);
    await user.type(screen.getByRole('textbox'), BF_CSV);
    await user.click(screen.getByRole('button', { name: messages.admin.leaveHistoryImport.validate }));
    const refusal = screen.getByText(messages.admin.leaveDataImport.wrongType);
    expect(refusal).toBeVisible();
    expect(refusal.textContent).toContain('Import Carry Forward');
    expect(actions.validate).not.toHaveBeenCalled();
    expect(actions.commit).not.toHaveBeenCalled();
  });
});

describe('Import Carry Forward (623cd002) — carry forward only', () => {
  it('refuses a leave history file locally, naming Import Leave History, without calling its server action', async () => {
    const user = userEvent.setup(); wrap(<LeaveBfImport runs={[]} />);
    await user.type(screen.getByRole('textbox'), HISTORY_CSV);
    await user.click(screen.getByRole('button', { name: messages.admin.leaveBfImport.validate }));
    const refusal = screen.getByText(messages.admin.leaveDataImport.wrongTypeCarryForward);
    expect(refusal).toBeVisible();
    expect(refusal.textContent).toContain('Import Leave History');
    expect(actions.bfValidate).not.toHaveBeenCalled();
    expect(actions.bfCommit).not.toHaveBeenCalled();
  });

  it('lists a batch made through the combined screen and offers its Roll back; a rolled-back batch offers none', () => {
    wrap(<LeaveBfImport runs={[pastRun(), pastRun({ id: '8a2b4c6d-1e3f-4a5b-8c7d-9e0f1a2b3c4d', fileName: 'undone.csv', reversedAt: '2026-11-21T02:00:00.000Z' })]} />);
    expect(screen.getByText('Batch 3C1E5A77')).toBeInTheDocument();
    expect(screen.getByText('Batch 8A2B4C6D')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: messages.admin.leaveBfImport.rollback })).toHaveLength(1);
  });

  // A refusal is RETURNED by the action (a production build hides thrown messages); a failure is still thrown.
  it.each(['success', 'refusal', 'failure'] as const)('rolls a past batch back once, with two clicks, holding the control while it runs (%s)', async outcome => {
    const user = userEvent.setup(); wrap(<LeaveBfImport runs={[pastRun()]} />);
    let finish!: () => void;
    actions.reverse.mockImplementation(() => new Promise<{ reversed: number } | { error: string }>((resolve, reject) => {
      finish = () => outcome === 'success' ? resolve({ reversed: 1 })
        : outcome === 'refusal' ? resolve({ error: 'Synthetic rollback refusal' }) : reject(new Error('Synthetic rollback failure'));
    }));
    await user.click(screen.getByRole('button', { name: messages.admin.leaveBfImport.rollback }));
    expect(actions.reverse).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', { name: messages.admin.leaveBfImport.rollbackConfirm });
    await user.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    await act(async () => finish());
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(actions.reverse).toHaveBeenCalledExactlyOnceWith('3c1e5a77-0b2d-4c8e-9f10-2a4b6c8d0e1f');
    if (outcome === 'success') expect(actions.refresh).toHaveBeenCalled();
    else {
      expect(screen.getByText(`Synthetic rollback ${outcome}`)).toBeVisible();
      expect(actions.refresh).not.toHaveBeenCalled();
    }
  });
});
