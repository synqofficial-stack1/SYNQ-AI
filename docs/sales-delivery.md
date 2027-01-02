# Sales delivery setup

1. Deploy the Sales migrations in order, then deploy the `sales-mvp` and `sales-worker` Edge Functions. Use the JWT settings in `supabase/config.toml`.
2. Set `GOOGLE_PLACES_API_KEY`, `PLUGKIT_API_KEY`, and a newly generated `SALES_WORKER_SECRET` in Supabase Edge Function Secrets. Enable Places API (New) on the Google Cloud project.
3. Create two Supabase Vault secrets. Set `sales_worker_url` to the deployed `sales-worker` function URL and `sales_worker_secret` to the same value as `SALES_WORKER_SECRET`. The migration schedules the worker every minute. It starts making requests once both Vault entries exist.
4. In Synq Settings, connect the business accounts through PlugKit. WhatsApp uses one connected WhatsApp Business account and two approved templates in the same language with no required variables. Social outreach uses an existing conversation ID on a connected messaging account. PlugKit and the social provider enforce their messaging windows.
5. Test with an opted-in recipient you control. Search Google Maps, select a result, record the consent source, enter templates or the linked social conversation and messages, then queue outreach. Confirm the first message in PlugKit and Synq. Verify the scheduled follow-ups and send a STOP reply to confirm the thread cannot resume.

The worker checks PlugKit's inbox before each send. New replies cancel scheduled follow-ups. Explicit opt-outs suppress the contact, and clear rejections stop the sequence. WhatsApp and X follow-ups are due 24 and 72 hours after the initial send. Instagram and Messenger follow-ups are due after 4 and 12 hours and send only within the 24-hour window after the last incoming message. Both follow-ups use the selected template or message. The worker records provider acceptance and surfaces provider errors in Sales. Live delivery and final platform status can be checked in PlugKit.

Use [PlugKit's inbox reference](https://docs.plugkit.co/guides/messaging) and the [WhatsApp Business messaging policy](https://whatsappbusiness.com/policy/) when configuring a channel.
