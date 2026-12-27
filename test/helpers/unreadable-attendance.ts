/**
 * 3f49a779 · makes attendance rows of the given dates fail to read for the application role, as a storage fault does: reading one
 * raises `sqlState`, every other row reads as before. A real policy on the real table, so whatever a service reads fails the same
 * way. The table owner, which sets tests up and checks them, is not affected.
 *
 * `restoreAttendance` belongs in the file's afterEach.
 */
import { owner } from '../harness';

const NAME = 'fictional_attendance_fault';

export async function breakAttendance(dates: readonly string[], sqlState = '58030', message = 'Fictional attendance fault') {
  await restoreAttendance();
  const listed = dates.map((date) => `'${date}'::date`).join(', ');
  // The dearest check of the table, so it is only asked of rows the query itself wants.
  await owner.client.unsafe(`create function public.${NAME}(day date) returns boolean language plpgsql volatile cost 100000 as $f$
    begin
      if day = any (array[${listed}]) then raise exception '${message}' using errcode = '${sqlState}'; end if;
      return true;
    end $f$`);
  await owner.client.unsafe(`grant execute on function public.${NAME}(date) to ai_hr_app`);
  await owner.client.unsafe(`create policy ${NAME} on public.attendance as restrictive for select to ai_hr_app using (public.${NAME}(attendance_date))`);
}

export async function restoreAttendance() {
  await owner.client.unsafe(`drop policy if exists ${NAME} on public.attendance`);
  await owner.client.unsafe(`drop function if exists public.${NAME}(date)`);
}
