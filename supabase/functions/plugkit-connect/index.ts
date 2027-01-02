// PlugKit multi-platform social & WhatsApp Business connector.
//
// Stores `PLUGKIT_API_KEY` strictly on the server as a Supabase Edge Function
// secret. Never exposes API keys or PlugKit profile IDs to public clients
// without authentication. Every request requires a valid Supabase JWT.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const OAUTH_PLATFORMS = new Set([
  'whatsapp',
  'instagram',
  'facebook',
  'threads',
  'tiktok',
  'youtube',
  'x',
  'linkedin',
  'bluesky',
  'meta-ads',
  'google-ads',
]);

const DEFAULT_ALLOWED_HOSTS = new Set([
  'synq-ai-azure.vercel.app',
  'localhost',
  '127.0.0.1',
]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function plugkitBase(): string {
  const raw = (Deno.env.get('PLUGKIT_API_BASE') ?? 'https://api.plugkit.co/v1').trim();
  return raw.replace(/\/+$/, '');
}

function isAllowedReturnUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (DEFAULT_ALLOWED_HOSTS.has(host)) return true;
    const extra = (Deno.env.get('PLUGKIT_ALLOWED_ORIGINS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const item of extra) {
      try {
        const allowed = new URL(item.includes('://') ? item : `https://${item}`);
        if (allowed.hostname.toLowerCase() === host) return true;
      } catch {
        if (item.toLowerCase() === host) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

type PlugKitRemoteAccount = {
  id: string;
  platform: string;
  name: string | null;
  status: string;
};

function normalizeRemoteAccounts(payload: unknown): PlugKitRemoteAccount[] {
  const root = payload as Record<string, unknown> | unknown[] | null;
  const list = Array.isArray(root)
    ? root
    : Array.isArray(root?.accounts)
      ? root.accounts
      : Array.isArray(root?.data)
        ? root.data
        : [];
  const out: PlugKitRemoteAccount[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = String(row.id ?? row.accountId ?? row.account_id ?? '').trim();
    const platform = String(row.platform ?? row.provider ?? '').trim().toLowerCase();
    if (!id || !platform) continue;
    const nameRaw = row.name ?? row.username ?? row.displayName ?? row.handle ?? row.phoneNumber ?? null;
    const statusRaw = String(row.status ?? 'connected').trim().toLowerCase();
    const status = ['connected', 'disconnected', 'pending', 'error'].includes(statusRaw)
      ? statusRaw
      : statusRaw === 'active'
        ? 'connected'
        : 'pending';
    out.push({
      id,
      platform,
      name: nameRaw ? String(nameRaw) : null,
      status,
    });
  }
  return out;
}

async function plugkitFetch(path: string, apiKey: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${apiKey}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(`${plugkitBase()}${path}`, { ...init, headers });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return json({ error: 'Sign in to manage connected accounts.' }, 401);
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
  const apiKey = (Deno.env.get('PLUGKIT_API_KEY') ?? '').trim();

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const action = String(body.action ?? 'status').trim();

  const readCachedAccounts = async () => {
    const { data, error } = await admin
      .from('plugkit_accounts')
      .select('id, platform, account_id, account_name, status, updated_at')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  };

  const getOrCreateProfileId = async (): Promise<string> => {
    const { data: existing } = await admin
      .from('plugkit_profiles')
      .select('plugkit_profile_id')
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing?.plugkit_profile_id) return existing.plugkit_profile_id;

    const { data: profile } = await admin
      .from('profiles')
      .select('business_name, full_name')
      .eq('id', user.id)
      .maybeSingle();
    const displayName = (
      profile?.business_name ||
      profile?.full_name ||
      user.email?.split('@')[0] ||
      'Synq Workspace'
    )
      .toString()
      .slice(0, 80);

    const res = await plugkitFetch('/profiles', apiKey, {
      method: 'POST',
      body: JSON.stringify({ name: displayName }),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // handled below
    }
    if (!res.ok) {
      throw new Error(String(parsed.error ?? parsed.message ?? `PlugKit profile error (${res.status})`));
    }
    const profileObj = (parsed.profile ?? parsed.data ?? parsed) as Record<string, unknown>;
    const profileId = String(profileObj.id ?? profileObj.profileId ?? '').trim();
    if (!profileId) {
      throw new Error('PlugKit did not return a profile id.');
    }

    const { error: insertErr } = await admin
      .from('plugkit_profiles')
      .upsert({ user_id: user.id, plugkit_profile_id: profileId }, { onConflict: 'user_id' });
    if (insertErr) throw new Error(insertErr.message);
    return profileId;
  };

  const syncRemoteAccounts = async (): Promise<unknown[]> => {
    const { data: mapping } = await admin
      .from('plugkit_profiles')
      .select('plugkit_profile_id')
      .eq('user_id', user.id)
      .maybeSingle();
    if (!mapping?.plugkit_profile_id) return await readCachedAccounts();

    const res = await plugkitFetch(
      `/accounts?profileId=${encodeURIComponent(mapping.plugkit_profile_id)}`,
      apiKey,
      { method: 'GET' },
    );
    if (!res.ok) return await readCachedAccounts();
    const remote = normalizeRemoteAccounts(await res.json());

    const remoteKeys = new Set(remote.map((r) => `${r.platform}:${r.id}`));
    const nowIso = new Date().toISOString();
    for (const acc of remote) {
      await admin.from('plugkit_accounts').upsert(
        {
          user_id: user.id,
          platform: acc.platform,
          account_id: acc.id,
          account_name: acc.name,
          status: acc.status,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,platform,account_id' },
      );
    }

    const existing = await readCachedAccounts();
    for (const row of existing) {
      if (!remoteKeys.has(`${row.platform}:${row.account_id}`) && row.status === 'connected') {
        await admin
          .from('plugkit_accounts')
          .update({ status: 'disconnected', updated_at: nowIso })
          .eq('id', row.id)
          .eq('user_id', user.id);
      }
    }
    return await readCachedAccounts();
  };

  try {
    if (action === 'status') {
      if (!apiKey) {
        return json({
          configured: false,
          message:
            'PlugKit is not configured yet. Add PLUGKIT_API_KEY in Supabase Edge Function secrets to enable WhatsApp Business and social connections.',
          accounts: [],
        });
      }
      const accounts = await syncRemoteAccounts();
      return json({ configured: true, accounts });
    }

    if (action === 'sync') {
      if (!apiKey) {
        return json({
          configured: false,
          message: 'PLUGKIT_API_KEY is not configured yet.',
          accounts: [],
        });
      }
      const accounts = await syncRemoteAccounts();
      return json({ configured: true, accounts });
    }

    if (action === 'connect') {
      if (!apiKey) {
        return json(
          {
            error:
              'Add PLUGKIT_API_KEY in Supabase Edge Function secrets before connecting platforms.',
            configured: false,
          },
          503,
        );
      }
      const platform = String(body.platform ?? '').trim().toLowerCase();

      if (platform === 'telegram') {
        const token = String(body.token ?? '').trim();
        if (!token) return json({ error: 'Enter your Telegram bot token.' }, 400);
        const profileId = await getOrCreateProfileId();
        const res = await plugkitFetch('/connect/telegram', apiKey, {
          method: 'POST',
          body: JSON.stringify({ profileId, token }),
        });
        const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          return json(
            { error: String(payload.error ?? payload.message ?? `Telegram connection failed (${res.status}).`) },
            400,
          );
        }
        const accounts = await syncRemoteAccounts();
        return json({ connected: true, accounts });
      }

      if (!OAUTH_PLATFORMS.has(platform)) {
        return json({ error: `Unsupported platform: ${platform || 'unknown'}` }, 400);
      }

      const returnUrl = String(body.returnUrl ?? '').trim();
      if (!returnUrl || !isAllowedReturnUrl(returnUrl)) {
        return json({ error: 'Invalid return URL for OAuth redirect.' }, 400);
      }

      const profileId = await getOrCreateProfileId();
      const qs = new URLSearchParams({ profileId, returnUrl });
      if (platform === 'bluesky' && typeof body.handle === 'string' && body.handle.trim()) {
        qs.set('handle', body.handle.trim());
      }
      if (platform === 'whatsapp' && body.coexistence === true) {
        qs.set('coexistence', 'true');
      }

      const res = await plugkitFetch(`/connect/${encodeURIComponent(platform)}?${qs.toString()}`, apiKey, {
        method: 'GET',
      });
      const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        return json(
          { error: String(payload.error ?? payload.message ?? `Could not start ${platform} connection (${res.status}).`) },
          502,
        );
      }
      const authUrl = String(payload.authUrl ?? payload.url ?? '').trim();
      if (!authUrl) {
        return json({ error: `PlugKit did not return a connection URL for ${platform}.` }, 502);
      }
      return json({ authUrl });
    }

    if (action === 'disconnect') {
      const accountId = String(body.accountId ?? '').trim();
      if (!accountId) return json({ error: 'Missing accountId.' }, 400);

      const { data: row } = await admin
        .from('plugkit_accounts')
        .select('id, account_id')
        .eq('user_id', user.id)
        .eq('account_id', accountId)
        .maybeSingle();
      if (!row) return json({ error: 'Connected account not found.' }, 404);

      if (apiKey) {
        const res = await plugkitFetch(`/accounts/${encodeURIComponent(accountId)}`, apiKey, {
          method: 'DELETE',
        });
        if (!res.ok && res.status !== 404) {
          return json({ error: `PlugKit failed to disconnect (${res.status}).` }, 502);
        }
      }

      await admin.from('plugkit_accounts').delete().eq('id', row.id).eq('user_id', user.id);
      const accounts = await readCachedAccounts();
      return json({ disconnected: true, accounts });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Unexpected PlugKit error.' }, 500);
  }
});
