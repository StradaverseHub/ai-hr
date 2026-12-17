/**
 * 16282297 phase B — THE NEW LEAVE TYPE'S SET-UP: Basic Leave Info → Entitlement Tables → Review.
 *
 * It is drawn by the leave type screen itself (`/admin/leave-config/types`), not by a route of its own, when the
 * address names a type to set up: `?setup=<id>&step=basic|tables|review`. So it needs no new permission, menu row or
 * map entry: it is the screen where "+ Add New Leave" was pressed, behind the same guard.
 *
 * The step lives in the address, never in browser storage, so Back, Next, a reload and a shared link all open the
 * same step, and leaving part-way keeps whatever was saved: each step saves through the leave type's own writers
 * before it moves on. Pure: shared by the server page, the client steps and the redirects (app/admin/_redirects.ts).
 */
export const LEAVE_TYPES_SCREEN = '/admin/leave-config/types';

export const LEAVE_TYPE_SETUP_STEPS = ['basic', 'tables', 'review'] as const;
export type LeaveTypeSetupStep = (typeof LEAVE_TYPE_SETUP_STEPS)[number];

/** An unknown or missing step opens the first one. */
export function leaveTypeSetupStep(raw: unknown): LeaveTypeSetupStep {
  return (LEAVE_TYPE_SETUP_STEPS as readonly unknown[]).includes(raw) ? (raw as LeaveTypeSetupStep) : 'basic';
}

/**
 * One step's address. `extra` adds query parameters after `setup` and `step` (a table being edited, a toast, an
 * error), and `anchor` a fragment. The leave type id is a value the caller holds, never a URL a form supplied.
 */
export function leaveTypeSetupHref(
  leaveTypeId: string,
  step: LeaveTypeSetupStep,
  extra?: Readonly<Record<string, string | null | undefined>>,
  anchor?: string,
): string {
  const q = new URLSearchParams({ setup: leaveTypeId, step });
  for (const [k, v] of Object.entries(extra ?? {})) if (v != null && v !== '') q.set(k, v);
  return `${LEAVE_TYPES_SCREEN}?${q.toString()}${anchor ? `#${anchor}` : ''}`;
}
