/**
 * The Node half of the opt-in test clock (see test/fake-clock.ts). Plain JavaScript so a child Node process can
 * preload it (test/fake-clock-preload.mjs) without the test transformer: a product script spawned by a test must
 * read the same day as the test that spawned it.
 *
 * Replaces globalThis.Date with a view of the real Date shifted by `offsetMs`. Only the no-argument forms read
 * the clock (`new Date()`, `Date()`, `Date.now()`); every explicit date (`new Date('2026-12-01')`, `Date.UTC`,
 * `Date.parse`) is untouched. Instances are real Dates: same prototype, `instanceof Date` holds, and
 * `value.constructor === Date` holds because the shared prototype's constructor points at the view.
 *
 * `Date.now` stays replaceable exactly as on the real constructor, so `vi.spyOn(Date, 'now')` and its restore
 * work. As on the real Date, a replaced `Date.now` does not change what `new Date()` reads.
 *
 * Idempotent for the same offset; a second, different offset is refused rather than stacked.
 */
export function installShiftedDate(offsetMs) {
  if (!Number.isSafeInteger(offsetMs)) throw new Error('Fake test clock offset must be a whole number of milliseconds');
  const current = globalThis.Date;
  if (current.aihrRealDate) {
    if (current.aihrOffsetMs !== offsetMs) throw new Error('A different fake test clock is already installed');
    return;
  }
  const Real = current;
  const clock = () => Real.now() + offsetMs;
  let now = clock;
  const shifted = new Proxy(Real, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length === 0 ? [clock()] : args, newTarget === shifted ? target : newTarget);
    },
    apply() {
      return new Real(clock()).toString();
    },
    get(target, property) {
      if (property === 'now') return now;
      if (property === 'aihrRealDate') return Real;
      if (property === 'aihrOffsetMs') return offsetMs;
      return Reflect.get(target, property, target);
    },
    // A subclass's static assignment (vitest's fake-timer Date extends the global one and sets `isFake`, `now`)
    // walks up to this trap with ITSELF as receiver; it must land on that subclass, never on the real Date.
    set(target, property, value, receiver) {
      if (receiver !== shifted) return Reflect.set(target, property, value, receiver);
      if (property === 'now') { now = value; return true; }
      return Reflect.set(target, property, value, target);
    },
    getOwnPropertyDescriptor(target, property) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
      return property === 'now' && descriptor ? { ...descriptor, value: now } : descriptor;
    },
    defineProperty(target, property, descriptor) {
      if (property === 'now' && 'value' in descriptor) { now = descriptor.value; return true; }
      return Reflect.defineProperty(target, property, descriptor);
    },
  });
  Object.defineProperty(Real, SHIFTED, { value: shifted, configurable: true, enumerable: false, writable: false });
  Object.defineProperty(Real.prototype, 'constructor', { value: shifted, writable: true, configurable: true, enumerable: false });
  globalThis.Date = shifted;
}

const SHIFTED = Symbol.for('aihr.fakeTestClock.shiftedDate');

/**
 * Put the shifted Date back if something restored the ORIGINAL real Date over it, and report whether it did.
 * vitest's `vi.setSystemTime` without fake timers installs its own mock Date and `vi.useRealTimers()` then
 * restores the real Date it captured when it loaded — before the shifted one existed — so every later case in
 * that file would read the real day while PostgreSQL reads the fake one. Only that exact case is undone: a Date
 * a test has deliberately mocked or faked (anything other than the original) is left alone.
 */
export function reinstateShiftedDate() {
  const current = globalThis.Date;
  const shifted = Object.hasOwn(current, SHIFTED) ? current[SHIFTED] : undefined;
  if (!shifted || shifted === current) return false;
  Object.defineProperty(current.prototype, 'constructor', { value: shifted, writable: true, configurable: true, enumerable: false });
  globalThis.Date = shifted;
  return true;
}
