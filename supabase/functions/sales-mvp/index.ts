// Sales MVP Edge Function.
//
// Implements the 3-step MVP Sales workflow:
//   1. Find local businesses via Google Places API (New) — capped at 20 leads/day.
//   2. Qualify and queue opted-in leads after review.
//   3. Check PlugKit conversations and deliver up to two scheduled follow-ups.

import { metaAccount } from './meta.ts';
import { qualifyLead } from './delivery.ts';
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
        metaConfigured: Boolean(metaAccount(user.id) && Deno.env.get('META_APP_SECRET') && Deno.env.get('META_WEBHOOK_VERIFY_TOKEN')),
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
          .order('created_at', { ascending: false })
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
        messages: (messagesRes.data ?? []).reverse(),
        suppressedCount: (suppressionsRes.data ?? []).length,
      });
    }

    if (action === 'create_campaign') {
      const offer = String(body.offer ?? '').trim();
      const location = String(body.location ?? '').trim();
      const category = String(body.category ?? '').trim();
      const templateName = String(body.templateName ?? '').trim() || null;
      const mode = 'approval';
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

      const { data: suppressedRows, error: suppressionError } = await admin
        .from('wa_suppressions')
        .select('phone_digits')
        .eq('user_id', user.id);
      if (suppressionError) throw new Error(suppressionError.message);
      const suppressed = new Set((suppressedRows ?? []).map((r) => r.phone_digits));

      const { data: campaign, error: campErr } = await admin
        .from('wa_campaigns')
        .insert({
          user_id: user.id,
          offer: offer.slice(0, 400),
          location: location.slice(0, 160),
          category: category ? category.slice(0, 120) : null,
          mode,
          status: 'active',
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
          const leadStatus = 'needs_approval';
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
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      const { data: count, error: leadErr } = await admin.rpc('wa_add_discovered_leads', {
        p_owner: user.id, p_campaign: campaign.id, p_rows: leadRows,
      });
      if (leadErr) throw new Error(leadErr.message);
      const leadsCreated = count ?? 0;

      return json({
        campaign,
        draftTemplate,
        leadsCreated,
        blocked: false,
        message:
          leadsCreated === 0
            ? 'No eligible businesses were added. Check your search and remaining daily lead limit.'
            : `Found ${leadsCreated} leads from Google Maps.`,
      });
    }

    if (action === 'approve_lead') {
      try {
        await qualifyLead(admin, user.id, body);
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : 'Could not qualify this lead.' }, 409);
      }
      return json({ ok: true, status: 'ready' });
    }

    if (action === 'pause_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const { error } = await admin
        .from('wa_leads')
        .update({ status: 'paused', next_followup_at: null, updated_at: new Date().toISOString() })
        .eq('id', leadId)
        .eq('user_id', user.id);
      if (error?.code === 'PT409') return json({ error: error.message }, 409);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === 'resume_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const { data: lead } = await admin
        .from('wa_leads')
        .select('id, status, qualified_at, first_sent_at, followup_count, delivery_platform')
        .eq('id', leadId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!lead) return json({ error: 'Lead not found.' }, 404);
      if (lead.status !== 'paused') return json({ error: 'Only paused leads can resume.' }, 409);
      const shortWindow = ['instagram', 'facebook', 'messenger'].includes(lead.delivery_platform);
      const schedule = shortWindow ? [4, 12] : [24, 72];
      const delayHours = schedule[lead.followup_count];
      const { error } = await admin
        .from('wa_leads')
        .update({
          status: lead.first_sent_at ? 'sent' : lead.qualified_at ? 'ready' : 'needs_approval',
          next_followup_at: lead.first_sent_at && lead.followup_count < 2
            ? new Date(Date.parse(lead.first_sent_at) + delayHours * 3_600_000).toISOString()
            : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', leadId)
        .eq('user_id', user.id).eq('status', 'paused');
      if (error?.code === 'PT409') return json({ error: error.message }, 409);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === 'stop_lead') {
      const leadId = String(body.leadId ?? '').trim();
      if (!leadId) return json({ error: 'Missing leadId.' }, 400);
      const { data: suppressed, error } = await admin.rpc('wa_stop_lead', {
        p_owner: user.id,
        p_lead: leadId,
      });
      if (error?.code === 'PT409') return json({ error: error.message }, 409);
      if (error) throw new Error(error.message);
      if (suppressed === null) return json({ error: 'Lead not found.' }, 404);
      return json({ ok: true, suppressed });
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
      if (error?.code === 'PT409') return json({ error: error.message }, 409);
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
      if (error?.code === 'PT409') return json({ error: error.message }, 409);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Unexpected Sales MVP error.' }, 500);
  }
});
