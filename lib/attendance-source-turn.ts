/**
 * Board 3eb2a3f8: a routing-version-4 level with `sequentialSources` runs source by source. The level's mode is the
 * condition within each source (any_one: one approval from that source; all_required: every person in it), and the
 * next source becomes active only when the previous one has met it. This is a read projection of the database owner
 * (10340 app.attendance_workflow_v3_outstanding / app.attendance_workflow_v3_completed); it decides nothing.
 * Dependency-free so client components and server module graphs can both use it.
 */
export type AttendanceSourceTurnStage = {
  mode?: string;
  sequentialSources?: boolean;
  approvers: readonly { slot?: string; sourceIndex?: number; kind?: string }[];
};
export type AttendanceSourceTurnDecision = { participantSlot: string; decision: string };
export type AttendanceSourceTurn = {
  /** Frozen sourceIndex of the source whose people may act now; null once the level is complete or rejected. */
  activeSource: number | null;
  /** Undecided slots of the active source. */
  activeSlots: string[];
  /** Slots whose source is done without their decision (another person of an any-one source approved). */
  notRequiredSlots: string[];
  complete: boolean;
  rejected: boolean;
};

export function attendanceStageBySource(stage: { mode?: string; sequentialSources?: boolean } | null | undefined): boolean {
  return stage?.sequentialSources === true && stage.mode !== 'sequential';
}

/** The frozen approvers grouped by source, in source order; each group keeps its listed order. */
export function attendanceSourceGroups(stage: AttendanceSourceTurnStage): { sourceIndex: number; slots: string[] }[] {
  const groups = new Map<number, string[]>();
  for (const approver of stage.approvers) {
    if (!approver.slot || approver.kind === 'hr_admin') continue;
    const index = approver.sourceIndex ?? 0;
    groups.set(index, [...(groups.get(index) ?? []), approver.slot]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([sourceIndex, slots]) => ({ sourceIndex, slots }));
}

export function attendanceSourceTurn(stage: AttendanceSourceTurnStage, decisions: readonly AttendanceSourceTurnDecision[]): AttendanceSourceTurn {
  const groups = attendanceSourceGroups(stage);
  const approved = new Set(decisions.filter(d => d.decision === 'approved').map(d => d.participantSlot));
  const decided = new Set(decisions.map(d => d.participantSlot));
  const rejected = decisions.some(d => d.decision === 'rejected');
  const done = (slots: string[]) => stage.mode === 'any_one' ? slots.some(slot => approved.has(slot)) : slots.every(slot => approved.has(slot));
  const active = rejected ? undefined : groups.find(group => !done(group.slots));
  const notRequiredSlots = rejected ? [] : groups.filter(group => group !== active && done(group.slots)).flatMap(group => group.slots.filter(slot => !decided.has(slot)));
  return {
    activeSource: active ? active.sourceIndex : null,
    activeSlots: active ? active.slots.filter(slot => !decided.has(slot)) : [],
    notRequiredSlots,
    complete: !rejected && groups.length > 0 && !active,
    rejected,
  };
}

/**
 * 1d8bcf8e — the slots a frozen level still asks once `slot` has approved, for the words that say who comes next; empty when
 * that approval completes the level. Everyone is asked at once only by routing version 4; version 3 asks in listed order.
 */
export function attendanceAskedAfter(stage: AttendanceSourceTurnStage, slot: string, decisions: readonly AttendanceSourceTurnDecision[], routingVersion: number): string[] {
  const after = [...decisions, { participantSlot: slot, decision: 'approved' }];
  if (attendanceStageBySource(stage)) return attendanceSourceTurn(stage, after).activeSlots;
  if (stage.mode === 'any_one') return [];
  const open = stage.approvers.flatMap(approver => approver.slot && !after.some(d => d.participantSlot === approver.slot) ? [approver.slot] : []);
  return routingVersion === 4 && stage.mode === 'all_required' ? open : open.slice(0, 1);
}

/** The attendanceHistory key that names how a frozen level decides. */
export type AttendanceModeLabelKey = 'modeSequential' | 'modeAllRequired' | 'modeAnyOne' | 'modeAllRequiredBySource' | 'modeAnyOneBySource';
export function attendanceModeLabelKey(stage: { mode?: string; sequentialSources?: boolean }): AttendanceModeLabelKey {
  if (attendanceStageBySource(stage)) return stage.mode === 'all_required' ? 'modeAllRequiredBySource' : 'modeAnyOneBySource';
  return stage.mode === 'sequential' ? 'modeSequential' : stage.mode === 'all_required' ? 'modeAllRequired' : 'modeAnyOne';
}
