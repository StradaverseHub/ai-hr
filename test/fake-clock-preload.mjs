/**
 * Child-process half of the opt-in test clock (test/fake-clock.ts). A test worker that installs the fake clock
 * adds this file to NODE_OPTIONS with the exact offset it uses, so a Node process it spawns (a product script, a
 * CLI under test) reads the same day instead of the real one. Without the offset variable it does nothing.
 */
import { installShiftedDate } from './fake-clock-shift.mjs';

const offset = process.env.AIHR_TEST_FAKE_CLOCK_OFFSET_MS;
if (offset) installShiftedDate(Number(offset));
