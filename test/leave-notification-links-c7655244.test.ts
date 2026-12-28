/** c7655244 — a leave decision's notification opens the application it is about, on Leave › Approval Status
 *  (/leave/approval-status?request=<id>): approved, partly approved, not approved, and a cancellation approved or not.
 *  Before, the decisions opened /me and the cancellations Leave Request. No database: the recipes' own render. */
import { describe, expect, it } from 'vitest';
import { createNotificationRegistry, type EventRef, type NotificationRecipientReaders, type NotificationSpec } from '../core/notification-registry';

// Every recipient port answers nobody; only what the recipes render is read here. A port that is a factory (approvalChase)
// answers a port in turn, so one function that returns itself stands in for all of them.
const nobody: () => unknown = () => nobody;
const readers = new Proxy({}, {
  get: () => nobody,
  getOwnPropertyDescriptor: () => ({ value: nobody, configurable: true, enumerable: true, writable: true }),
}) as NotificationRecipientReaders<unknown>;
const registry = createNotificationRegistry(readers);
const recipe = (eventType: string): NotificationSpec<unknown> => {
  const found = registry[eventType];
  expect(found, eventType).toBeTruthy();
  return (Array.isArray(found) ? found[0] : found)!;
};
const REQUEST = '0C4A7100-0000-4000-8000-0000000000AB';
const CANCELLATION = '0c4a7100-0000-4000-8000-0000000000cd';
const at = (aggregateId: string): EventRef => ({ aggregateId, subjectEmploymentId: '0c4a7100-0000-4000-8000-000000000001' });
const OPENS = `/leave/approval-status?request=${REQUEST.toLowerCase()}`;

describe('c7655244 · leave notifications open the application on Approval Status', () => {
  it.each([
    ['leave-request.approved', {}],
    ['leave-request.approved', { mixed: true }],
    ['leave-request.rejected', {}],
  ] as const)('%s %j: the application is the event’s own', (eventType, payload) => {
    expect(recipe(eventType).render(payload, at(REQUEST)).linkPath).toBe(OPENS);
  });

  it.each(['leave-cancellation.approved', 'leave-cancellation.rejected'])('%s: the application the cancellation was asked on', (eventType) => {
    // The event is the cancellation's; the application is in its payload.
    expect(recipe(eventType).render({ leaveRequestId: REQUEST, cancelDates: ['2026-01-05'] }, at(CANCELLATION)).linkPath).toBe(OPENS);
  });

  it('with no usable application id, the list itself — never a link built from whatever the payload held', () => {
    for (const leaveRequestId of [undefined, null, 'x', '../../admin', `${REQUEST}&hStatus=all`]) {
      expect(recipe('leave-cancellation.approved').render({ leaveRequestId }, at(CANCELLATION)).linkPath, String(leaveRequestId)).toBe('/leave/approval-status');
    }
    expect(recipe('leave-request.rejected').render({}, at('not-an-id')).linkPath).toBe('/leave/approval-status');
  });
});
