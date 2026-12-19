-- 10220 — System Configuration > Holiday: load the published Malaysia public holiday calendar (board 0c726f32).
-- One job kind and nothing else. The load runs on the shared bulk-job kernel (core/holiday-pack-load.ts): about ten
-- holidays per step, each written through the Holidays screen's own writer (core/admin.ts createHolidayTx: the Access
-- and leave-dependency write locks, the checks and the holiday.created event), so the replacement-holiday re-queue that
-- every holiday row fires (0547) is spread over short transactions. Group ticks are later steps of the same job.
-- Tenant-exclusive: one load at a time per customer. The authority check is the application's, in the same transaction
-- as admission and again at every step (an HR administrator whose role covers a Malaysian company).
-- Additive: one bulk_job_kind row. No existing table, row, policy, function or grant changes.
insert into public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
values ('holiday_pack_load',null,'tenant','{"country":"string","year":"number","alsoTickGroupIds":"array?"}',4096,false);
