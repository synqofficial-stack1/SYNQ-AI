-- Additive migration for PlugKit multi-platform connector and WhatsApp Sales MVP.
-- Does NOT drop or alter any existing tables.

create table if not exists public.plugkit_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plugkit_profile_id text not null unique,
  created_at timestamptz not null default now()
);

alter table public.plugkit_profiles enable row level security;
revoke all on public.plugkit_profiles from anon, authenticated;

create table if not exists public.plugkit_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  account_id text not null,
  account_name text,
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'pending', 'error')),
  updated_at timestamptz not null default now(),
  unique (user_id, platform, account_id)
);

create index if not exists plugkit_accounts_user_id_idx on public.plugkit_accounts (user_id);

alter table public.plugkit_accounts enable row level security;
revoke all on public.plugkit_accounts from anon;
grant select on public.plugkit_accounts to authenticated;

drop policy if exists plugkit_accounts_select_own on public.plugkit_accounts;
create policy plugkit_accounts_select_own
  on public.plugkit_accounts
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.wa_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  offer text not null,
  location text not null,
  category text,
  mode text not null default 'autonomous' check (mode in ('autonomous', 'approval')),
  status text not null default 'active' check (status in ('active', 'paused', 'blocked', 'completed')),
  blocked_reason text,
  template_name text,
  max_leads integer not null default 20 check (max_leads >= 1 and max_leads <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists wa_campaigns_user_id_created_idx on public.wa_campaigns (user_id, created_at desc);

alter table public.wa_campaigns enable row level security;
revoke all on public.wa_campaigns from anon;
grant select, insert, update, delete on public.wa_campaigns to authenticated;

drop policy if exists wa_campaigns_select_own on public.wa_campaigns;
create policy wa_campaigns_select_own
  on public.wa_campaigns
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists wa_campaigns_insert_own on public.wa_campaigns;
create policy wa_campaigns_insert_own
  on public.wa_campaigns
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists wa_campaigns_update_own on public.wa_campaigns;
create policy wa_campaigns_update_own
  on public.wa_campaigns
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists wa_campaigns_delete_own on public.wa_campaigns;
create policy wa_campaigns_delete_own
  on public.wa_campaigns
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.wa_leads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  campaign_id uuid not null references public.wa_campaigns(id) on delete cascade,
  business_name text not null,
  phone text,
  address text,
  website text,
  category text,
  place_id text,
  first_dm_draft text,
  status text not null default 'needs_approval' check (
    status in (
      'needs_approval',
      'ready',
      'sent',
      'replied',
      'not_interested',
      'stopped',
      'paused',
      'blocked',
      'failed'
    )
  ),
  rejection_reason text,
  founder_feedback text,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  next_followup_at timestamptz,
  followup_count integer not null default 0 check (followup_count >= 0 and followup_count <= 2),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists wa_leads_user_id_created_idx on public.wa_leads (user_id, created_at desc);
create index if not exists wa_leads_campaign_id_idx on public.wa_leads (campaign_id);
create index if not exists wa_leads_next_followup_idx on public.wa_leads (next_followup_at) where next_followup_at is not null;

alter table public.wa_leads enable row level security;
revoke all on public.wa_leads from anon;
grant select, insert, update, delete on public.wa_leads to authenticated;

drop policy if exists wa_leads_select_own on public.wa_leads;
create policy wa_leads_select_own
  on public.wa_leads
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists wa_leads_insert_own on public.wa_leads;
create policy wa_leads_insert_own
  on public.wa_leads
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists wa_leads_update_own on public.wa_leads;
create policy wa_leads_update_own
  on public.wa_leads
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists wa_leads_delete_own on public.wa_leads;
create policy wa_leads_delete_own
  on public.wa_leads
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create table if not exists public.wa_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lead_id uuid not null references public.wa_leads(id) on delete cascade,
  direction text not null check (direction in ('outbound', 'inbound')),
  body text not null,
  provider_message_id text,
  kind text not null default 'text' check (kind in ('text', 'template', 'followup_1', 'followup_2', 'ai_reply')),
  created_at timestamptz not null default now()
);

create index if not exists wa_messages_user_id_created_idx on public.wa_messages (user_id, created_at desc);
create index if not exists wa_messages_lead_id_created_idx on public.wa_messages (lead_id, created_at asc);

alter table public.wa_messages enable row level security;
revoke all on public.wa_messages from anon;
grant select, insert on public.wa_messages to authenticated;

drop policy if exists wa_messages_select_own on public.wa_messages;
create policy wa_messages_select_own
  on public.wa_messages
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists wa_messages_insert_own on public.wa_messages;
create policy wa_messages_insert_own
  on public.wa_messages
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create table if not exists public.wa_suppressions (
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_digits text not null,
  reason text not null default 'stop',
  created_at timestamptz not null default now(),
  primary key (user_id, phone_digits)
);

alter table public.wa_suppressions enable row level security;
revoke all on public.wa_suppressions from anon;
grant select, insert, delete on public.wa_suppressions to authenticated;

drop policy if exists wa_suppressions_select_own on public.wa_suppressions;
create policy wa_suppressions_select_own
  on public.wa_suppressions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists wa_suppressions_insert_own on public.wa_suppressions;
create policy wa_suppressions_insert_own
  on public.wa_suppressions
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists wa_suppressions_delete_own on public.wa_suppressions;
create policy wa_suppressions_delete_own
  on public.wa_suppressions
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);
