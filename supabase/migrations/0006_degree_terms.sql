-- Degree planner: which term each course was taken in (2021f1, 2021f2, ...), and the term the learner joined.
-- Apply after 0002_degree_plans.sql (`supabase db push` or the SQL editor).
-- Until this is applied the planner keeps working and saves terms in the browser only.

alter table public.degree_plans
  add column if not exists start_term text check (start_term is null or start_term ~ '^20[0-9]{2}f[123]$'),
  add column if not exists terms jsonb not null default '{}'::jsonb;
