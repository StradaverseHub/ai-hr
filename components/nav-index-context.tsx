'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {useShellApprovalFacts} from '@/components/shell-approval-facts';

/**
 * Atelier round 1 — THE NAV INDEX: the destinations the rail is showing THIS viewer, published by
 * components/sidebar.tsx for consumers outside the rail: the command bar's "Go to" list, the
 * breadcrumb and permission-filtered Contract module tabs.
 *
 * ONE SOURCE. The rail already resolves which rows exist (role gates, module entitlements, onboarding
 * access) from the layout's props; this context carries that RESULT, never a second filter. So the palette
 * can never offer a destination the rail hides, and every destination still enforces its own route guard.
 * Labels arrive translated, because the rail already holds the `nav` translator.
 */
export type NavIndexEntry = {
  href: string;
  label: string;
  /** The rail section the row sits in (translated), shown beside the result and as the breadcrumb root. */
  section: string | null;
  /** The module a child row belongs to (translated), when it is a module child. */
  parent: string | null;
  /** Explicit module landing page (`defaultHref`, or Security Center's breadcrumb-only `landingHref`), or null for a
   *  grouping heading without a page. */
  parentHref: string | null;
};

/** Board f25224d0: a module's Quick actions entry (translated), already filtered by the rail's own destination answer. */
export type NavCommandEntry = { href: string; label: string; subtitle: string; section: 'apps' | 'rules'; keywords: readonly string[]; queryOnly: boolean };

type NavIndex = {
  entries: readonly NavIndexEntry[];
  /** Quick actions entries the rail does not show as rows (Reward Desk Budget, Rules shortcuts). */
  commands?: readonly NavCommandEntry[];
  /** The row that reads as the current page in the rail, or null. */
  active: NavIndexEntry | null;
};

const EMPTY: NavIndex = { entries: [], active: null };
const NavIndexContext = createContext<{ index: NavIndex; publish: (next: NavIndex) => void }>({
  index: EMPTY,
  publish: () => {},
});

export function NavIndexProvider({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<NavIndex>(EMPTY);
  const value = useMemo(() => ({ index, publish: setIndex }), [index]);
  return <NavIndexContext.Provider value={value}>{children}</NavIndexContext.Provider>;
}

export function useNavIndex(): NavIndex {
  const {index}=useContext(NavIndexContext);
  const approvalFacts=useShellApprovalFacts();
  const approvalResult=approvalFacts?.result;
  const hideAssignedOnly=approvalFacts!==undefined&&!approvalFacts.canOpenApprovalsWithoutAssignment&&
    (approvalResult?.state!=='ready'||!approvalResult.hasAssignedApproval&&!approvalResult.hasAssignedAttendanceApproval);
  return useMemo(()=>{
    if(!hideAssignedOnly)return index;
    // The publisher runs in an effect. Do not expose a previous approval link in that gap
    // when a new scope starts streaming or refuses the viewer's old assignment.
    return {...index,entries:index.entries.filter(entry=>entry.href!=='/approvals'),active:index.active?.href==='/approvals'?null:index.active};
  },[index,hideAssignedOnly]);
}

/** The rail calls this every render; it republishes only when the visible set or the active row changed. */
export function usePublishNavIndex(entries: readonly NavIndexEntry[], active: NavIndexEntry | null, commands: readonly NavCommandEntry[] = []) {
  const { publish } = useContext(NavIndexContext);
  const key = JSON.stringify([entries, active?.href ?? null, commands]);
  useEffect(() => {
    publish({ entries, active, commands });
    // `key` is the identity of the published value; entries/active are fresh arrays every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, publish]);
}
