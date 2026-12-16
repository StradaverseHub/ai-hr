-- Board 6b7f4edf rev 2 (15 December 2026): Alliance Bank stages 2 and 3 add Excel files (.xls, .xlsx) beside the text
-- bank files. Allocated 9480 by the staging release coordinator (docs/MIGRATION-ALLOCATION.md). An Excel workbook is
-- binary, so the immutable generated-file record gains a bytes column and the workbook's media type; a text file keeps
-- using content exactly as before. Every existing row holds text content (content was NOT NULL until now) and no bytes
-- or type, so the exactly-one check below holds for every existing row and nothing is backfilled. The only writer is
-- the bank-file download (localization/my/ocbc-payment.ts), which sets content for a text file and content_bytes with
-- content_type for an Excel file. The table-level SELECT, INSERT grant of 0684 already covers the new columns for
-- ai_hr_app and the read and insert policies of 0684 are column-blind, so no grant or policy changes. DROP NOT NULL and
-- ADD COLUMN without a default change only the catalogue; the check reads this small table (one row per downloaded
-- bank file) once under a brief exclusive lock, bounded below so a busy table fails the release fast.
-- content_type IS NOT NULL is spelled out: a NULL type makes IN (...) NULL, and a CHECK admits a NULL result.
SET LOCAL lock_timeout='5s';
ALTER TABLE public.bank_payment_export ALTER COLUMN content DROP NOT NULL,
 ADD COLUMN content_bytes bytea,
 ADD COLUMN content_type text,
 ADD CONSTRAINT bank_payment_export_content_one CHECK (
  (content IS NOT NULL AND content_bytes IS NULL AND content_type IS NULL)
  OR (content IS NULL AND content_bytes IS NOT NULL AND octet_length(content_bytes)>0 AND content_type IS NOT NULL AND content_type IN (
   'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')));
SET LOCAL lock_timeout TO DEFAULT;
