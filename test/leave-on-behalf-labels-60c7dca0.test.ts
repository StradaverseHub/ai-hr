/** Board 60c7dca0 — the "on behalf" wording on the employee's trail and in approval history (no database). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { actingDeciderName, approvalProgress, approverLine, type ApprovalTrailFull, type HistoryLineDeps } from '../lib/my-leave-history';
import { actingModeOf, shapeApprovalHistoryItems } from '../lib/approval-history';
import { createNotificationRegistry, type NotificationRecipientReaders, type NotificationSpec } from '../core/notification-registry';

const t = (key: string, values?: Record<string, string | number>) => `${key}${values ? JSON.stringify(values) : ''}`;
const deps: HistoryLineDeps = { t, kindLabel: (k) => (k ? `kind:${k}` : null), fmtInstant: (d) => (d ? d.toISOString().slice(0, 10) : null), listNames: (n) => n.join(' or ') };
const at = new Date('2027-03-02T02:00:00Z');
const trail = (over: Partial<ApprovalTrailFull>): ApprovalTrailFull => ({ status: 'approved', decidedByName: 'Hana', decidedAt: at, singleLevelApproverName: null, steps: [], ...over });

describe('60c7dca0 acting labels', () => {
  it('names the decider with the approver they acted for, and the name alone otherwise', () => {
    expect(actingDeciderName(t, 'Ivan', 'on_behalf', 'Bakri')).toBe('myLeave.actingOnBehalf{"name":"Ivan","approver":"Bakri"}');
    expect(actingDeciderName(t, 'Ivan', 'administrator', 'Bakri')).toBe('myLeave.actingAdministrator{"name":"Ivan","approver":"Bakri"}');
    expect(actingDeciderName(t, 'Ivan', 'delegate', 'Bakri')).toBe('myLeave.actingDelegate{"name":"Ivan","approver":"Bakri"}');
    expect(actingDeciderName(t, 'Bakri', 'assigned', 'Bakri')).toBe('Bakri');
    expect(actingDeciderName(t, 'Ivan', 'on_behalf', null)).toBe('Ivan');
    expect(actingDeciderName(t, 'Ivan', undefined, undefined)).toBe('Ivan');
  });

  it('labels the levels, the final line and the submission on the trail; an old trail reads as before', () => {
    const row = { status: 'approved', appliedOn: at, decidedAt: at };
    const steps = [
      { stepIndex: 0, kind: 'direct_manager', approverName: null, alternateNames: [], status: 'approved', decidedByName: 'Ivan', decidedAt: at, actingMode: 'on_behalf', onBehalfOfName: 'Bakri' },
      { stepIndex: 1, kind: 'hr_admin', approverName: null, alternateNames: [], status: 'approved', decidedByName: 'Hana', decidedAt: at, actingMode: 'assigned', onBehalfOfName: null },
    ];
    const lines = approvalProgress(row, trail({ steps, submittedByName: 'Hana' }), null, deps).map((l) => l.label);
    expect(lines[0]).toBe('myLeave.progressSubmittedOnBehalf{"name":"Hana"}');
    expect(lines[1]).toContain('myLeave.actingOnBehalf');
    expect(lines[2]).toContain('"name":"Hana"');
    expect(lines[2]).not.toContain('acting');
    expect(approverLine(row, trail({ steps }), null, deps)).toBe('myLeave.approvedBy{"name":"Hana"}');
    // A one-level request carries its acting record on the request itself.
    expect(approverLine({ ...row, status: 'rejected' }, trail({ decidedByName: 'Ivan', actingMode: 'on_behalf', onBehalfOfName: 'Bakri' }), null, deps))
      .toBe('myLeave.rejectedBy{"name":"myLeave.actingOnBehalf{\\"name\\":\\"Ivan\\",\\"approver\\":\\"Bakri\\"}"}');
    const old = approvalProgress(row, trail({ steps: steps.map(({ actingMode: _a, onBehalfOfName: _o, ...s }) => s) }), null, deps).map((l) => l.label);
    expect(old[0]).toBe('myLeave.progressSubmitted');
    expect(old.join(' ')).not.toContain('acting');
  });

  it('reads the acting mode from a decision payload and only from a known value', () => {
    expect(actingModeOf({ actingMode: 'on_behalf' })).toBe('on_behalf');
    expect(actingModeOf({ actingMode: 'nonsense' })).toBeNull();
    expect(actingModeOf(null)).toBeNull();
    const base = { id: 'e1', aggregateType: 'leave-request', eventType: 'leave-request.step.approved', occurredAt: at, subjectName: 'Aina', deciderName: 'Ivan', isAuto: false, onBehalfOfName: 'Bakri' };
    expect(shapeApprovalHistoryItems([{ ...base, payload: { actingMode: 'on_behalf' } }])[0]).toMatchObject({ actingMode: 'on_behalf', onBehalfOfName: 'Bakri' });
    expect(shapeApprovalHistoryItems([{ ...base, payload: {} }])[0]).not.toHaveProperty('actingMode');
  });

  // 8c6b510b revision 2: the note is not asked for any more, but an event from before may still be waiting to be sent.
  it.each([
    ['leave-request.on-behalf-decided', { startDate: '2027-03-01', endDate: '2027-03-02' }, 'a leave application (2027-03-01 → 2027-03-02)'],
    ['leave-cancellation.on-behalf-decided', { cancelDates: ['2027-03-02'] }, 'a request to cancel leave on 2027-03-02'],
  ])('%s: the approver’s notice ends with the note it has, and with nothing when it has none', (eventType, about, what) => {
    // Every recipient port answers nobody; only what the notice says is read here.
    const nobody: () => unknown = () => nobody;
    const readers = new Proxy({}, { get: () => nobody, getOwnPropertyDescriptor: () => ({ value: nobody, configurable: true, enumerable: true, writable: true }) }) as NotificationRecipientReaders<unknown>;
    const { render } = createNotificationRegistry(readers)[eventType] as NotificationSpec<unknown>;
    const body = (decision: string, note: Record<string, unknown>) => render({ decision, ...about, ...note }, { aggregateId: '8c6b510b-0000-4000-8000-000000000001', subjectEmploymentId: null }).body;
    for (const decision of ['approved', 'rejected']) {
      const sentence = `HR ${decision} ${what} that was waiting for you, on your behalf.`;
      for (const none of [{}, { actingNote: '' }, { actingNote: null }]) expect(body(decision, none), JSON.stringify(none)).toBe(sentence);
      expect(body(decision, { actingNote: 'Away until Monday' })).toBe(`${sentence} Note: Away until Monday`);
    }
  });

  it('asks for no reason for acting in any language, and says so where permissions are explained', () => {
    const words = { en: 'note', ms: 'nota', ta: 'குறிப்பு', th: 'หมายเหตุ', vi: 'ghi chú', zh: '备注' };
    for (const [locale, note] of Object.entries(words)) {
      const messages = JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${locale}.json`), 'utf8'));
      expect(Object.keys({ ...messages.leaveOnBehalf, ...messages.leaveOnBehalf.errors }).filter((key) => key.startsWith('note')), locale).toEqual([]);
      expect(messages.admin.users.scope.leaveApproveOnBehalf, locale).not.toContain(note);
      // The label of a note that was stored before stays, in the same words.
      expect(messages.admin.leaveManagement.history.actingNote.toLowerCase(), locale).toContain(note);
    }
  });

  it('has every new message in all six locales', () => {
    const keys = ['nav.leaveRequestOnBehalf', 'nav.leaveApproveOnBehalf', 'approvalHistory.acting.on_behalf', 'approvalHistory.acting.administrator',
      'approvalHistory.acting.delegate', 'leave.myLeave.progressSubmittedOnBehalf', 'leave.myLeave.actingOnBehalf', 'leaveOnBehalf.submittedOnBehalfBy',
      'leaveOnBehalf.errors.submitter', 'leaveOnBehalf.errors.isApprover', 'admin.users.scope.leaveApproveOnBehalf'];
    for (const locale of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const messages = JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${locale}.json`), 'utf8'));
      for (const key of keys) {
        const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], messages);
        expect(typeof value, `${locale} ${key}`).toBe('string');
      }
    }
  });
});
