import { firstConversionTables, type ReplacementCreditRules } from '../../lib/replacement-credit-conversion';

/** A company still on its first version: half a day from one length, a whole day from another, on every kind of day. */
export const twoStepRules = (halfDay = 240, fullDay = 480, breakMinutes = 0, graceMinutes = 0): ReplacementCreditRules => ({
  extendedBreakMinutes: breakMinutes,
  extendedGraceMinutes: graceMinutes,
  versions: [{ id: null, startsOn: null, tables: firstConversionTables(halfDay, fullDay) }],
});
