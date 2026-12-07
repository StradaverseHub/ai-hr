-- Board 948d1662 (Attendance > Settings > Overtime Patterns, Overtime Settings ranges): a quantity-priced overtime line.
-- An Overtime Settings range posts the day's final overtime as minutes, hours or days to a Payroll Pay Item, and the Pay
-- Item's own quantity pricing (by hours or by days) turns it into money in Payroll. Such a line holds no money: its
-- amount_minor_units is 0 and its exact converted quantity is stored beside it as a rational (numerator/denominator).
-- Every line written before this migration is a money line and keeps all three new columns NULL, so nothing recorded
-- or paid changes. Writers: the calculation owner's two line inserts (packs/attendance/overtime-patterns.ts), reviewed.
-- Readers that sum amount_minor_units (the policy financial guard 0590, Payroll's cash reader) are unaffected: a
-- quantity line adds 0 there, and Payroll prices the quantity through the Pay Item before any cap or floor.
-- Nullable columns only (no default, no rewrite); the CHECK is added NOT VALID (brief catalogue lock, no scan) and then
-- validated under SHARE UPDATE EXCLUSIVE, which does not block reads or writes. Grants, RLS and triggers are unchanged.
ALTER TABLE public.attendance_overtime_line
 ADD COLUMN quantity_unit text,
 ADD COLUMN quantity_numerator text,
 ADD COLUMN quantity_denominator text;
--> statement-breakpoint
ALTER TABLE public.attendance_overtime_line ADD CONSTRAINT attendance_overtime_line_money_or_quantity CHECK(
 (quantity_unit IS NULL AND quantity_numerator IS NULL AND quantity_denominator IS NULL)
 OR (quantity_unit IN('minutes','hours','days') AND quantity_numerator ~ '^[0-9]{1,78}$'
  AND quantity_denominator ~ '^[1-9][0-9]{0,77}$' AND amount_minor_units='0')
) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.attendance_overtime_line VALIDATE CONSTRAINT attendance_overtime_line_money_or_quantity;
