-- OneHR Grade H: a person the super admin brought in despite the cycle's confirmation cut-off is marked on their row.
ALTER TABLE public.onehr_gradeh_person ADD COLUMN cut_override boolean NOT NULL DEFAULT false;
