-- Run only against a disposable local database.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  campaign uuid := gen_random_uuid();
  target uuid := gen_random_uuid();
begin
  insert into auth.users(id) values(owner_id),(other_id);
  insert into public.wa_campaigns(id,user_id,offer,location) values(campaign,owner_id,'test','test');
  insert into public.wa_leads(id,user_id,campaign_id,business_name,phone,next_followup_at)
    values(target,owner_id,campaign,'A','+1 555-0100',now()),
          (gen_random_uuid(),owner_id,campaign,'B','15550100',now());
  assert public.wa_stop_lead(other_id,target) is null;
  assert public.wa_stop_lead(owner_id,target);
  assert public.wa_stop_lead(owner_id,target);
  assert (select count(*) from public.wa_leads where user_id=owner_id and status='stopped'
          and next_followup_at is null) = 2;
  assert (select count(*) from public.wa_suppressions where user_id=owner_id and phone_digits='15550100') = 1;
  assert not has_table_privilege('authenticated','public.wa_suppressions','DELETE');
  assert not has_function_privilege('authenticated','public.wa_stop_lead(uuid,uuid)','EXECUTE');
  begin
    update public.wa_leads set status='paused' where id=target;
    raise exception 'reactivated stopped lead';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    insert into public.wa_leads(user_id,campaign_id,business_name,phone)
      values(owner_id,campaign,'C','1 (555) 0100');
    raise exception 'accepted suppressed number';
  exception when sqlstate 'PT409' then null;
  end;
end $$;
rollback;
