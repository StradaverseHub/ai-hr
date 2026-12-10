import {
  tbFullAxisRefusal, tbLimitLockRefusal, tbRatioBgLockRefusal, tbRatioCheck, tbRatioMoveRefusal,
  type TbAdmin, type TbCtx, type TbEntry, type TbPorts, type TbRow,
} from './yearend-tbox-enforce-model';
import { ratioScopes, type TbSettingsStore } from './yearend-tbox-limits-service';

// Year-End slice 3a-ii: the enforcement entry points. Each reads the limits' scopes ONCE (one store read) and hands the pure model its ports;
// a reader never takes more than that one read, however many units the box holds.

export async function checkTbRatio(store: TbSettingsStore, p: TbPorts, ctx: TbCtx, rows: readonly TbRow[], tier?: string | null): Promise<Record<string, TbEntry>> {
  return tbRatioCheck(p, await ratioScopes(store), ctx, rows, tier);
}
export async function limitLockRefusal(store: TbSettingsStore, p: TbPorts, tier: string, ctx: TbCtx, units?: string[] | null, lifted?: Record<string, unknown>[] | null): Promise<string> {
  return tbLimitLockRefusal(p, await ratioScopes(store), tier, ctx, units, lifted);
}
export async function ratioBgLockRefusal(store: TbSettingsStore, p: TbPorts, u: TbAdmin | null, bg: string, lifted?: Record<string, unknown>[] | null): Promise<string> {
  return tbRatioBgLockRefusal(p, await ratioScopes(store), u, bg, lifted);
}
export async function fullAxisRefusal(store: TbSettingsStore, p: TbPorts, u: TbAdmin | null, bg: string, subjectId: string | null | undefined, perf?: string | null, pot?: string | null): Promise<string> {
  return tbFullAxisRefusal(p, await ratioScopes(store), u, bg, subjectId, perf, pot);
}
export async function ratioMoveRefusal(store: TbSettingsStore, p: TbPorts, ctx: TbCtx, tier: string, rows: readonly TbRow[], subjectId: string, newPerf?: string | null, newPot?: string | null): Promise<string> {
  return tbRatioMoveRefusal(p, await ratioScopes(store), ctx, tier, rows, subjectId, newPerf, newPot);
}
