# Synq AI — MVP Blueprint

This document is the single source of truth for the first beta release of **Synq AI**. Everything in the app outside this blueprint has been stripped from the active user interface and navigation (existing database tables and legacy backend files are preserved non-destructively so no historical data or tests are lost).

---

## 1. Product Focus & Target Users

- **First 10–20 users:** Solo founders, first-time founders, and freelancers.
- **Platform:** Responsive web app only (`https://synq-ai-azure.vercel.app/`).
  - Desktop / laptop (`>= 900px`): full-width workspace layout with persistent left sidebar.
  - Phone / narrow (`< 900px`): compact mobile layout with drawer navigation and single-column cards.
  - No Play Store / App Store launch blockers for this beta.
- **Access & pricing:** Free invite-only beta. No payment gateway or subscription screen yet.
- **Hard server-side daily limits (per user):**
  - **20 leads / day** discovered and created via Google Maps.
  - **50 AI replies / day** generated for WhatsApp outreach and follow-ups.
- **WhatsApp sender model:** Each user connects their own **WhatsApp Business** account via **PlugKit**.

---

## 2. Departments (Only 2)

### A. Sales (#1 Priority — Default Landing Page)

Three functions only:

1. **Find potential customers (Google Maps)**
   - User enters what they sell + target city/area (and optional category/offer details).
   - Server uses Gemini to extract search parameters and draft the first outreach message.
   - Server calls **Google Places API (New)** using `GOOGLE_PLACES_API_KEY` (capped at **20 leads/day**).
   - If `GOOGLE_PLACES_API_KEY` is missing, the campaign is honestly marked `blocked` with a clear setup message. Leads are **never** fabricated.
2. **Message on WhatsApp via PlugKit**
   - **Autonomous mode (default):** Idea -> find leads -> send first DM -> handle replies & follow-ups automatically (once PlugKit WhatsApp + approved Meta template are configured).
   - **Require my approval toggle:** User can switch any campaign to review and approve each first DM before sending.
   - Respects Meta WhatsApp Cloud API rules enforced by PlugKit:
     - Business-initiated first DMs require an **approved Meta message template**.
     - Free-form AI replies and media are allowed only inside the **24-hour customer service window** after the customer messages back.
3. **Follow up & handle replies**
   - Automatic follow-ups after **24 hours** and **72 hours** if there is no reply (**max 2 follow-ups** per lead).
   - **Explicit `STOP` / opt-out:** Immediately pauses the lead and permanently suppresses the phone number in `public.wa_suppressions`.
   - **Soft `"Not interested"` rejection:** Pauses that thread and shows the founder feedback card inside the Sales screen:
     > *"What is the reason they are not interested, and what can we do to make them more interested?"*
   - Saving feedback stores both the reason and the founder's suggested angle on the lead for future message improvement.

### B. Marketing (#2 Priority)

- Minimal, clean placeholder screen: *"Coming next — Sales launches first."*
- Includes a direct shortcut to **Settings -> Connected Accounts (PlugKit)** so founders can connect their social media accounts early.

---

## 3. Navigation & Pages Kept vs. Stripped

### Kept
| Route | Purpose |
| --- | --- |
| `/(app)/sales` (default home) | 3-step Sales MVP workspace (`Find` -> `WhatsApp DM` -> `Follow-up & Replies`) |
| `/(app)/marketing` | Minimal placeholder + link to PlugKit social connectors in Settings |
| `/(app)/settings` | **Connected Accounts (PlugKit)**, Profile, Appearance (Light / Dark / System), Security & Privacy, Delete account |
| `/(app)/ceo` | Admin-only Control Center (guarded by `app_admins` server-side) |
| `/privacy` | Public privacy policy |
| `/delete-account` | Public account deletion page |

### Stripped from active UI & gates
- Company workspaces UI, join requests, team chat, assigned tasks
- `workspace-setup` redirect gate
- 7-question onboarding redirect gate
- Gmail outreach UI & email worker triggers in UI
- Meetings, calendar, targets, deals, and quotes UI
- Voice calling UI
- Floating `Ask Synq` / AI Mode overlay and top-bar assistant button
- Separate Dashboard, History, Plugins, and Subscription pages

> Existing Supabase tables and legacy helper modules remain intact (not dropped) so historical rows stay safe and existing CI unit tests stay green.

---

## 4. PlugKit Multi-Platform Connector

One integration (`plugkit-connect` Edge Function + `PlugKitConnector` UI in Settings) connects multiple platforms using `PLUGKIT_API_KEY` (server-side Supabase secret only — never `EXPO_PUBLIC_`).

