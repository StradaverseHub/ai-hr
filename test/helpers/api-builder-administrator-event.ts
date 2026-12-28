/** 10800 (board 55958aa0) gives the API Builder permissions to every active System Administrators and HR Administrators
 *  role and records one system event per customer that received them. A test that snapshots domain_event, replays the
 *  journal through 10800 and expects the audit unchanged checks that one event exactly here and compares the rest, so
 *  it still catches any other change to the audit. */
import type postgres from 'postgres';
import {expect} from 'vitest';

export const API_BUILDER_ADMINISTRATORS_GRANTED='access-configuration.api-builder-administrators-granted';
const capabilityIds=['integration.api_view','integration.api_manage','integration.api_approve'];

/** The customer's active roles that 10800 grants to, as the event's `roles` names them (sorted legacy keys). */
export async function apiBuilderAdministratorRoles(client:postgres.Sql,tenantId:string):Promise<string[]>{
 const rows=await client<{legacy_key:string}[]>`select distinct legacy_key from public.access_group
  where tenant_id=${tenantId}::uuid and legacy_key in ('system_administrator','hr_admin') and retired_at is null order by legacy_key`;
 return rows.map(row=>row.legacy_key);
}

/** Checks 10800's event for `tenantId` exactly (one when `roles` is nonempty, none otherwise) and returns the other rows
 *  unchanged. `event` reads a domain_event row out of whatever shape the snapshot holds. */
export function withoutApiBuilderAdministratorEvent<T>(rows:readonly T[],event:(row:T)=>Record<string,unknown>,tenantId:string,roles:readonly string[]):T[]{
 const granted=rows.filter(row=>event(row).event_type===API_BUILDER_ADMINISTRATORS_GRANTED);
 expect(granted).toHaveLength(roles.length>0?1:0);
 for(const row of granted){
  const value=event(row);
  expect(value).toMatchObject({tenant_id:tenantId,aggregate_type:'access-configuration',aggregate_id:tenantId,actor_type:'system',actor_id:null});
  expect(value.payload).toEqual({capabilityIds,roles:[...roles].sort(),scope:'all-companies',board:'55958aa0',migration:'10800_api_builder_administrator_access'});
 }
 return rows.filter(row=>!granted.includes(row));
}
