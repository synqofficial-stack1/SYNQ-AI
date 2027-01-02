// Sales MVP Edge Function.
//
// Implements the 3-step MVP Sales workflow:
//   1. Find local businesses via Google Places API (New) — capped at 20 leads/day.
//   2. Prepare / send WhatsApp Business outreach via PlugKit (autonomous default
//      or require-approval toggle). Never fabricates leads or simulated sends.
//   3. Follow-ups (24h & 72h, max 2), permanent STOP opt-out suppression, and
//      founder feedback for soft "Not interested" rejections.
//
// Server-side daily caps: 20 leads/day, 50 AI replies/day per user.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DAILY_LEAD_CAP = 20;
const DAILY_REPLY_CAP = 50;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function startOfUtcDayIso(): string {
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  return now.toISOString();
}

function normalizePhoneDigits(phone: string | null | undefined): string {
  return String(phone ?? '').replace(/\D/g, '');
}

async function draftFirstMessageWithGemini(
  offer: string,
  location: string,
  category: string,
): Promise<string> {
  const fallback = `Hi {{business_name}}, I help businesses in ${location} with ${offer}. Open to a quick chat on how this could work for you? Reply STOP anytime to opt out.`;
  const apiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) return fallback;

  const model = (Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash').trim();
  const prompt = [
    'Write one short, polite, plain-text WhatsApp first outreach message (under 320 characters).',
    'Include the exact placeholder {{business_name}} once.',
    'Do not exaggerate, make fake claims, or use markdown.',
    'End with a soft opt-out note: "Reply STOP to opt out."',
    `Offer: ${offer}`,
    `Location: ${location}`,
    category ? `Target business type: ${category}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 160 },
        }),
      },
    );
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) return fallback;
    return text.slice(0, 480);
  } catch {
    return fallback;
  }
}

type PlaceItem = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  internationalPhoneNumber?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  primaryTypeDisplayName?: { text?: string };
};

async function searchGooglePlaces(
  apiKey: string,
  textQuery: string,
  maxResultCount: number,
): Promise<PlaceItem[]> {
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'places.id,places.displayName,places.formattedAddress,places.internationalPhoneNumber,places.nationalPhoneNumber,places.websiteUri,places.primaryTypeDisplayName',
    },
    body: JSON.stringify({
      textQuery,
      maxResultCount: Math.max(1, Math.min(20, maxResultCount)),
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Places API returned ${res.status}: ${errText.slice(0, 200)}`);
  }
  const payload = (await res.json()) as { places?: PlaceItem[] };
  return Array.isArray(payload.places) ? payload.places : [];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return json({ error: 'Sign in to access Sales.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: 'Supabase environment is not configured.' }, 500);
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
    error: authError,
  } = await caller.auth.getUser();
  if (authError || !user) {
    return json({ error: 'Your session expired. Sign in again.' }, 401);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const placesKey = (Deno.env.get('GOOGLE_PLACES_API_KEY') ?? '').trim();
  const geminiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  const plugkitKey = (Deno.env.get('PLUGKIT_API_KEY') ?? '').trim();

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const action = String(body.action ?? 'list').trim();

  const loadReadinessAndCaps = async () => {
    const todayIso = startOfUtcDayIso();
    const [leadsTodayRes, repliesTodayRes, waAccRes] = await Promise.all([
      admin
        .from('wa_leads')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('created_at', todayIso),
      admin
        .from('wa_messages')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('direction', 'outbound')
        .in('kind', ['ai_reply', 'followup_1', 'followup_2'])
        .gte('created_at', todayIso),
      admin
        .from('plugkit_accounts')
        .select('id, account_name, status')
        .eq('user_id', user.id)
        .eq('platform', 'whatsapp')
        .eq('status', 'connected')
        .limit(1)
        .maybeSingle(),
    ]);

    return {
      limits: {
        leadsDaily: DAILY_LEAD_CAP,
        leadsUsedToday: leadsTodayRes.count ?? 0,
        repliesDaily: DAILY_REPLY_CAP,
        repliesUsedToday: repliesTodayRes.count ?? 0,
      },
      readiness: {
        placesConfigured: Boolean(placesKey),
        geminiConfigured: Boolean(geminiKey),
        plugkitConfigured: Boolean(plugkitKey),
        whatsappConnected: Boolean(waAccRes.data),
        whatsappAccountName: waAccRes.data?.account_name ?? null,
      },
    };
  };

  try {
    if (action === 'list') {
      const [meta, campaignsRes, leadsRes, messagesRes, suppressionsRes] = await Promise.all([
        loadReadinessAndCaps(),
        admin
          .from('wa_campaigns')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(30),
        admin
          .from('wa_leads')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(200),
        admin
          .from('wa_messages')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true })
          .limit(500),
        admin
          .from('wa_suppressions')
          .select('phone_digits')
          .eq('user_id', user.id),
      ]);

      return json({
        ...meta,
        campaigns: campaignsRes.data ?? [],
        leads: leadsRes.data ?? [],
        messages: messagesRes.data ?? [],
        suppressedCount: (suppressionsRes.data ?? []).length,
      });
    }

    if (action === 'create_campaign') {
      const offer = String(body.offer ?? '').trim();
      const location = String(body.location ?? '').trim();
      const category = String(body.category ?? '').trim();
      const templateName = String(body.templateName ?? '').trim() || null;
      const mode = body.mode === 'approval' ? 'approval' : 'autonomous';
      const requested = Number(body.maxLeads ?? DAILY_LEAD_CAP);
      const maxLeads = Number.isFinite(requested)
        ? Math.max(1, Math.min(DAILY_LEAD_CAP, Math.round(requested)))
        : DAILY_LEAD_CAP;

      if (!offer) return json({ error: 'Describe what you sell before finding leads.' }, 400);
      if (!location) return json({ error: 'Enter a target city or area.' }, 400);

      const meta = await loadReadinessAndCaps();
      const remaining = Math.max(0, DAILY_LEAD_CAP - meta.limits.leadsUsedToday);
      if (remaining <= 0) {
        return json(
          { error: `Daily beta limit reached (${DAILY_LEAD_CAP} leads/day). Try again tomorrow.` },
          429,
        );
      }

      const targetCount = Math.min(maxLeads, remaining);
      const draftTemplate = await draftFirstMessageWithGemini(offer, location, category);

      if (!placesKey) {
        const { data: campaign, error: insertErr } = await admin
          .from('wa_campaigns')
          .insert({
            user_id: user.id,
            offer: offer.slice(0, 400),
            location: location.slice(0, 160),
            category: category ? category.slice(0, 120) : null,
            mode,
            status: 'blocked',
            blocked_reason:
              'GOOGLE_PLACES_API_KEY is not set in Supabase Edge Function secrets yet. Add it to discover real businesses from Google Maps.',
            template_name: templateName,
            max_leads: targetCount,
          })
          .select('*')
          .single();
        if (insertErr) throw new Error(insertErr.message);

        return json({
          campaign,
          draftTemplate,
          leadsCreated: 0,
          blocked: true,
          message:
            'Campaign saved as blocked because GOOGLE_PLACES_API_KEY is not configured yet. No fake leads were created.',
        });
      }

      const query = [category || offer, 'in', location].join(' ').trim();
      const places = await searchGooglePlaces(placesKey, query, targetCount);

      const { data: suppressedRows } = await admin
        .from('wa_suppressions')
        .select('phone_digits')
        .eq('user_id', user.id);
      const suppressed = new Set((suppressedRows ?? []).map((r) => r.phone_digits));

      const campaignBlockedReason =
        mode === 'autonomous' && !meta.readiness.whatsappConnected
          ? 'Connect your WhatsApp Business account in Settings → Connected Accounts (PlugKit) to send first DMs.'
          : mode === 'autonomous' && !templateName
            ? 'Add an approved Meta WhatsApp message template name to send business-initiated first DMs.'
            : null;

      const { data: campaign, error: campErr } = await admin
        .from('wa_campaigns')
        .insert({
          user_id: user.id,
          offer: offer.slice(0, 400),
          location: location.slice(0, 160),
          category: category ? category.slice(0, 120) : null,
          mode,
          status: campaignBlockedReason ? 'blocked' : 'active',
          blocked_reason: campaignBlockedReason,
          template_name: templateName,
          max_leads: targetCount,
        })
        .select('*')
        .single();
      if (campErr) throw new Error(campErr.message);

      const leadRows = places
        .map((place) => {
          const businessName = (place.displayName?.text ?? '').trim();
          const phone = (place.internationalPhoneNumber ?? place.nationalPhoneNumber ?? '').trim() || null;
          const digits = normalizePhoneDigits(phone);
          if (!businessName) return null;
          if (digits && suppressed.has(digits)) return null;
          const personalized = draftTemplate.replaceAll('{{business_name}}', businessName);
          let leadStatus = mode === 'approval' ? 'needs_approval' : 'ready';
          let leadError: string | null = null;
          if (!phone) {
            leadStatus = 'blocked';
            leadError = 'No phone number listed on Google Maps.';
          } else if (mode === 'autonomous' && campaignBlockedReason) {
            leadStatus = 'blocked';
            leadError = campaignBlockedReason;
          }
          return {
            user_id: user.id,
            campaign_id: campaign.id,
            business_name: businessName,
            phone,
            address: place.formattedAddress ?? null,
            website: place.websiteUri ?? null,
            category: place.primaryTypeDisplayName?.text ?? (category || null),
            place_id: place.id ?? null,
            first_dm_draft: personalized,
            status: leadStatus,
            error: leadError,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (leadRows.length > 0) {
        const { error: leadErr } = await admin.from('wa_leads').insert(leadRows);
        if (leadErr) throw new Error(leadErr.message);
      }

      return json({
        campaign,
        draftTemplate,
        leadsCreated: leadRows.length,
        blocked: Boolean(campaignBlockedReason),
        message:
          leadRows.length === 0
            ? 'No matching businesses with unsuppressed numbers were returned from Google Maps.'
            : campaignBlockedReason ?? `Found ${leadRows.length} leads from Google Maps.`,
      });
    }

    if (action === 'update_campaign_mode') {
      const campaignId = String(body.campaignId ?? '').trim();
      const mode = body.mode === 'approval' ? 'approval' : 'autonomous';
      if (!campaignId) return json({ error: 'Missing campaignId.' }, 400);
      const { error } = await admin
        .from('wa_campaigns')
        .update({ mode, updated_at: new Date().toISOString() })
        .eq('id', campaignId)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true, mode });
    }

    if (action === 'approve_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const draft = typeof body.firstDmDraft === 'string' ? body.firstDmDraft.trim().slice(0, 1000) : undefined;
      const meta = await loadReadinessAndCaps();
      const { data: lead } = await admin
        .from('wa_leads')
        .select('id, phone, status')
        .eq('id', leadId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!lead) return json({ error: 'Lead not found.' }, 404);
      if (lead.status === 'stopped') return json({ error: 'This number opted out (STOP) and cannot be messaged.' }, 409);

      const nextStatus = !lead.phone ? 'blocked' : meta.readiness.whatsappConnected ? 'ready' : 'blocked';
      const nextError = !lead.phone
        ? 'No phone number listed on Google Maps.'
        : !meta.readiness.whatsappConnected
          ? 'Connect WhatsApp Business in Settings → Connected Accounts (PlugKit) to send.'
          : null;

      const patch: Record<string, unknown> = {
        status: nextStatus,
        error: nextError,
        updated_at: new Date().toISOString(),
      };
      if (draft !== undefined) patch.first_dm_draft = draft;

      const { error } = await admin.from('wa_leads').update(patch).eq('id', lead.id).eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true, status: nextStatus, error: nextError });
    }

    if (action === 'pause_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const { error } = await admin
        .from('wa_leads')
        .update({ status: 'paused', next_followup_at: null, updated_at: new Date().toISOString() })
        .eq('id', leadId)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === 'resume_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const { data: lead } = await admin
        .from('wa_leads')
        .select('id, status')
        .eq('id', leadId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!lead) return json({ error: 'Lead not found.' }, 404);
      if (lead.status === 'stopped') {
        return json({ error: 'Opted-out (STOP) numbers are permanently suppressed.' }, 409);
      }
      const { error } = await admin
        .from('wa_leads')
        .update({ status: 'needs_approval', updated_at: new Date().toISOString() })
        .eq('id', leadId)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === 'stop_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const { data: lead } = await admin
        .from('wa_leads')
        .select('id, phone')
        .eq('id', leadId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!lead) return json({ error: 'Lead not found.' }, 404);

      const digits = normalizePhoneDigits(lead.phone);
      if (digits) {
        await admin.from('wa_suppressions').upsert(
          { user_id: user.id, phone_digits: digits, reason: 'stop' },
          { onConflict: 'user_id,phone_digits' },
        );
      }
      const { error } = await admin
        .from('wa_leads')
        .update({ status: 'stopped', next_followup_at: null, updated_at: new Date().toISOString() })
        .eq('id', lead.id)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true, suppressed: Boolean(digits) });
    }

    if (action === 'mark_not_interested') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const rejectionReason = String(body.rejectionReason ?? '').trim().slice(0, 500) || null;
      const { error } = await admin
        .from('wa_leads')
        .update({
          status: 'not_interested',
          rejection_reason: rejectionReason,
          next_followup_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', leadId)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === 'submit_feedback') {
      const leadId = String(body.leadId ?? '').trim();
      const rejectionReason = String(body.rejectionReason ?? '').trim().slice(0, 500);
      const founderFeedback = String(body.founderFeedback ?? '').trim().slice(0, 1000);
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      if (!rejectionReason && !founderFeedback) {
        return json({ error: 'Share the reason or what we can improve.' }, 400);
      }
      const { error } = await admin
        .from('wa_leads')
        .update({
          status: 'not_interested',
          rejection_reason: rejectionReason || null,
          founder_feedback: founderFeedback || null,
          next_followup_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', leadId)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Unexpected Sales MVP error.' }, 500);
  }
});