- **Base URL:** `https://api.plugkit.co/v1` (overridable via `PLUGKIT_API_BASE`)
- **Auth:** `Authorization: Bearer <PLUGKIT_API_KEY>`
- **Profile creation:** `POST /v1/profiles` with `{ name }` -> stored in `public.plugkit_profiles` (service-role only).
- **OAuth redirect platforms:** `GET /v1/connect/{platform}?profileId=...&returnUrl=...` (returns `{ authUrl }`).
  - **WhatsApp Business** (`whatsapp`) — Sales primary sender (Meta Cloud API Embedded Signup; avoid Meta test numbers whose tokens expire in 24h).
  - **Social platforms (for Marketing next):** `youtube`, `instagram`, `x`, `linkedin`, `facebook`, `threads`, `tiktok`, `bluesky`.
- **Telegram Bot Token:** `POST /v1/connect/telegram` with `{ profileId, token }`.
- **Return URL validation:** Server only allows redirects back to configured app origins (`localhost`, `127.0.0.1`, `synq-ai-azure.vercel.app`, or `PLUGKIT_ALLOWED_ORIGINS`).
- **Honest unconfigured state:** When `PLUGKIT_API_KEY` is not set, Settings displays a clear setup notice instead of fake connections or broken buttons.

---

## 5. Database Schema (Additive Migration)

Migration: `supabase/migrations/20270102180000_plugkit_and_wa_sales_mvp.sql`

All tables have Row Level Security (RLS) enabled. User-facing tables restrict access using `to authenticated` + `(select auth.uid()) = user_id` (both `using` and `with check` on updates) and include covering indexes on foreign keys.

| Table | Access | Purpose |
| --- | --- | --- |
| `public.plugkit_profiles` | Service-role only (no public policies) | Maps `auth.users.id` -> `plugkit_profile_id` |
| `public.plugkit_accounts` | Select own (`authenticated`) | Cached connected platforms (`whatsapp`, `youtube`, `instagram`, etc.) |
| `public.wa_campaigns` | Full CRUD own (`authenticated`) | Sales MVP campaigns (`offer`, `location`, `category`, `mode`: `autonomous` / `approval`, `max_leads` 1..20, `status`, `blocked_reason`, `template_name`) |
| `public.wa_leads` | Full CRUD own (`authenticated`) | Discovered Google Maps leads, `first_dm_draft`, `status`, `followup_count` (0..2), `next_followup_at`, `rejection_reason`, `founder_feedback` |
| `public.wa_messages` | Select/Insert own (`authenticated`) | Inbound & outbound WhatsApp messages per lead |
| `public.wa_suppressions` | Full CRUD own (`authenticated`) | Permanent `STOP` / opt-out suppression list keyed by `(user_id, phone_digits)` |

---

## 6. Edge Functions

| Function | JWT Required | Actions |
| --- | --- | --- |
| `plugkit-connect` | Yes (`verify_jwt: true`) | `status`, `connect` (OAuth URL or Telegram bot token), `sync`, `disconnect` |
| `sales-mvp` | Yes (`verify_jwt: true`) | `list` (with today's `leadsUsed / 20` and `repliesUsed / 50`), `create_campaign`, `approve_lead`, `pause_lead`, `resume_lead`, `stop_lead`, `submit_feedback` |

---

## 7. Owner Setup Checklist (Required Before Live WhatsApp Sending)

These external credentials and dashboard settings cannot be created by code:

1. **Supabase Edge Function secrets:**
   - `PLUGKIT_API_KEY` — from your PlugKit dashboard (server-side only).
   - `PLUGKIT_WEBHOOK_SECRET` — for verifying PlugKit inbound webhooks when enabled.
   - `GOOGLE_PLACES_API_KEY` — Google Cloud Places API (New) key for discovering up to 20 leads/day.
   - `GEMINI_API_KEY` — already configured.
2. **Meta / WhatsApp Business via PlugKit:**
   - Connect a real WhatsApp Business number (do **not** use a temporary Meta test number).
   - Submit and get **approved** at least one outbound Meta message template for cold first DMs.
3. **Supabase Auth hardening:**
   - Configure custom SMTP and turn **off** `mailer_autoconfirm` (require email confirmation).
   - Enable **Leaked Password Protection** in Supabase Auth settings.
4. **Optional legacy items (not blocking MVP):**
   - `FAL_AI_API_KEY` (video generation, deferred to Marketing phase).
   - `ELEVENLABS_*` (voice calling, stripped from MVP).
   - Play Store / App Store legal fields (web-only beta).
