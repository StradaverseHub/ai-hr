'use server';
/**
 * WP-B2 — Leaders screen actions. Each one calls the leader seat service as the signed-in viewer and returns
 * the service's own refusal as text: authority is decided there (and by RLS), never here.
 */
import { revalidatePath } from 'next/cache';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import * as perf from '@/packs/performance/service';
import type { LeftOutView } from '@/packs/performance/onehr/leader-seat-model';
import type { ActionResult, GeneratedScopesView, GroupMemberView, HodPreviewView, LeaderSeatKind, LineKind, PersonLinePreviewView, PersonLineView } from './model';

const PATH = '/performance/leaders';
async function run<T>(write: boolean, body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await body();
    if (write) revalidatePath(PATH);
    return { ok: true, data };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export type HodChangeRequest = { subjectEmploymentIds: string[]; hodEmploymentId: string | null };

export async function previewHodChangeAction(input: HodChangeRequest): Promise<ActionResult<HodPreviewView>> {
  const s = await getSession();
  return run(false, async () => {
    const plan = await perf.previewHodChange(s, { subjectEmploymentIds: input.subjectEmploymentIds, hodEmploymentId: input.hodEmploymentId });
    return {
      rows: plan.rows.map((r) => ({ subjectEmploymentId: r.subjectEmploymentId, subjectName: r.subjectName, subjectEmployeeCode: r.subjectEmployeeCode, companyName: r.companyName, departmentName: r.departmentName, currentHodName: r.currentHodName, nextHodName: r.nextHodName })),
      unchanged: plan.unchanged, selfExcluded: plan.selfExcluded, blockers: plan.blockers, warnings: plan.warnings, fingerprint: plan.fingerprint,
    };
  });
}

export async function applyHodChangeAction(input: HodChangeRequest & { fingerprint: string; acknowledged: boolean; overrideReason?: string }): Promise<ActionResult<{ changed: number; leftOut: LeftOutView[] }>> {
  const s = await getSession();
  return run(true, async () => {
    const r = await perf.applyHodChange(s, {
      subjectEmploymentIds: input.subjectEmploymentIds, hodEmploymentId: input.hodEmploymentId, fingerprint: input.fingerprint,
      acknowledged: input.acknowledged, overrideReason: input.overrideReason?.trim() || undefined,
    });
    return { changed: r.changed, leftOut: await perf.explainLeftOut(s, r.leftOut.map((l) => ({ reason: l.hodIsCalibrator ? 'locked_calibrator_review' : 'locked_department_review', employmentIds: [l.employmentId] }))) };
  });
}

export async function appointLeaderSeatAction(input: { seatType: LeaderSeatKind; companyId: string | null; calibrationGroupId: string | null; holderEmploymentId: string; expectedHolderEmploymentId: string | null }): Promise<ActionResult<{ unchanged: boolean; note: string | null }>> {
  const s = await getSession();
  return run(true, async () => {
    const r = await perf.appointLeaderSeat(s, { seatType: input.seatType, companyId: input.companyId, calibrationGroupId: input.calibrationGroupId, holderEmploymentId: input.holderEmploymentId, expectedHolderEmploymentId: input.expectedHolderEmploymentId });
    return { unchanged: r.unchanged, note: ('note' in r ? r.note : null) ?? null };
  });
}

export async function endLeaderSeatAction(seatId: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.endLeaderSeat(s, seatId); return null; });
}

export async function createCalibrationGroupAction(name: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.createCalibrationGroup(s, { name }); return null; });
}

export async function renameCalibrationGroupAction(groupId: string, name: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.renameCalibrationGroup(s, groupId, { name }); return null; });
}

export async function retireCalibrationGroupAction(groupId: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.retireCalibrationGroup(s, groupId); return null; });
}

