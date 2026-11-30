-- Challenges retain rating snapshots; league standings follow latest ratings.
create table if not exists public.challenges (
  id text primary key,
  rating_id uuid not null references public.ratings(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.challenge_entries (
  challenge_id text not null references public.challenges(id) on delete cascade,
  login text not null references public.users(login) on delete cascade,
  rating_id uuid not null references public.ratings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (challenge_id, login)
);
create unique index if not exists challenges_rating_idx on public.challenges(rating_id);
create table if not exists public.leagues (
  id text primary key,
  name text not null check (char_length(name) between 3 and 60),
  description text not null default '' check (char_length(description) <= 240),
  kind text not null check (kind in ('friends', 'college', 'community', 'team')),
  created_at timestamptz not null default now()
);
create table if not exists public.league_members (
  league_id text not null references public.leagues(id) on delete cascade,
  login text not null references public.users(login) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (league_id, login)
);
create index if not exists league_members_login_idx on public.league_members(login);
-- Writes go through the validated server routes, never the browser client.
alter table public.challenges enable row level security;
alter table public.challenge_entries enable row level security;
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
