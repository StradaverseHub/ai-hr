'use server';
// The Group Chief's page actions. The seat is checked again on the server each time; each resolves to the words to show.
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/auth/require-module';
import type { Band } from '@/packs/performance/onehr/core-bands';
import {
  lockGroupChiefPeople, moveGroupChiefBand, resetGroupChiefTable, type GroupChiefDeps, type GroupChiefResult,
} from '@/packs/performance/onehr/yearend-calib-group-chief';
import { withGroupChiefDeps } from '@/packs/performance/onehr/yearend-calib-host';
import type { CalibAxis } from '@/packs/performance/onehr/yearend-released-band';

const NOT_YOURS = "You can't do this.";
const FAILED = "That change wasn't saved. Refresh the page and try again.";
const asAxis = (axis: CalibAxis): CalibAxis => (axis === 'pot' ? 'pot' : 'pm');

async function run(groupId: number, fn: (tx: Parameters<Parameters<typeof withGroupChiefDeps>[2]>[0], deps: GroupChiefDeps) => Promise<GroupChiefResult>): Promise<string> {
  await requireModule('performance');
  try {
    const done = await withGroupChiefDeps(groupId, {}, (tx, deps) => fn(tx, deps));
    if (!done) return NOT_YOURS;
    if (!done.ok) return done.error;
    revalidatePath('/performance/yearend/group-chief');
    return done.message;
  } catch (error) {
    console.error(error);
    return FAILED;
  }
}

export async function moveBand(groupId: number, axis: CalibAxis, subjectId: number, band: Band, remark: string): Promise<string> {
  return run(groupId, (tx, deps) => moveGroupChiefBand(tx, deps, asAxis(axis), subjectId, band, remark));
}

export async function resetTable(groupId: number, axis: CalibAxis): Promise<string> {
  return run(groupId, (tx, deps) => resetGroupChiefTable(tx, deps, asAxis(axis)));
}

export async function lockPeople(groupId: number, axis: CalibAxis, subjectIds: number[]): Promise<string> {
  return run(groupId, (tx, deps) => lockGroupChiefPeople(tx, deps, asAxis(axis), subjectIds));
}
