'use client';
/**
 * 10581fd1 — THE CHOICES ONE STEP MAKES AND ANOTHER DEPENDS ON, WHILE THEY ARE NOT SAVED YET. The steps of a leave type stay open
 * together and are saved together, so a card has to go by what HR chose a moment ago on another step, not by what is stored:
 *
 *   · Entitlement Type (Basic Information). With No Balance chosen, the settings such a leave type does not have are out of use on every
 *     step (`needsBalance` of tab-save.tsx, D6), and Allow Unpaid Leave says what it means for the chosen type;
 *   · Allow Unpaid Leave (Leave Policy). The question about paid and unpaid days, asked once a Save, goes by the box and the type as
 *     both are when HR presses Save, whichever was changed last.
 *
 * Only what is on the screen is kept here. The server judges a Save on what it writes (core/leave-type-tab-save.ts).
 */
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LeaveEntitlementType } from '@/lib/leave-entitlement-type';

type Choices = {
  /** Entitlement Type as saved, and as it is chosen on the screen now. */
  stored: LeaveEntitlementType;
  chosen: LeaveEntitlementType;
  choose: (type: LeaveEntitlementType) => void;
  /** The Allow Unpaid Leave box as it stands on Leave Policy; null while that box is not on the screen. */
  unpaidBox: { current: { ticked: boolean; changed: boolean } | null };
};

const ALONE: Choices = { stored: 'balance', chosen: 'balance', choose: () => {}, unpaidBox: { current: null } };
const ChoicesContext = createContext<Choices>(ALONE);

export function LeaveTypeChoices({ stored, children }: { stored: LeaveEntitlementType; children: ReactNode }) {
  // A choice belongs to what was stored when it was made: saved, or stored anew by somebody else, it starts again from there.
  const [choice, setChoice] = useState({ stored, chosen: stored });
  if (choice.stored !== stored) setChoice({ stored, chosen: stored });
  const unpaidBox = useRef<{ ticked: boolean; changed: boolean } | null>(null);
  const value = useMemo<Choices>(
    () => ({ stored, chosen: choice.chosen, choose: (chosen) => setChoice((now) => (now.chosen === chosen ? now : { ...now, chosen })), unpaidBox }),
    [stored, choice.chosen],
  );
  return <ChoicesContext.Provider value={value}>{children}</ChoicesContext.Provider>;
}

export const useChosenEntitlementType = () => useContext(ChoicesContext);