export async function calibrationGroupMembersAction(groupId: string): Promise<ActionResult<GroupMemberView[]>> {
  const s = await requireOnehrAdminAccess();
  return run(false, async () => (await perf.listCalibrationGroupMembers(s, groupId)).map((m) => ({ id: m.id, employmentId: m.employmentId, name: m.name, employeeCode: m.employeeCode })));
}

export async function addCalibrationGroupMembersAction(groupId: string, employmentIds: string[]): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.addCalibrationGroupMembers(s, groupId, { employmentIds }); return null; });
}

export async function endCalibrationGroupMemberAction(memberId: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.endCalibrationGroupMember(s, memberId); return null; });
}

/** Cycle administration: one anchored calibration scope per leader, idempotent; returns the counts. */
export async function generateCalibrationScopesAction(cycleId: string): Promise<ActionResult<GeneratedScopesView>> {
  const s = await getSession();
  try {
    const r = await perf.generateCalibrationScopes(s, cycleId);
    revalidatePath(`/performance/${cycleId}`);
    const leftOut = await perf.explainLeftOut(s, r.skipped);
    const added = r.extended.reduce((n, e) => n + e.added, 0);
    return { ok: true, data: { created: r.created.length, extended: r.extended.length, added, skipped: r.skipped.length, people: r.created.reduce((n, c) => n + c.people, 0) + added, leftOut } };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

type LineRequest = { subjectEmploymentId: string; kind: LineKind };

export async function readPersonLineAction(input: LineRequest): Promise<ActionResult<PersonLineView>> {
  const s = await getSession();
  return run(false, () => perf.readPersonLine(s, input));
}

export async function previewPersonLineAction(input: LineRequest & { managerEmploymentId: string }): Promise<ActionResult<PersonLinePreviewView>> {
  const s = await getSession();
  return run(false, () => perf.previewPersonLine(s, input));
}

export async function applyPersonLineAction(input: LineRequest & { managerEmploymentId: string; expectedManagerEmploymentId: string | null; reason: string }): Promise<ActionResult<{ moved: number }>> {
  const s = await getSession();
  return run(true, () => perf.applyPersonLine(s, input));
}

export async function setLeaderSwitchAction(input: { ability: string; on: boolean }): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.setLeaderSwitch(s, input); return null; });
}

export async function saveChairAction(input: { was: string; chair?: string | null; team?: string[]; filters?: string[] }): Promise<ActionResult<string>> {
  const s = await getSession();
  return run(true, () => perf.saveChair(s, input));
}

export async function changeChairMemberAction(input: { was: string; action: 'add' | 'kind' | 'remove'; leader: string; kind?: string }): Promise<ActionResult<string>> {
  const s = await getSession();
  return run(true, () => perf.changeChairMember(s, input));
}

export async function joinCalibrationUnitsAction(groupId: string, companyIds: string[], was: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.joinCalibrationGroupUnits(s, groupId, { companyIds, was }); return null; });
}

export async function takeOutCalibrationUnitAction(groupId: string, companyId: string, was: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.takeOutCalibrationGroupUnit(s, groupId, { companyId, was }); return null; });
}

export async function setCalibrationRulesAction(groupId: string, share: number, was: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.setCalibrationGroupRules(s, groupId, { share, was }); return null; });
}

export async function joinUnitsAction(cycleId: string, companyIds: string[], leadId: string, curveId: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.joinUnits(s, cycleId, { companyIds, leadId, curveId }); return null; });
}

export async function separateUnitsAction(cycleId: string, leadId: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.separateUnits(s, cycleId, leadId); return null; });
}

/** Makes a calibration group inside a unit, or saves the whole of one that exists. */
export async function saveBuGroupAction(group: { groupId?: string; companyId: string; name: string; calibratorId: string; employmentIds: string[] }): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.saveBuGroup(s, group); return null; });
}

export async function endBuGroupAction(groupId: string): Promise<ActionResult> {
  const s = await getSession();
  return run(true, async () => { await perf.endBuGroup(s, groupId); return null; });
}
