-- A calibration group keeps how the Group Chief's call and the BG CEO's combine; its calibration scopes start from it.
ALTER TABLE performance_calibration_group
  ADD COLUMN mode text NOT NULL DEFAULT 'after' CONSTRAINT performance_calibration_group_mode_check CHECK (mode IN ('after','replace','blend')),
  ADD COLUMN bg_weight integer NOT NULL DEFAULT 50 CONSTRAINT performance_calibration_group_bg_weight_check CHECK (bg_weight BETWEEN 0 AND 100);
