-- Fix live schema drift, stale OAuth state rows, and Supabase RLS advisor warnings.

-- 1. Match live video duration check to generate-video and the UI (4-15s).
alter table public.videos
  drop constraint if exists videos_duration_check;

alter table public.videos
  add constraint videos_duration_check
  check (duration_seconds in (4, 5, 6, 8, 10, 12, 15));

-- 2. Ensure call report columns from 20261010090000_sales_call_reports.sql exist live
--    so call-number/call-report never fail on missing columns.
alter table public.sales_runs
  add column if not exists call_questions jsonb not null default '[]'::jsonb;

alter table public.prospects
  add column if not exists call_transcript jsonb not null default '[]'::jsonb,
  add column if not exists call_duration_seconds integer,
  add column if not exists call_report jsonb,
  add column if not exists report_status text not null default 'pending'
    check (report_status in ('pending', 'processing', 'ready', 'failed')),
  add column if not exists report_started_at timestamptz,
  add column if not exists report_error text,
  add column if not exists recording_path text,
  add column if not exists recording_error text;

-- 3. Remove already-expired OAuth state rows.
delete from public.oauth_states where expires_at < now();
delete from public.outreach_oauth_states where expires_at < now();

-- 4. Wrap auth.uid() in (select auth.uid()) to eliminate auth_rls_initplan warnings
--    without changing any authorization rule.
drop policy if exists "Owners read their generated images" on public.generated_images;
create policy "Owners read their generated images"
  on public.generated_images for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists company_visible on public.organizations;
create policy company_visible
  on public.organizations for select to authenticated
  using (exists (
    select 1 from public.organization_members m
    where m.user_id = (select auth.uid()) and m.organization_id = organizations.id
  ));

drop policy if exists member_visible on public.organization_members;
create policy member_visible
  on public.organization_members for select to authenticated
  using ((user_id = (select auth.uid())) or public.owns_organization(organization_id));

drop policy if exists leads_select_workspace on public.leads;
create policy leads_select_workspace
  on public.leads for select to authenticated
  using (case
    when organization_id is null then user_id = (select auth.uid())
    else organization_id = public.current_organization()
  end);

drop policy if exists leads_insert_workspace on public.leads;
create policy leads_insert_workspace
  on public.leads for insert to authenticated
  with check (
    (user_id = (select auth.uid()))
    and (not (organization_id is distinct from public.current_organization()))
  );

drop policy if exists leads_update_workspace on public.leads;
create policy leads_update_workspace
  on public.leads for update to authenticated
  using (case
    when organization_id is null then user_id = (select auth.uid())
    else organization_id = public.current_organization()
  end)
  with check (case
    when organization_id is null then user_id = (select auth.uid())
    else organization_id = public.current_organization()
  end);

drop policy if exists leads_delete_workspace on public.leads;
create policy leads_delete_workspace
  on public.leads for delete to authenticated
  using (
    ((organization_id is null) and (user_id = (select auth.uid())))
    or (
      (organization_id = public.current_organization())
      and ((user_id = (select auth.uid())) or public.owns_organization(organization_id))
    )
  );

drop policy if exists outreach_campaign_workspace on public.outreach_campaigns;
create policy outreach_campaign_workspace
  on public.outreach_campaigns for select to authenticated
  using (case
    when organization_id is null then user_id = (select auth.uid())
    else organization_id = public.current_organization()
  end);

drop policy if exists sales_deals_create on public.sales_deals;
create policy sales_deals_create
  on public.sales_deals for insert to authenticated
  with check ((user_id = (select auth.uid())) and (organization_id = public.current_organization()));

drop policy if exists organization_chat_send on public.organization_chat_messages;
create policy organization_chat_send
  on public.organization_chat_messages for insert to authenticated
  with check ((organization_id = public.current_organization()) and (sender_id = (select auth.uid())));

drop policy if exists organization_tasks_create on public.organization_tasks;
create policy organization_tasks_create
  on public.organization_tasks for insert to authenticated
  with check (
    (created_by = (select auth.uid()))
    and (organization_id = public.current_organization())
    and (exists (
      select 1 from public.organization_members m
      where m.organization_id = organization_tasks.organization_id
        and m.user_id = organization_tasks.assigned_to
        and m.status = 'active'::text
    ))
  );

drop policy if exists organization_tasks_edit on public.organization_tasks;
create policy organization_tasks_edit
  on public.organization_tasks for update to authenticated
  using (
    (organization_id = public.current_organization())
    and (
      (created_by = (select auth.uid()))
      or (assigned_to = (select auth.uid()))
      or public.owns_organization(organization_id)
    )
  )
  with check (
    (organization_id = public.current_organization())
    and (
      (created_by = (select auth.uid()))
      or (assigned_to = (select auth.uid()))
      or public.owns_organization(organization_id)
    )
    and (exists (
      select 1 from public.organization_members m
      where m.organization_id = organization_tasks.organization_id
        and m.user_id = organization_tasks.assigned_to
        and m.status = 'active'::text
    ))
  );

drop policy if exists sales_meetings_create on public.sales_meetings;
create policy sales_meetings_create
  on public.sales_meetings for insert to authenticated
  with check ((organizer_id = (select auth.uid())) and (organization_id = public.current_organization()));

drop policy if exists upgrade_read on public.upgrade_requests;
create policy upgrade_read
  on public.upgrade_requests for select to authenticated
  using ((user_id = (select auth.uid())) or private.is_admin((select auth.uid())));

drop policy if exists upgrade_audit_admin on public.upgrade_audit;
create policy upgrade_audit_admin
  on public.upgrade_audit for select to authenticated
  using (private.is_admin((select auth.uid())));

-- 5. Merge duplicate permissive SELECT policies on public.events.
drop policy if exists events_select_admin on public.events;
drop policy if exists events_select_own on public.events;
create policy events_select
  on public.events for select to authenticated
  using (((select auth.uid()) = user_id) or private.is_admin((select auth.uid())));

-- 6. Add covering indexes for foreign keys on active tables.
create index if not exists calls_lead_id_idx on public.calls (lead_id);
create index if not exists leads_department_id_idx on public.leads (department_id);
create index if not exists messages_user_id_idx on public.messages (user_id);
create index if not exists prospects_run_id_idx on public.prospects (run_id);
create index if not exists prospects_lead_id_idx on public.prospects (lead_id);
create index if not exists videos_conversation_id_idx on public.videos (conversation_id);
create index if not exists social_posts_video_id_idx on public.social_posts (video_id);
create index if not exists sales_deals_user_id_idx on public.sales_deals (user_id);
create index if not exists sales_meetings_organizer_id_idx on public.sales_meetings (organizer_id);
create index if not exists organization_chat_messages_sender_id_idx on public.organization_chat_messages (sender_id);
create index if not exists organization_tasks_assigned_to_idx on public.organization_tasks (assigned_to);
create index if not exists organization_tasks_created_by_idx on public.organization_tasks (created_by);
create index if not exists organizations_owner_id_idx on public.organizations (owner_id);
create index if not exists organization_members_reviewed_by_idx on public.organization_members (reviewed_by);
