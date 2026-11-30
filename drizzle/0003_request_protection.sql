-- Durable per-client budgets shared by every application instance.
create table if not exists public.request_buckets (
  key text primary key,
  used integer not null check (used > 0),
  expires_at timestamptz not null
);
create index if not exists request_buckets_expiry_idx on public.request_buckets(expires_at);
alter table public.request_buckets enable row level security;
-- Used by the atomic, transaction-locked rating admission checks.
create index if not exists jobs_login_status_created_idx on public.jobs(login,status,created_at);
create index if not exists jobs_client_ip_created_idx on public.jobs(client_ip,created_at);
