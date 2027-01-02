/** The approved upgrade list against the steps in the repository. No database. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { APPROVED_UPGRADE_TAIL, assertApprovedUpgradeTail } from './helpers/approved-upgrade';

const { entries } = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };

it('ends with the last step of the journal', () => {
  const last = entries.at(-1)!;
  expect(APPROVED_UPGRADE_TAIL.at(-1)).toEqual({ idx: last.idx, when: last.when, tag: last.tag });
});

it('has every step since the base, each with the hash of its file', () => assertApprovedUpgradeTail(entries));
