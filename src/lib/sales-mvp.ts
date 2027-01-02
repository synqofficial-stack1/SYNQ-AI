import { supabase } from '@/lib/supabase';

export type SalesMode = 'autonomous' | 'approval';

export type WaCampaign = {
  id: string;
  offer: string;
  location: string;
  category: string | null;
  mode: SalesMode;
  status: 'active' | 'paused' | 'blocked' | 'completed';
  blocked_reason: string | null;
  template_name: string | null;
  max_leads: number;
  created_at: string;
  updated_at: string;
};

export type WaLeadStatus =
  | 'needs_approval'
  | 'ready'
  | 'sent'
  | 'replied'
  | 'not_interested'
  | 'stopped'
  | 'paused'
  | 'blocked'
  | 'failed';

export type WaLead = {
  id: string;
  campaign_id: string;
  qualified_at?: string | null;
  business_name: string;
  phone: string | null;
  address: string | null;
  website: string | null;
  category: string | null;
  place_id: string | null;
  first_dm_draft: string | null;
  status: WaLeadStatus;
  rejection_reason: string | null;
  founder_feedback: string | null;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  next_followup_at: string | null;
  followup_count: number;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type WaMessage = {
  id: string;
  lead_id: string;
  direction: 'outbound' | 'inbound';
  body: string;
  provider_message_id: string | null;
  kind: 'text' | 'template' | 'followup_1' | 'followup_2' | 'ai_reply';
  created_at: string;
};

export type SalesMvpState = {
  limits: {
    leadsDaily: number;
    leadsUsedToday: number;
    repliesDaily: number;
    repliesUsedToday: number;
  };
  readiness: {
    placesConfigured: boolean;
    geminiConfigured: boolean;
    plugkitConfigured: boolean;
    metaConfigured?: boolean;
    whatsappConnected: boolean;
    whatsappAccountName: string | null;
  };
  campaigns: WaCampaign[];
  leads: WaLead[];
  messages: WaMessage[];
  suppressedCount: number;
};

async function callSalesMvp<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sales-mvp', { body });
  if (error) {
    let message = error.message || 'Could not reach Sales MVP service.';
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

export function loadSalesMvp(): Promise<SalesMvpState> {
  return callSalesMvp<SalesMvpState>({ action: 'list' });
}

export function createSalesCampaign(input: {
  offer: string;
  location: string;
  category?: string;
  templateName?: string;
  mode: SalesMode;
  maxLeads?: number;
}): Promise<{
  campaign: WaCampaign;
  draftTemplate: string;
  leadsCreated: number;
  blocked: boolean;
  message: string;
}> {
  return callSalesMvp({ action: 'create_campaign', ...input });
}

export function approveSalesLead(leadId: string, qualification: {
  consentSource: string; conversationId: string; templateName: string; followupTemplate: string;
  language: string; firstMessage: string; followupMessage: string;
}) {
  return callSalesMvp<{ ok: boolean; status: WaLeadStatus; error: string | null }>({
    action: 'approve_lead',
    leadId,
    ...qualification,
  });
}

export function pauseSalesLead(leadId: string) {
  return callSalesMvp<{ ok: boolean }>({ action: 'pause_lead', leadId });
}

export function resumeSalesLead(leadId: string) {
  return callSalesMvp<{ ok: boolean }>({ action: 'resume_lead', leadId });
}

export function stopSalesLead(leadId: string) {
  return callSalesMvp<{ ok: boolean; suppressed: boolean }>({ action: 'stop_lead', leadId });
}

export function markLeadNotInterested(leadId: string, rejectionReason?: string) {
  return callSalesMvp<{ ok: boolean }>({
    action: 'mark_not_interested',
    leadId,
    rejectionReason,
  });
}

export function submitFounderFeedback(input: {
  leadId: string;
  rejectionReason: string;
  founderFeedback: string;
}) {
  return callSalesMvp<{ ok: boolean }>({ action: 'submit_feedback', ...input });
}
