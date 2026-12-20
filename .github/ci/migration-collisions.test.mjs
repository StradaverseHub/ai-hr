import assert from 'node:assert/strict';
import test from 'node:test';
import {addedEntries, migrationCollisions, migrationNumber, nextFreeSlot} from './check-migration-collisions.mjs';
import {numberingProblems} from './check-migration-order.mjs';

const e = (number, name, offset = 0) => ({idx: number + 3400 + offset, when: 1795495000000 + number + offset, tag: `${number}_${name}`});
const main = [e(7200, 'information_documents'), e(7210, 'access_effective_company')];

test('reads the migration number from the tag', () => {
  assert.equal(migrationNumber('7260_viewer_access_version'), 7260);
  assert.equal(migrationNumber('meta'), null);
});

test('a fresh slot above main and unused elsewhere passes', () => {
  const result = migrationCollisions({base: main, mine: [...main, e(7220, 'movement')], others: []});
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.added.map(entry => entry.tag), ['7220_movement']);
});

test('reusing a number already on main fails, even with a new idx and when', () => {
  const result = migrationCollisions({base: main, mine: [...main, {idx: 99999, when: 1799999999999, tag: '7210_movement'}]});
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /reuses the number of 7210_access_effective_company .* on main/);
});

test('a when at or below main\'s highest fails, as an installation with main would skip it', () => {
  const result = migrationCollisions({base: main, mine: [...main, {idx: 20000, when: main[1].when - 5, tag: '7299_late'}]});
  assert.ok(result.errors.some(error => /at or below main's highest/.test(error)));
});

test('two open PRs on the same slot: the later one fails, the earlier one only warns (7260, 25 Nov 2026)', () => {
  const phase3 = {ref: '#302', openedAt: '2026-11-25T00:42:00Z', entries: [...main, e(7260, 'viewer_access_version')]};
  const leave = {ref: '#305', openedAt: '2026-11-25T01:02:00Z', entries: [...main, e(7260, 'leave_delegated_decision_set')]};
  const later = migrationCollisions({base: main, mine: leave.entries, mineOpenedAt: leave.openedAt, others: [phase3]});
  assert.equal(later.errors.length, 1);
  assert.match(later.errors[0], /reuses the number, idx, when of 7260_viewer_access_version .* on #302, which reserved it first/);
  const earlier = migrationCollisions({base: main, mine: phase3.entries, mineOpenedAt: phase3.openedAt, others: [leave]});
  assert.deepEqual(earlier.errors, []);
  assert.equal(earlier.warnings.length, 1);
  assert.match(earlier.warnings[0], /on #305, opened later/);
});

test('a stacked PR carrying the same migration is not a collision', () => {
  const release6 = {ref: '#300', openedAt: '2026-11-25T00:10:00Z', entries: [...main, e(7240, 'access_visible_employment')]};
  const stacked = [...main, e(7240, 'access_visible_employment'), e(7280, 'leave_delegated_decision_set')];
  const result = migrationCollisions({base: main, mine: stacked, mineOpenedAt: '2026-11-25T02:00:00Z', others: [release6]});
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('a branch with no PR counts as earlier: checking before reserving always fails on a taken slot', () => {
  const branch = {ref: 'origin/claude/assignment-department-index', openedAt: null, entries: [...main, e(7230, 'assignment_index')]};
  const result = migrationCollisions({base: main, mine: [...main, e(7230, 'something_else')], mineOpenedAt: '2026-11-25T09:00:00Z', others: [branch]});
  assert.equal(result.errors.length, 1);
});

test('a slot only another branch\'s entries share with main is not counted against this branch', () => {
  assert.deepEqual(addedEntries(main, [...main, e(7220, 'movement')]).map(entry => entry.tag), ['7220_movement']);
});

test('suggests the next free five-digit slot above every journal seen, on the numbering formula', () => {
  const next = nextFreeSlot([[...main, e(10230, 'holiday_set')], [...main, e(10250, 'on_a_branch')]]);
  assert.deepEqual(next, {number: 10260, idx: 13660, when: 1795495010260, after: '10250_on_a_branch'});
});

test('never suggests the retired 9700 to 9999 range', () => {
  assert.equal(nextFreeSlot([[...main, e(9690, 'last_four_digit')]]).number, 10000);
});

test('the suggested slot passes both this check and the journal order check', () => {
  const landed = [e(9690, 'last_four_digit'), e(10230, 'holiday_set')].map(entry => ({...entry, version: '7', breakpoints: true}));
  const next = nextFreeSlot([landed]);
  const mine = [...landed, {idx: next.idx, when: next.when, tag: `${next.number}_next_change`, version: '7', breakpoints: true}];
  assert.deepEqual(migrationCollisions({base: landed, mine}).errors, []);
  assert.deepEqual(numberingProblems(landed, mine), []);
});

test('two open PRs on the same five-digit number: the later one fails', () => {
  const landed = [...main, e(10230, 'holiday_set')];
  const first = {ref: '#1', openedAt: '2026-12-19T00:00:00Z', entries: [...landed, e(10240, 'first')]};
  const later = migrationCollisions({base: landed, mine: [...landed, e(10240, 'second')], mineOpenedAt: '2026-12-20T00:00:00Z', others: [first]});
  assert.equal(later.errors.length, 1);
  assert.match(later.errors[0], /reuses the number, idx, when of 10240_first/);
});
