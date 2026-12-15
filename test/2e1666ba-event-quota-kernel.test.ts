/**
 * 2e1666ba Part 3 — the Event / Lifetime Quota kernel (core/leave-compute.ts), without a database.
 *
 * The approved meaning: leave given per event (a marriage, a bereavement) rather than per leave year. HR sets the
 * days per event, and optionally the most events and the most days over the employee's service. The employee names
 * the event date when applying; every application naming the same date is one event and shares its days.
 *
 * The figures below are worked by hand, independently of the kernel: a 3-day event with at most 2 events and at
 * most 5 days over service.
 */
import { describe, expect, it } from 'vitest';
import {
  EVENT_CYCLE_OVERRIDE,
  eventQuotaConfig,
  eventQuotaRefusal,
  eventQuotaStatus,
  type EventQuotaConfig,
} from '../core/leave-compute';

const MARRIAGE: EventQuotaConfig = { daysPerEvent: 3, maxEvents: 2, maxTotalDays: 5 };
const COMPASSIONATE: EventQuotaConfig = { daysPerEvent: 2, maxEvents: null, maxTotalDays: null };

describe('eventQuotaConfig — only an event-cycle type with days per event has a quota', () => {
  it('reads the three numbers off the row, numerics as strings like Postgres returns them', () => {
    expect(EVENT_CYCLE_OVERRIDE).toBe('event');
    expect(
      eventQuotaConfig({ yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 2, eventMaxTotalDays: '5.00' }),
    ).toEqual(MARRIAGE);
    expect(eventQuotaConfig({ yearCycleOverride: 'event', eventDaysPerEvent: '2.50', eventMaxEvents: null, eventMaxTotalDays: null })).toEqual({
      daysPerEvent: 2.5,
      maxEvents: null,
      maxTotalDays: null,
    });
  });

  it.each([null, 'a2a', 'c2c', 'a2c', 'anniversary'])('a %s cycle has no quota, whatever the columns hold', (cycle) => {
    expect(eventQuotaConfig({ yearCycleOverride: cycle, eventDaysPerEvent: '3', eventMaxEvents: 1, eventMaxTotalDays: '3' })).toBeNull();
  });

  it('an event row without days per event is not a quota (the DB CHECK refuses it anyway)', () => {
    expect(eventQuotaConfig({ yearCycleOverride: 'event', eventDaysPerEvent: null })).toBeNull();
    expect(eventQuotaConfig({ yearCycleOverride: 'event', eventDaysPerEvent: '0' })).toBeNull();
    expect(eventQuotaConfig(undefined)).toBeNull();
  });
});

describe('eventQuotaStatus — per event, maximum events, maximum days over service', () => {
  it('a first event gets the full days per event', () => {
    const s = eventQuotaStatus(MARRIAGE, [], '2026-05-01');
    expect(s).toMatchObject({ eventDate: '2026-05-01', usedThisEvent: 0, eventsUsed: 0, isNewEvent: true, daysUsed: 0, available: 3, limitedBy: null });
    expect(eventQuotaRefusal(s, 3)).toBeNull();
    expect(eventQuotaRefusal(s, 3.5)).toBe('per_event');
  });

  it('applications naming the same date share that event: 2 used of 3 leaves 1', () => {
    const s = eventQuotaStatus(MARRIAGE, [{ eventDate: '2026-05-01', days: 2 }], '2026-05-01');
    expect(s).toMatchObject({ usedThisEvent: 2, eventsUsed: 1, isNewEvent: false, daysUsed: 2, available: 1, limitedBy: 'per_event' });
    expect(eventQuotaRefusal(s, 1)).toBeNull();
    expect(eventQuotaRefusal(s, 1.5)).toBe('per_event');
  });

  it('a second event is allowed, and the lifetime room (5 − 3) caps it below its own 3 days', () => {
    const s = eventQuotaStatus(MARRIAGE, [{ eventDate: '2026-05-01', days: 3 }], '2027-02-10');
    expect(s).toMatchObject({ usedThisEvent: 0, eventsUsed: 1, isNewEvent: true, daysUsed: 3, available: 2, limitedBy: 'max_total_days' });
    expect(eventQuotaRefusal(s, 2)).toBeNull();
    expect(eventQuotaRefusal(s, 3)).toBe('max_total_days');
  });

  it('a third event is refused outright once the most events (2) is reached, even with lifetime days left', () => {
    const uses = [
      { eventDate: '2026-05-01', days: 1 },
      { eventDate: '2027-02-10', days: 1 },
    ];
    const s = eventQuotaStatus(MARRIAGE, uses, '2028-01-01');
    expect(s).toMatchObject({ eventsUsed: 2, isNewEvent: true, daysUsed: 2, available: 0, limitedBy: 'max_events' });
    expect(eventQuotaRefusal(s, 0.5)).toBe('max_events');
    // …while either event already used can still take its remaining days (3 − 1 = 2, lifetime room 5 − 2 = 3).
    const again = eventQuotaStatus(MARRIAGE, uses, '2026-05-01');
    expect(again).toMatchObject({ isNewEvent: false, usedThisEvent: 1, available: 2, limitedBy: 'per_event' });
  });

  it('several applications on one date add up, and other dates count toward the lifetime figures only', () => {
    const s = eventQuotaStatus(
      COMPASSIONATE,
      [
        { eventDate: '2026-03-01', days: 1 },
        { eventDate: '2026-03-01', days: 0.5 },
        { eventDate: '2026-08-15', days: 2 },
      ],
      '2026-03-01',
    );
    expect(s).toMatchObject({ usedThisEvent: 1.5, eventsUsed: 2, daysUsed: 3.5, available: 0.5, limitedBy: 'per_event' });
  });

  it('no limits: every new event gets its full days, however many came before', () => {
    const uses = Array.from({ length: 12 }, (_, i) => ({ eventDate: `2026-${String(i + 1).padStart(2, '0')}-01`, days: 2 }));
    const s = eventQuotaStatus(COMPASSIONATE, uses, '2027-01-01');
    expect(s).toMatchObject({ eventsUsed: 12, daysUsed: 24, available: 2, limitedBy: null });
  });

  it('a null event date asks where a NEW event would stand (the Apply form before a date is entered)', () => {
    expect(eventQuotaStatus(MARRIAGE, [], null)).toMatchObject({ eventDate: null, isNewEvent: true, available: 3 });
    expect(eventQuotaStatus(MARRIAGE, [{ eventDate: '2026-05-01', days: 3 }, { eventDate: '2027-01-01', days: 1 }], null)).toMatchObject({
      available: 0,
      limitedBy: 'max_events',
    });
  });

  it('an event whose days were all given back is not a used event: a cancellation restores the quota', () => {
    const s = eventQuotaStatus(MARRIAGE, [{ eventDate: '2026-05-01', days: 0 }, { eventDate: '2027-02-10', days: 3 }], '2028-01-01');
    expect(s).toMatchObject({ eventsUsed: 1, daysUsed: 3, available: 2, limitedBy: 'max_total_days' });
  });

  it('half days are kept to two decimals', () => {
    const s = eventQuotaStatus({ daysPerEvent: 1.5, maxEvents: null, maxTotalDays: 2 }, [{ eventDate: '2026-01-01', days: 0.5 }], '2026-01-01');
    expect(s).toMatchObject({ usedThisEvent: 0.5, available: 1, limitedBy: 'per_event' });
    expect(eventQuotaRefusal(s, 1)).toBeNull();
    expect(eventQuotaRefusal(s, 1.25)).toBe('per_event');
  });
});
