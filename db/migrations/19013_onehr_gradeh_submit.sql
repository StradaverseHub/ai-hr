-- The result worked out when the line manager submits. Written with the submission; the draft's row security applies.
ALTER TABLE public.onehr_gradeh_record
  ADD COLUMN perf_value numeric,
  ADD COLUMN perf_rating numeric,
  ADD COLUMN perf_band text,
  ADD COLUMN pot_score numeric,
  ADD COLUMN pot_band text;
