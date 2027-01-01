-- Who pressed the button, as the signed-in account. A super admin with no HR record has no person id: released_by and the
-- activity log's user_id stay null for them, and these columns say which account it was.
ALTER TABLE public.onehr_ye_report_release ADD COLUMN released_by_user uuid REFERENCES public.app_user(id);--> statement-breakpoint
ALTER TABLE public.onehr_ye_result_release ADD COLUMN released_by_user uuid REFERENCES public.app_user(id);--> statement-breakpoint
ALTER TABLE public.onehr_ye_talent_release ADD COLUMN released_by_user uuid REFERENCES public.app_user(id);--> statement-breakpoint
ALTER TABLE public.onehr_ye_leader_release ADD COLUMN released_by_user uuid REFERENCES public.app_user(id);--> statement-breakpoint
ALTER TABLE public.onehr_ye_activity_log ADD COLUMN user_account uuid REFERENCES public.app_user(id);
