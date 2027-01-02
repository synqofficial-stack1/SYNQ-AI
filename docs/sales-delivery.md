# Sales delivery setup

1. Deploy the Sales migrations in order, then deploy the `sales-mvp` and `sales-worker` Edge Functions. Use the JWT settings in `supabase/config.toml`.
2. Set `GOOGLE_PLACES_API_KEY`, `PLUGKIT_API_KEY`, and a newly generated `SALES_WORKER_SECRET` in Supabase Edge Function Secrets. Enable Places API (New) on the Google Cloud project.
3. Create two Supabase Vault secrets. Set `sales_worker_url` to the deployed `sales-worker` function URL and `sales_worker_secret` to the same value as `SALES_WORKER_SECRET`. The migration schedules the worker every minute. It starts making requests once both Vault entries exist.
4. In Synq Settings, connect the business accounts through PlugKit. WhatsApp uses one connected WhatsApp Business account and two approved templates in the same language with no required variables. Social outreach uses an existing conversation ID on a connected messaging account. PlugKit and the social provider enforce their messaging windows.
5. Test with an opted-in recipient you control. Search Google Maps, select a result, record the consent source, enter templates or the linked social conversation and messages, then queue outreach. Confirm the first message in PlugKit and Synq. Verify the scheduled follow-ups and send a STOP reply to confirm the thread cannot resume.

The worker checks PlugKit's inbox before each send. New replies cancel scheduled follow-ups. Explicit opt-outs suppress the contact, and clear rejections stop the sequence. WhatsApp and X follow-ups are due 24 and 72 hours after the initial send. Instagram and Messenger follow-ups are due after 4 and 12 hours and send only within the 24-hour window after the last incoming message. Both follow-ups use the selected template or message. The worker records provider acceptance and surfaces provider errors in Sales. Live delivery and final platform status can be checked in PlugKit.

Use [PlugKit's inbox reference](https://docs.plugkit.co/guides/messaging) and the [WhatsApp Business messaging policy](https://whatsappbusiness.com/policy/) when configuring a channel.

## Direct Meta WhatsApp

The direct connection belongs to one Synq user. Set these values in Supabase Edge Function Secrets. For local function tests, pass a git-ignored server environment file to the Supabase CLI.

- `META_GENERATED_TOKEN` is the token from Meta API Testing. Use the test token only while testing, then replace it with a production credential.
- `META_PHONE_NUMBER_ID` is the **Phone number ID** on Meta's test or production setup page.
- `META_SALES_OWNER_ID` is the Supabase Auth user UUID for the Synq user who owns the sender.
- `META_APP_SECRET` is the Meta app secret, used to verify webhook signatures.
- `META_WEBHOOK_VERIFY_TOKEN` is a random secret you choose and enter on both sides of webhook setup.

Deploy `meta-whatsapp-webhook` and configure the WhatsApp `messages` webhook in Meta to point to its Edge Function URL. Deploy the reply migration, Sales functions and scheduler before testing. For a first test, use Meta's registered test recipient and the template shown in the test console, commonly `hello_world` in `en_US`. Pause the lead after confirming the test send if no follow-up is intended.

Meta handles template approvals and returns message acceptance. The worker records one direct Meta send attempt per sequence step. If the result is uncertain, check Meta before resending to avoid duplicates. Other social channels still use PlugKit.
