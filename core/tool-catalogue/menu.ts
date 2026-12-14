/** AI-native rebuild, slice S2 — which part of the menu offers each tool.
 *
 * The model must never learn of a tool the person's own menu would not offer. A contract's `audience` cannot answer
 * that: it says whom the output is about, for disclosure, and grants nothing (leave.balance is classed as about another
 * person because it may read a team member's balance, yet every employee reads their own with it). So each registered
 * contract is placed here in the menu area a person reaches it from, and each area is the role rule the product's
 * menu already applies to it:
 *
 *   own_record  the employee's own pages (My Leave, My Workspace): a login linked to a person record;
 *   team        My Team: hasTeamAccess, the rule the shell passes as canAccessTeam;
 *   approvals   Approvals: an administrator or a manager, the shell's role rule (shellCanApprove, which is
 *               hasTeamAccess). The menu also shows Approvals to someone with a request assigned to them; that needs
 *               a query, so such a delegate is not offered these tools yet (fail closed);
 *   admin       the administration menus (adminOnly): isAdmin.
 *
 * An area only hides. Every call still goes through the owner's guard and row-level security as the caller.
 *
 * A contract with no area is never offered, and test/tool-catalogue.test.ts fails until it is placed, so a new
 * contract can neither appear unplaced nor vanish unnoticed. The place for this fact is the contract itself; until a
 * contract can declare it, this table is its one owner. */
import type {SessionContext} from '../../db/client';
import {hasTeamAccess,isAdmin} from '../../lib/authz-model';

export type MenuArea='own_record'|'team'|'approvals'|'admin';

/** The menu's own role rule for each area. */
export const MENU_AREA_RULES:Readonly<Record<MenuArea,(ctx:SessionContext)=>boolean>>=Object.freeze({
 own_record:(ctx:SessionContext)=>typeof ctx.personId==='string'&&ctx.personId.length>0,
 team:hasTeamAccess,
 approvals:hasTeamAccess,
 admin:isAdmin,
});

/** Each registered contract's menu area, by name. */
export const TOOL_MENU_AREAS:Readonly<Record<string,MenuArea>>=Object.freeze({
 // Leave: My Leave.
 'leave.apply':'own_record',
 'leave.balance':'own_record',
 'leave.cancel_own_request':'own_record',
 'leave.own_credit_history':'own_record',
 'leave.preview_application':'own_record',
 'leave.request_cancellation':'own_record',
 // Leave: My Team.
 'leave.team_away':'team',
 // Leave: Approvals.
 'leave.decide_request':'approvals',
 'leave.requests_to_decide':'approvals',
 'leave.team_presence_for_request':'approvals',
 // Leave: Leave configuration.
 'leave.set_team_minimum':'admin',
 'leave.team_minimums':'admin',
});

/** Whether the caller's menu offers the area of the contract named `name`. False for a contract with no area. */
export function menuOffers(ctx:SessionContext,name:string):boolean{
 const area=Object.prototype.hasOwnProperty.call(TOOL_MENU_AREAS,name)?TOOL_MENU_AREAS[name]:undefined;
 return area!==undefined&&MENU_AREA_RULES[area](ctx)===true;
}
