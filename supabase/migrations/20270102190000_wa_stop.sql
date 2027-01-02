-- All client opt-outs go through the transactional service endpoint.
revoke insert, delete, update, truncate on public.wa_suppressions from authenticated;
drop policy if exists wa_suppressions_delete_own on public.wa_suppressions;
drop policy if exists wa_suppressions_insert_own on public.wa_suppressions;

create function public.wa_stop_lead(p_owner uuid, p_lead uuid)
returns boolean language plpgsql set search_path = '' as $$
declare digits text;
begin
  select regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g') into digits
    from public.wa_leads where user_id = p_owner and id = p_lead for update;
  if not found then return null; end if;
  if digits <> '' then
    insert into public.wa_suppressions(user_id, phone_digits) values (p_owner, digits)
      on conflict do nothing;
  end if;
  update public.wa_leads set status = 'stopped', next_followup_at = null, updated_at = now()
    where user_id = p_owner and (id = p_lead or
      (digits <> '' and regexp_replace(phone, '[^0-9]', '', 'g') = digits));
  return digits <> '';
end $$;
revoke all on function public.wa_stop_lead(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wa_stop_lead(uuid,uuid) to service_role;

-- Repair existing opt-outs and duplicate threads before enabling the guard.
insert into public.wa_suppressions(user_id,phone_digits)
select user_id, regexp_replace(phone, '[^0-9]', '', 'g') from public.wa_leads
where status = 'stopped' and phone ~ '[0-9]' on conflict do nothing;

update public.wa_leads l set status = 'stopped', next_followup_at = null, updated_at = now()
where l.status = 'stopped' or exists (
  select from public.wa_suppressions s where s.user_id = l.user_id
    and s.phone_digits = regexp_replace(l.phone, '[^0-9]', '', 'g')
);

create function public.wa_guard_stop() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.status = 'stopped' and
     (new.status <> 'stopped' or new.phone is distinct from old.phone) then
    raise sqlstate 'PT409' using message = 'This lead has opted out.';
  end if;
  if new.status = 'stopped' then
    new.next_followup_at := null;
  elsif exists (select from public.wa_suppressions where user_id = new.user_id
    and phone_digits = regexp_replace(new.phone, '[^0-9]', '', 'g')) then
    raise sqlstate 'PT409' using message = 'This phone number has opted out.';
  end if;
  return new;
end $$;
create trigger wa_guard_stop before insert or update on public.wa_leads
for each row execute function public.wa_guard_stop();
