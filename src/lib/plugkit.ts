import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';

export type PlugKitPlatformId =
  | 'whatsapp'
  | 'instagram'
  | 'youtube'
  | 'x'
  | 'linkedin'
  | 'facebook'
  | 'threads'
  | 'tiktok'
  | 'bluesky'
  | 'telegram';

export type PlugKitPlatform = {
  id: PlugKitPlatformId;
  name: string;
  group: 'sales' | 'social';
  authKind: 'oauth' | 'bot_token' | 'bluesky';
  description: string;
  accent: string;
};

export const PLUGKIT_PLATFORMS: PlugKitPlatform[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    group: 'sales',
    authKind: 'oauth',
    description: 'Primary sender for Sales outreach, AI replies, and 24h/72h follow-ups via Meta Cloud API.',
    accent: '#22C55E',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    group: 'social',
    authKind: 'oauth',
    description: 'Business or Creator account for upcoming Marketing reels and DMs.',
    accent: '#E1306C',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    group: 'social',
    authKind: 'oauth',
    description: 'Publish Shorts and videos when Marketing launches.',
    accent: '#EF4444',
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    group: 'social',
    authKind: 'oauth',
    description: 'Connect your handle for threads and social updates.',
    accent: '#737373',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    group: 'social',
    authKind: 'oauth',
    description: 'Personal profile or company page for B2B posts.',
    accent: '#0A66C2',
  },
  {
    id: 'facebook',
    name: 'Facebook Pages',
    group: 'social',
    authKind: 'oauth',
    description: 'Connect a Facebook Page alongside Instagram.',
    accent: '#1877F2',
  },
  {
    id: 'threads',
    name: 'Threads',
    group: 'social',
    authKind: 'oauth',
    description: 'Publish short-form conversational posts.',
    accent: '#737373',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    group: 'social',
    authKind: 'oauth',
    description: 'Cross-post short vertical videos.',
    accent: '#14B8A6',
  },
  {
    id: 'bluesky',
    name: 'Bluesky',
    group: 'social',
    authKind: 'bluesky',
    description: 'Connect using your Bluesky handle.',
    accent: '#0284C7',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    group: 'social',
    authKind: 'bot_token',
    description: 'Connect a Telegram bot with its BotFather token.',
    accent: '#229ED9',
  },
];

export type PlugKitAccount = {
  id: string;
  platform: string;
  account_id: string;
  account_name: string | null;
  status: 'connected' | 'disconnected' | 'pending' | 'error';
  updated_at: string;
};

export type PlugKitStatus = {
  configured: boolean;
  message?: string;
  accounts: PlugKitAccount[];
};

function defaultReturnUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.origin}/settings?section=accounts`;
  }
  return 'https://synq-ai-azure.vercel.app/settings?section=accounts';
}

async function callPlugKit<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('plugkit-connect', { body });
  if (error) {
    let message = error.message || 'Could not reach PlugKit connector.';
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx) {
        const parsed = (await ctx.json()) as { error?: string };
        if (parsed?.error) message = parsed.error;
      }
    } catch {
      // Keep default error message
    }
    throw new Error(message);
  }
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new Error(String((data as { error: unknown }).error));
  }
  return data as T;
}

export async function getPlugKitStatus(): Promise<PlugKitStatus> {
  return callPlugKit<PlugKitStatus>({ action: 'status' });
}

export async function syncPlugKitAccounts(): Promise<PlugKitStatus> {
  return callPlugKit<PlugKitStatus>({ action: 'sync' });
}

export async function startPlugKitConnect(
  platform: PlugKitPlatformId,
  options?: { handle?: string; token?: string; coexistence?: boolean },
): Promise<{ authUrl?: string; connected?: boolean; accounts?: PlugKitAccount[] }> {
  return callPlugKit({
    action: 'connect',
    platform,
    returnUrl: defaultReturnUrl(),
    handle: options?.handle,
    token: options?.token,
    coexistence: options?.coexistence,
  });
}

export async function disconnectPlugKitAccount(accountId: string): Promise<{ accounts: PlugKitAccount[] }> {
  return callPlugKit({ action: 'disconnect', accountId });
}
