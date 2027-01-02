-- Keep qualification and provider state writable only by the Sales service.
revoke insert, update, delete on public.wa_leads, public.wa_campaigns from authenticated;
revoke insert on public.wa_messages from authenticated;

alter table public.wa_leads
  add column qualified_at timestamptz,
  add column consent_source text,
  add column delivery_account text,
  add column conversation_id text,
  add column delivery_platform text,
  add column sync_after timestamptz not null default now(),
  add column followup_template text,
  add column template_language text,
  add column first_sent_at timestamptz;

create unique index wa_lead_conversation on public.wa_leads(user_id, conversation_id)
  where conversation_id is not null;
create unique index wa_provider_message on public.wa_messages(lead_id, provider_message_id);

create table public.wa_delivery_attempts (
  lead_id uuid not null references public.wa_leads(id) on delete cascade,
  step integer not null check (step between 0 and 2),
  payload jsonb not null,
  conversation_id text not null,
  created_at timestamptz not null default now(),
  primary key (lead_id, step)
);
alter table public.wa_delivery_attempts enable row level security;
revoke all on public.wa_delivery_attempts from public, anon, authenticated;
grant select, insert on public.wa_delivery_attempts to service_role;

create function public.wa_complete_send(
  p_lead uuid, p_step integer, p_provider text, p_sent timestamptz, p_body text, p_kind text
) returns void language plpgsql set search_path = '' as $$
declare lead public.wa_leads;
begin
  select * into strict lead from public.wa_leads where id = p_lead for update;
  insert into public.wa_messages(user_id,lead_id,direction,body,provider_message_id,kind,created_at)
    values(lead.user_id,p_lead,'outbound',p_body,p_provider,p_kind,p_sent)
    on conflict (lead_id,provider_message_id) do nothing;
  if not found then return; end if;
  update public.wa_leads set last_outbound_at = p_sent,
    first_sent_at = coalesce(first_sent_at,p_sent),
    followup_count = p_step,
    status = case when status in ('ready','sent') then 'sent' else status end,
    next_followup_at = case
      when status not in ('ready','sent') or last_inbound_at >= p_sent then null
      when p_step = 0 then p_sent + case when lead.delivery_platform in ('instagram','facebook','messenger')
        then interval '4 hours' else interval '24 hours' end
      when p_step = 1 then first_sent_at + case when lead.delivery_platform in ('instagram','facebook','messenger')
        then interval '12 hours' else interval '72 hours' end
      else null end,
    error = null, updated_at = now()
  where id = p_lead;
end $$;
revoke all on function public.wa_complete_send(uuid,integer,text,timestamptz,text,text) from public, anon, authenticated;
grant execute on function public.wa_complete_send(uuid,integer,text,timestamptz,text,text) to service_role;


-- Serialize inserts from overlapping discovery requests and skip duplicate places
-- within each campaign. Reapplying a discovery batch consumes no extra quota.
create function public.wa_add_discovered_leads(p_owner uuid, p_campaign uuid, p_rows jsonb)
returns integer language plpgsql set search_path = '' as $$
declare remaining integer; inserted integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 0));
  if not exists (select from public.wa_campaigns where id = p_campaign and user_id = p_owner) then
    raise sqlstate 'PT404' using message = 'Campaign not found.';
  end if;
  select greatest(0, 20-count(*))::integer into remaining from public.wa_leads
    where user_id = p_owner and created_at >= date_trunc('day', now(), 'UTC');
  insert into public.wa_leads(user_id,campaign_id,business_name,phone,address,website,category,place_id,first_dm_draft)
  select p_owner,p_campaign,r.business_name,r.phone,r.address,r.website,r.category,r.place_id,r.first_dm_draft
  from (
    select distinct on (place_id) business_name,phone,address,website,category,place_id,first_dm_draft
    from jsonb_to_recordset(p_rows) as x(business_name text,phone text,address text,website text,category text,place_id text,first_dm_draft text)
    where place_id is not null and business_name <> ''
    order by place_id
  ) r
  where not exists (select from public.wa_leads l where l.campaign_id = p_campaign and l.place_id = r.place_id)
    and not exists (select from public.wa_suppressions s where s.user_id = p_owner
      and s.phone_digits = regexp_replace(r.phone, '[^0-9]', '', 'g'))
  limit remaining;
  get diagnostics inserted = row_count;
  return inserted;
end $$;
revoke all on function public.wa_add_discovered_leads(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.wa_add_discovered_leads(uuid,uuid,jsonb) to service_role;
