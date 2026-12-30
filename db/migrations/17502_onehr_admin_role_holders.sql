-- OneHR admin roles: the Admins page gives a person a role and takes it away (OneHR `admin_admin_role`, `admin_admins`).
-- Rows stay under onehr_admin_role_holder_admin (12500): the super admin only.
GRANT INSERT, UPDATE (role_id, given_at), DELETE ON public.onehr_admin_role_holder TO ai_hr_app;
