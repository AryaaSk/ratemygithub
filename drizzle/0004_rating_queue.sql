alter table public.jobs add column if not exists queue_managed boolean not null default false;
alter table public.jobs add column if not exists attempts integer not null default 0;
alter table public.jobs add column if not exists not_before timestamptz not null default now();
alter table public.jobs add column if not exists lease_until timestamptz;
create index if not exists jobs_queue_ready_idx on public.jobs(queue_managed,status,not_before,created_at);
create table if not exists public.rating_queue (
 job_id uuid primary key references public.jobs(id) on delete cascade,
 email text,
 referral_visit_id uuid references public.referral_visits(id) on delete set null,
 force_refresh boolean not null default false
);
alter table public.rating_queue enable row level security;
create table if not exists public.github_quota (
 resource text primary key,
 remaining integer not null default 0,
 reset_at timestamptz not null default now(),
 blocked_until timestamptz,
 checked_at timestamptz not null default '1970-01-01',
 refresh_lease_until timestamptz
);
alter table public.github_quota enable row level security;
insert into public.github_quota(resource) values('core'),('graphql') on conflict do nothing;
create table if not exists public.github_cache (
 key text primary key,
 body jsonb not null,
 expires_at timestamptz not null
);
create index if not exists github_cache_expiry_idx on public.github_cache(expires_at);
alter table public.github_cache enable row level security;
alter table public.jobs add column if not exists github_usage jsonb;
-- Jobs are mutated only by trusted server code. Status polling is served by the
-- explicit API; the browser leaderboard subscribes to ratings, not jobs.
alter table public.jobs enable row level security;
