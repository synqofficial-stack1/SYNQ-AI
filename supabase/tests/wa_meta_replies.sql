begin;
do $$
declare owner uuid := gen_random_uuid(); campaign uuid := gen_random_uuid(); lead uuid := gen_random_uuid();
begin
  insert into auth.users(id) values (owner);
  insert into public.wa_campaigns(id,user_id,offer,location) values (campaign,owner,'Test','Test');
  insert into public.wa_leads(id,user_id,campaign_id,business_name,phone,status,conversation_id,next_followup_at)
    values (lead,owner,campaign,'Test','+15550100200','sent','meta:123:15550100200',now());
  perform public.wa_record_meta_reply(owner,'wrong','15550100200','ignore','hi',now(),false,false);
  assert (select status = 'sent' from public.wa_leads where id = lead);
  perform public.wa_record_meta_reply(owner,'123','15550100200','reply','hi',now(),false,false);
  perform public.wa_record_meta_reply(owner,'123','15550100200','reply','hi',now(),false,false);
  assert (select count(*) = 1 from public.wa_messages where lead_id = lead);
  assert (select status = 'replied' and next_followup_at is null from public.wa_leads where id = lead);
  perform public.wa_record_meta_reply(owner,'123','15550100200','stop','STOP',now(),true,false);
  assert (select status = 'stopped' from public.wa_leads where id = lead);
  assert exists(select from public.wa_suppressions where user_id = owner and phone_digits = '15550100200');
end $$;
rollback;
