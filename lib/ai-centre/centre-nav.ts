/** The AI centre's information architecture (docs/design/ai-centre/PLAN.md), as data.
 *
 * NO NEW GUARD. Every tab is an existing, already-guarded page:
 *  - Ask, Insights and How it works are views of /assistant (its layout requires a signed-in login; the
 *    conversation keeps its own grant check).
 *  - The Inbox tab is retired (AI v2 Phase 1): Today at `/` replaces it, and /assistant?view=inbox redirects
 *    there (app/assistant/page.tsx).
 *  - Operations is the former Control Tower (issue 17, owner: "Merge both entirely"): the /control-tower pages,
 *    each behind requireAdmin in app/control-tower/layout.tsx and on the page itself.
 *  - AI settings is one page, /control-tower/agents (the same requireAdmin): who can use AI, what is on, spending and
 *    history. The full technical list and the Build list open from it.
 * lib/permissions.ts lists every route, and `adminOnly` below only hides a tab the page would refuse anyway; it is
 * never the gate.
 *
 * AI Centre restructure (owner decisions 26–29, 4 November 2026), so each fact lives in one place:
 *  - Delegated jobs is hidden until it works; /assistant?view=jobs forwards to Ask.
 *  - Insights is for administrators only (decision 27): HR capacity and AI quality. A person's own "My payroll
 *    readiness" is its own page, /me/payroll-readiness, which Today's "See all" opens.
 *  - Operations opens on Teams; the Overview (/control-tower) forwards there and its staffing ratio is gone (decision
 *    26). Proposed actions forwards to Exceptions, Opportunities to Insights › HR capacity and the Inventory page to
 *    Workers, each from a guarded forward stub.
 *
 * Owner, 27 December 2026 (the AI menu goes from 23 pages to 5): Loops and Payroll cycle are part of Teams. Each loop shows
 * in its team (app/control-tower/teams/team-choice.ts TEAM_CHECKS), the month by company in the Payroll team, and the net
 * pay changes a person decides on Exceptions. Their list pages are guarded forward stubs; a loop's own page, the payroll
 * checks' settings and the Payroll audit open from Teams. Workers, Setup, Allowances, Spending, Provider and Recent runs
 * are parts of AI settings (app/control-tower/agents/sections.ts), so that tab has no second row; their addresses are
 * guarded forward stubs too. */

export const CENTRE_VIEWS = ['jobs', 'how', 'insights'] as const;
export type CentreView = (typeof CENTRE_VIEWS)[number];
export const isCentreView = (value: unknown): value is CentreView =>
  typeof value === 'string' && (CENTRE_VIEWS as readonly string[]).includes(value);

export type CentreTabKey = 'ask' | 'operations' | 'administration' | 'how' | 'insights' | 'policies';

/** `sections`: the tab is a group whose pages show a second tab row (CENTRE_SECTIONS). */
export type CentreTab = Readonly<{ key: CentreTabKey; href: string; adminOnly: boolean; sections: boolean }>;

/** The approved structure's order: Ask · Operations ▾ · Insights · Policies · AI settings · How it works. */
export const CENTRE_TABS: readonly CentreTab[] = [
  { key: 'ask', href: '/assistant', adminOnly: false, sections: false },
  { key: 'operations', href: '/control-tower/teams', adminOnly: true, sections: true },
  // Owner decision 27: Insights is for HR and group administrators only (HR capacity and AI quality); its sections are
  // guarded again inside the view (components/ai-centre/insights.tsx) and by their services. A non-administrator who
  // opens it is forwarded to their own payroll readiness page.
  { key: 'insights', href: '/assistant?view=insights', adminOnly: true, sections: false },
  // AI v2 Phase 2 P2-5: Policies, the Living Handbook, for every signed-in person. Its own linkable page, app/policies
  // (a signed-in session), so Ask can link it. Administrators write and approve policies; everyone else reads the
  // approved text of their own company's policies only (components/ai-centre/policies.tsx, migration 0971).
  { key: 'policies', href: '/policies', adminOnly: false, sections: false },
  { key: 'administration', href: '/control-tower/agents', adminOnly: true, sections: false },
  { key: 'how', href: '/assistant?view=how', adminOnly: false, sections: false },
];

export function centreTabsFor(viewer: { isAdmin: boolean }): readonly CentreTab[] {
  return CENTRE_TABS.filter(tab => !tab.adminOnly || viewer.isAdmin);
}

/** The second tab row of a group tab. `payroll`: the page is a payroll queue, offered only while the tenant holds
 * payroll (the former sidebar rows were module-gated the same way, components/sidebar.tsx MODULE_OF_HREF). */
export type OperationsSection = 'teams' | 'exceptions' | 'readiness';
export type CentreSection = OperationsSection;
export type CentreSectionTab = Readonly<{ key: CentreSection; href: string; payroll: boolean }>;
export type CentreGroup = 'operations';

export const CENTRE_SECTIONS: Readonly<Record<CentreGroup, readonly CentreSectionTab[]>> = {
  operations: [
    // The teams, each with the loops it runs: the landing page of Operations. The Payroll team is shown only while the
    // tenant holds payroll (app/control-tower/teams/team-choice.ts ourTeamsFor), so the page itself is offered to everyone.
    { key: 'teams', href: '/control-tower/teams', payroll: false },
    // The one queue of payroll exceptions (decision 28: resolved here only), with the "cause already fixed" group.
    { key: 'exceptions', href: '/control-tower/exceptions', payroll: true },
    // The one list of record gaps, with who acts, Refresh and what the missing-data loop asked.
    { key: 'readiness', href: '/control-tower/readiness', payroll: false },
  ],
};

export function centreSectionsFor(group: CentreGroup, viewer: { payroll: boolean }): readonly CentreSectionTab[] {
  return CENTRE_SECTIONS[group].filter(section => !section.payroll || viewer.payroll);
}
