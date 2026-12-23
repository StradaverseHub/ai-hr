-- Shared leave group: an optional description (board 0fad018e, 23 December 2026).
--
-- What the group is for, in HR's own words. Shown only on the Shared Leave Groups settings pages, never on an employee
-- screen. NULL on every existing group; the service trims it, stores blank as NULL and limits it to 500 characters.
-- Nothing in the leave engine reads it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_shared_group ADD COLUMN description text;
