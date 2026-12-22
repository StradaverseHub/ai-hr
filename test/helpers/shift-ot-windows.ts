/** A shift's overtime time windows as they are stored. No screen or service adds or changes them any more (board cd72cebb,
 * docs/adr/2026-12-22-shift-overtime-windows-end.md), so tests about shifts that still have them put the rows in directly, as
 * the retired editor stored them: in grid order, 'HH:MM' times. */
import {asc,eq} from 'drizzle-orm';
import * as schema from '../../db/schema';
import {owner} from '../harness';

export type SeedWindow=Omit<Partial<typeof schema.shiftOtWindow.$inferInsert>,'tenantId'|'shiftId'|'sortOrder'>&{startTime:string;endTime:string};
export async function seedShiftOtWindows(tenantId:string,shiftId:string,windows:readonly SeedWindow[]){
 return owner.db.insert(schema.shiftOtWindow).values(windows.map((row,sortOrder)=>({...row,tenantId,shiftId,sortOrder}))).returning();
}
export const shiftOtWindowRows=(shiftId:string)=>owner.db.select().from(schema.shiftOtWindow).where(eq(schema.shiftOtWindow.shiftId,shiftId)).orderBy(asc(schema.shiftOtWindow.sortOrder));
