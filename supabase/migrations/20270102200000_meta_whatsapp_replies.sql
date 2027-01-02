create function public.wa_record_meta_reply(
  p_owner uuid, p_sender text, p_phone text, p_message text, p_body text,
  p_received timestamptz, p_stop boolean, p_declined boolean
) returns void language plpgsql set search_path = '' as $$
declare lead public.wa_leads;
begin
  select * into lead from public.wa_leads where user_id = p_owner
    and conversation_id = 'meta:' || p_sender || ':' || p_phone;
  if p_stop and lead.id is null then
    insert into public.wa_suppressions(user_id, phone_digits) values (p_owner, p_phone)
      on conflict do nothing;
    update public.wa_leads set status = 'stopped', next_followup_at = null, updated_at = now()
      where user_id = p_owner and regexp_replace(phone, '[^0-9]', '', 'g') = p_phone;
  end if;
  if lead.id is null then return; end if;
  insert into public.wa_messages(user_id,lead_id,direction,body,provider_message_id,kind,created_at)
    values(p_owner,lead.id,'inbound',p_body,p_message,'text',p_received)
    on conflict (lead_id,provider_message_id) do nothing;
  if not found then return; end if;
  if p_stop then
    perform public.wa_stop_lead(p_owner,lead.id);
    return;
  end if;
  update public.wa_leads set
    status = case when p_declined then 'not_interested' else 'replied' end,
    rejection_reason = case when p_declined then 'Contact declined on WhatsApp.' else null end,
    last_inbound_at = p_received, next_followup_at = null, updated_at = now()
  where id = lead.id and status in ('ready','sent','replied','paused')
    and (last_inbound_at is null or last_inbound_at <= p_received);
end $$;
revoke all on function public.wa_record_meta_reply(uuid,text,text,text,text,timestamptz,boolean,boolean)
  from public, anon, authenticated;
grant execute on function public.wa_record_meta_reply(uuid,text,text,text,text,timestamptz,boolean,boolean)
  to service_role;
