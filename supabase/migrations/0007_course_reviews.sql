-- Written course reviews. One review per signed-in person per course; it can be
-- edited or deleted by its author. Everyone can read the visible ones. Moderators
-- can hide a review (it stays in the table, only moderators still see it).
-- Who wrote a review is never sent to the browser, only the "verified IITM" flag.

create table public.course_reviews (
  id          uuid primary key default gen_random_uuid(),
  course_code text not null,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  term        text not null,
  difficulty  smallint not null check (difficulty between 1 and 5),
  workload    smallint check (workload between 1 and 5),
  usefulness  smallint check (usefulness between 1 and 5),
  grade       text,
  body        text,
  hidden      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (course_code, user_id),
  constraint course_reviews_code  check (course_code ~ '^[A-Z]{2,3}[0-9]{4}P?$'),
  constraint course_reviews_term  check (term ~ '^20[0-9]{2}f[123]$'),
  constraint course_reviews_grade check (grade is null or grade in ('S','A','B','C','D','E','U')),
  constraint course_reviews_body  check (body is null or length(body) <= 1500)
);

create index course_reviews_course on public.course_reviews (course_code, hidden, updated_at desc);

alter table public.course_reviews enable row level security;
revoke all on public.course_reviews from public, anon, authenticated;

-- ------------------------------------------------------------------ read
create or replace function public.course_reviews_list(p_course text)
returns jsonb
language plpgsql
security definer set search_path = public
stable
as $$
declare
  v_mod boolean := coalesce(public.is_moderator(), false);
  v_summary jsonb;
  v_list jsonb;
begin
  if p_course is null or p_course !~ '^[A-Z]{2,3}[0-9]{4}P?$' then
    return jsonb_build_object('summary', null, 'reviews', '[]'::jsonb);
  end if;

  select jsonb_build_object(
           'count', count(*)::int,
           'difficulty', round(avg(difficulty)::numeric, 1),
           'workload', round(avg(workload)::numeric, 1),
           'usefulness', round(avg(usefulness)::numeric, 1))
    into v_summary
    from public.course_reviews
   where course_code = p_course and not hidden;

  select coalesce(jsonb_agg(x order by x_at desc), '[]'::jsonb)
    into v_list
    from (
      select jsonb_build_object(
               'id', r.id,
               'term', r.term,
               'difficulty', r.difficulty,
               'workload', r.workload,
               'usefulness', r.usefulness,
               'grade', r.grade,
               'body', r.body,
               'hidden', r.hidden,
               'iitm', coalesce(p.is_iitm, false),
               'mine', r.user_id = auth.uid(),
               'updated_at', r.updated_at) as x,
             r.updated_at as x_at
        from public.course_reviews r
        left join public.profiles p on p.id = r.user_id
       where r.course_code = p_course
         and (not r.hidden or v_mod or r.user_id = auth.uid())
       order by r.updated_at desc
       limit 200
    ) q;

  return jsonb_build_object('summary', v_summary, 'reviews', v_list);
end;
$$;

-- ----------------------------------------------------------------- write
create or replace function public.submit_course_review(
  p_course text, p_term text, p_difficulty int, p_workload int,
  p_usefulness int, p_grade text, p_body text)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
begin
  if auth.uid() is null then
    raise exception 'sign in to write a review';
  end if;
  if p_course is null or p_course !~ '^[A-Z]{2,3}[0-9]{4}P?$' then
    raise exception 'unknown course';
  end if;
  if p_term is null or p_term !~ '^20[0-9]{2}f[123]$' then
    raise exception 'choose the term you took this course';
  end if;
  if p_difficulty is null or p_difficulty not between 1 and 5 then
    raise exception 'rate the difficulty from 1 to 5';
  end if;
  if p_workload is not null and p_workload not between 1 and 5 then
    raise exception 'workload must be from 1 to 5';
  end if;
  if p_usefulness is not null and p_usefulness not between 1 and 5 then
    raise exception 'usefulness must be from 1 to 5';
  end if;
  if p_grade is not null and p_grade not in ('S','A','B','C','D','E','U') then
    raise exception 'unknown grade';
  end if;
  if v_body is not null and length(v_body) > 1500 then
    raise exception 'keep the review under 1500 characters';
  end if;
  if v_body is not null and v_body ~* '(https?://|www\.)' then
    raise exception 'links are not allowed in reviews';
  end if;

  insert into public.course_reviews
    (course_code, user_id, term, difficulty, workload, usefulness, grade, body)
  values
    (p_course, auth.uid(), p_term, p_difficulty, p_workload, p_usefulness, p_grade, v_body)
  on conflict (course_code, user_id) do update
    set term = excluded.term,
        difficulty = excluded.difficulty,
        workload = excluded.workload,
        usefulness = excluded.usefulness,
        grade = excluded.grade,
        body = excluded.body,
        updated_at = now();
end;
$$;

create or replace function public.delete_course_review(p_course text)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  delete from public.course_reviews
   where course_code = p_course and user_id = auth.uid();
end;
$$;

create or replace function public.moderate_course_review(p_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not coalesce(public.is_moderator(), false) then
    raise exception 'moderators only';
  end if;
  update public.course_reviews set hidden = coalesce(p_hidden, true) where id = p_id;
end;
$$;

revoke all on function public.course_reviews_list(text) from public, anon, authenticated;
revoke all on function public.submit_course_review(text, text, int, int, int, text, text) from public, anon, authenticated;
revoke all on function public.delete_course_review(text) from public, anon, authenticated;
revoke all on function public.moderate_course_review(uuid, boolean) from public, anon, authenticated;
grant execute on function public.course_reviews_list(text) to anon, authenticated;
grant execute on function public.submit_course_review(text, text, int, int, int, text, text) to authenticated;
grant execute on function public.delete_course_review(text) to authenticated;
grant execute on function public.moderate_course_review(uuid, boolean) to authenticated;
