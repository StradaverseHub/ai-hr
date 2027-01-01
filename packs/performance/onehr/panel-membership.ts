/* The one place an administrator's code reads or changes 360 panel membership.
   The table behind it names each rater beside their answers, so only a rater (their own
   row) and the super admin may select it. Everyone else goes through these definer
   functions: membership never carries answers, and submitted_at, archived_at and reset_at
   are real times for the super admin only (anyone else gets the epoch, meaning "yes").
   A card not yet submitted is its rater's alone, super admin included. See 12110, 12120. */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrPanel } from '../../../db/schema';
import { raterCapRefusal } from './panel-limits';

const reviews=(ids?:string[])=>ids===undefined?sql`NULL::uuid[]`:ids.length?sql`ARRAY[${sql.join(ids.map(id=>sql`${id}::uuid`),sql`,`)}]`:sql`'{}'::uuid[]`;

/** The panel rows of one cycle, for raw SQL. The database picks the cycle's reviews itself, so no row rule is asked of each. */
export const cycleMembers=(cycleId:string)=>sql`app.onehr_panel_members(NULL::uuid[],${cycleId}::uuid)`;

/** Panel rows as a table. Omit the reviews for every one this administrator may see.
    Drizzle names these columns unqualified in a join, so each carries a panel_ prefix. */
export function panelMembers(tx:Tx,reviewIds?:string[]|{cycleId:string}){
 const from=reviewIds===undefined||Array.isArray(reviewIds)?sql`app.onehr_panel_members(${reviews(reviewIds)})`:cycleMembers(reviewIds.cycleId);
 return tx.select({
  requestId:sql<string>`request_id`.as('panel_request_id'),
  tenantId:sql<string>`tenant_id`.as('panel_tenant_id'),
  reviewId:sql<string>`review_id`.as('panel_review_id'),
  subjectEmploymentId:sql<string>`subject_employment_id`.as('panel_subject_employment_id'),
  peerEmploymentId:sql<string>`peer_employment_id`.as('panel_peer_employment_id'),
  relationship:sql<string>`relationship`.as('panel_relationship'),
  submittedAt:sql<Date|null>`submitted_at`.mapWith(onehrPanel.submittedAt).as('panel_submitted_at'),
  archivedAt:sql<Date|null>`archived_at`.mapWith(onehrPanel.archivedAt).as('panel_archived_at'),
  resetAt:sql<Date|null>`reset_at`.mapWith(onehrPanel.resetAt).as('panel_reset_at'),
  archiveReason:sql<string|null>`archive_reason`.as('panel_archive_reason'),
 }).from(from).as('panel_members');
}

/** Locks one panel row for this transaction and reads its membership; null when out of reach. */
export async function lockPanelMember(tx:Tx,reviewId:string,requestId:string){
 await tx.execute(sql`select app.onehr_admin_panel_lock(${requestId}::uuid)`);
 const rows=panelMembers(tx,[reviewId]);
 const [member]=await tx.select().from(rows).where(sql`${rows.requestId}=${requestId}::uuid`);
 return member??null;
}

export type PanelChange='relationship'|'assign'|'archive'|'restore'|'reset';
export async function changePanelMember(tx:Tx,requestId:string,change:PanelChange,relationship:string|null=null,reason:string|null=null){
 await tx.execute(sql`select app.onehr_admin_panel_member(${requestId}::uuid,${change}::text,${relationship}::text,${reason}::text)`);
}

/** The one check before anyone is given one more person to rate: a new row, or an archived one coming back. */
export async function assertRaterCapTx(tx:Tx,reviewId:string,peerEmploymentId:string,name:string|null,cap:number|null){
 if(cap===null)return;
 const [row]=await tx.execute<{n:number|null}>(sql`select app.onehr_rater_load(${reviewId}::uuid,${peerEmploymentId}::uuid) as n`);
 if(row?.n==null)throw Error('Subject not available.');
 const refusal=raterCapRefusal(name,row.n,cap);if(refusal)throw Error(refusal);
}
