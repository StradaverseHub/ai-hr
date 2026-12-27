import 'server-only';
/**
 * a32e894e revision 4 — WHICH LEAVE TYPE A LEAVE CONFIGURATION ADDRESS OPENS. The four steps of a leave type share this
 * one read: the header, the browser title, and whether the address names a leave type of this organisation at all (null
 * when it does not). `cache` keeps it at one statement for a request that draws both the title and the page.
 *
 * Guard: `requireAdmin()`, the gate of every Leave Configuration screen, asked here as well because the browser title is
 * built before the page is.
 */
import { cache } from 'react';
import type { Metadata } from 'next';
import { requireAdmin } from '@/lib/authz';
import { leaveTypeScreenIdentity, type LeaveTypeScreenIdentity } from '@/core/read';
import { leaveTypeIdFrom } from '@/lib/leave-configuration-tabs';
import { leaveTypeIs, replacementLeaveSetup, type ReplacementLeaveSetup } from '@/packs/leave/service';

const readIdentity = cache(async (leaveTypeId: string): Promise<LeaveTypeScreenIdentity | null> =>
  leaveTypeScreenIdentity(await requireAdmin(), { leaveTypeId }));

/** The leave type an address value names, or null for a value that names none. */
export async function leaveTypeOfAddress(value: unknown): Promise<LeaveTypeScreenIdentity | null> {
  const id = leaveTypeIdFrom(value);
  return id ? readIdentity(id) : null;
}

/** Asked once per leave type read: the header, the page and the links at its foot each need it (ef42c78b). */
const replacementSetups = new WeakMap<LeaveTypeScreenIdentity, Promise<ReplacementLeaveSetup | null>>();

/** b3a88b4c — "Follow RL Credit" and the settings Replacement Leave has of its own, one read for the header and the page.
 *  Null for every other leave type (nothing is read) and on an account without Replacement Credit. */
export async function replacementSetupOf(type: LeaveTypeScreenIdentity): Promise<ReplacementLeaveSetup | null> {
  if (!leaveTypeIs(type, 'replacement')) return null;
  let setup = replacementSetups.get(type);
  if (!setup) {
    setup = requireAdmin().then((s) => replacementLeaveSetup(s, { leaveTypeId: type.id }));
    replacementSetups.set(type, setup);
  }
  return setup;
}

/** The browser title of a leave type's screen: its name. Without a leave type the page keeps the application's title. */
export async function leaveTypeMetadata(searchParams: Promise<{ leaveType?: string }>): Promise<Metadata> {
  const type = await leaveTypeOfAddress((await searchParams).leaveType);
  return type ? { title: type.name } : {};
}
