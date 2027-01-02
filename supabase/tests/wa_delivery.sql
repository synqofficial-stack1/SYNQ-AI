begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  campaign uuid := gen_random_uuid();
  lead uuid := gen_random_uuid();
  first_send timestamptz := '2027-01-02T12:00:00Z';
  batch jsonb;
begin
  insert into auth.users(id) values (owner_id);
  insert into public.wa_campaigns(id,user_id,offer,location) values (campaign,owner_id,'Accounting','Sydney');
  insert into public.wa_leads(id,user_id,campaign_id,business_name,phone,status)
    values (lead,owner_id,campaign,'Test business','+61455501000','ready');
  perform public.wa_complete_send(lead,0,'initial',first_send,'Intro','template');
  perform public.wa_complete_send(lead,0,'initial',first_send,'Intro','template');
  assert (select status = 'sent' and next_followup_at = first_send + interval '24 hours'
    from public.wa_leads where id = lead);
  assert (select count(*) = 1 from public.wa_messages where lead_id = lead);
  perform public.wa_complete_send(lead,1,'followup',first_send + interval '25 hours','Follow up','followup_1');
  assert (select followup_count = 1 and next_followup_at = first_send + interval '72 hours'
    from public.wa_leads where id = lead);
  perform public.wa_stop_lead(owner_id,lead);
  perform public.wa_complete_send(lead,2,'in-flight', first_send + interval '72 hours','Follow up','followup_2');
  assert (select status = 'stopped' and next_followup_at is null from public.wa_leads where id = lead);
  select jsonb_agg(jsonb_build_object('place_id', n::text, 'business_name', 'Business ' || n))
    into batch from generate_series(1,30) n;
  assert public.wa_add_discovered_leads(owner_id,campaign,batch) = 19;
  assert public.wa_add_discovered_leads(owner_id,campaign,batch) = 0;
  assert not has_table_privilege('authenticated','public.wa_leads','UPDATE');
end $$;
rollback;
