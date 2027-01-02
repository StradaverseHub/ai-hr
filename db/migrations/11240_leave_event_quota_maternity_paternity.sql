-- 11240: Event / Lifetime Quota may be chosen for Maternity and Paternity Leave (board 2bea4d8e, change 2 and decision D2).
-- docs/adr/2027-01-02-leave-event-quota-maternity-paternity.md. Reservation 11240 @ idx 14640 / when 1795495011240.
--
-- ONE CHECK IS REPLACED. leave_type_event_quota_statutory_check (9600) refuses the cycle 'event' for a leave type that is Annual,
-- Maternity or Paternity Leave. The new one, under the same name, refuses it for Annual Leave only, whose days are given each leave
-- year. The question is the same as before: the role, and the code in lower case when the type has no role.
--    * Still refused by the database: Annual Leave on 'event', by role or by code; and, by the other check of 9600, which is not
--      touched, an event cycle without days per event, and a figure that is not above zero.
--    * No longer refused: Maternity and Paternity Leave on 'event'. The figures are HR's. The database does not know the legal ones
--      and never checked them; the screen shows them under the fields, and a lower figure is accepted.
--
-- NO ROW IS WRITTEN OR READ FOR A CHANGE. No leave type goes on the event cycle by this: HR chooses it, on the leave type, and the
-- service checks it again. Every row that met the old check meets the new one, so the check over the existing rows cannot fail.
-- No balance, application, entitlement, policy, grant, function or trigger changes.
--
-- THE BUILD BEFORE THIS ONE on this schema, during the installation: its service still refuses the choice for Maternity and Paternity
-- Leave, so nothing changes for it. After a code rollback, a Maternity or Paternity type that HR has put on the event cycle keeps its
-- quota and can be applied for, but that build refuses every other save of that leave type: choose another cycle for it before going back.
--
-- ALTER TABLE takes ACCESS EXCLUSIVE on leave_type (a few rows for each organisation) until commit; lock_timeout bounds the wait.
-- Applies as the restricted owner. Rollback: put the types concerned on another cycle, then restore the check of 9600.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.leave_type
 DROP CONSTRAINT leave_type_event_quota_statutory_check,
 ADD CONSTRAINT leave_type_event_quota_statutory_check CHECK (
  year_cycle_override IS DISTINCT FROM 'event'
  OR coalesce(nullif(role, ''), lower(code)) <> 'annual'
 );
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
