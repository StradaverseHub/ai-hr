UPDATE bulk_job_kind SET input_shape = input_shape || '{"replaceHistory":"boolean?"}'::jsonb WHERE kind = 'movement_check';
