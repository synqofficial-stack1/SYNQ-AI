import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';

import { metaAccount, sendMetaTemplate } from './meta.ts';

const HOUR = 3_600_000;
const channels = ['whatsapp', 'instagram', 'facebook', 'messenger', 'x', 'twitter'];
type Conversation = { id: string; accountId: string; platform: string };
type InboxMessage = { id: string; direction: string; message: string | null; createdAt: string };

export async function plugkit<T>(path: string, body?: object, key?: string): Promise<T> {
  const token = Deno.env.get('PLUGKIT_API_KEY')?.trim();
  if (!token) throw new Error('PlugKit is not configured.');
  const base = (Deno.env.get('PLUGKIT_API_BASE') || 'https://api.plugkit.co/v1').replace(/\/$/, '');
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('PlugKit returned HTTP ' + response.status + '.');
  return await response.json() as T;
}

export async function qualifyLead(db: SupabaseClient, owner: string, input: Record<string, unknown>) {
  const id = String(input.leadId ?? '');
  const source = String(input.consentSource ?? '').trim().slice(0, 500);
  const existing = String(input.conversationId ?? '').trim().slice(0, 200);
  const template = String(input.templateName ?? '').trim().slice(0, 200);
  const followup = String(input.followupTemplate ?? '').trim().slice(0, 200);
  const language = String(input.language ?? '').trim().slice(0, 30);
  if (!source) throw new Error('Record how the contact agreed to receive these messages.');

  const { data: lead, error } = await db.from('wa_leads').select('*').eq('user_id', owner).eq('id', id).single();
  if (error || !lead || !['needs_approval', 'ready', 'blocked'].includes(lead.status) || lead.qualified_at || lead.first_sent_at) {
    throw new Error('This lead cannot be qualified for a new sequence.');
  }
  const { data: accounts, error: accountError } = await db.from('plugkit_accounts')
    .select('account_id,platform').eq('user_id', owner).eq('status', 'connected');
  if (accountError) throw accountError;
  let conversation: Conversation;
  if (existing) {
    const { data } = await plugkit<{ data: Conversation }>('/inbox/conversations/' + encodeURIComponent(existing));
    conversation = data;
    if (!conversation || !channels.includes(conversation.platform) ||
        !accounts?.some(account => account.account_id === conversation.accountId)) {
      throw new Error('Choose a conversation on one of your connected messaging accounts.');
    }
    if (conversation.platform === 'whatsapp') throw new Error('Use the WhatsApp number and approved templates for WhatsApp outreach.');
    if (!String(input.firstMessage ?? '').trim() || !String(input.followupMessage ?? '').trim()) {
      throw new Error('Enter a first message and follow-up for this conversation.');
    }
  } else if (metaAccount(owner)) {
    const accountId = metaAccount(owner)!;
    const phone = String(lead.phone ?? '').replace(/[\s().-]/g, '');
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) throw new Error('This lead needs an international WhatsApp number.');
    if (!template || !followup || !language) throw new Error('Enter both approved WhatsApp templates and their language.');
    conversation = {id: 'meta:' + accountId + ':' + phone.slice(1), accountId, platform: 'whatsapp'};
  } else {
    const account = accounts?.filter(account => account.platform === 'whatsapp');
    if (account?.length !== 1) throw new Error('Connect exactly one WhatsApp Business account or link a social conversation.');
    const phone = String(lead.phone ?? '').replace(/[\s().-]/g, '');
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) throw new Error('This lead needs an international WhatsApp number.');
    if (!template || !followup || !language) throw new Error('Enter both approved WhatsApp templates and their language.');
    const { templates } = await plugkit<{templates: {name: string; language: string; status: string; bodyVariables?: number}[]}>(
      '/accounts/' + encodeURIComponent(account[0].account_id) + '/message-templates',
    );
    if (![template, followup].every(name => templates?.some(item =>
      item.name === name && item.language === language && item.status === 'APPROVED' && !item.bodyVariables))) {
      throw new Error('Use approved WhatsApp templates in the selected language without required body variables.');
    }
    const { data } = await plugkit<{data: Conversation}>('/inbox/conversations', {
      accountId: account[0].account_id,
      contactHandle: phone.slice(1),
      externalConversationId: phone.slice(1),
    });
    if (!data?.id || data.accountId !== account[0].account_id || data.platform !== 'whatsapp') {
      throw new Error('PlugKit did not return the expected WhatsApp conversation.');
    }
    conversation = data;
  }
  const { data: campaign, error: campaignError } = await db.from('wa_campaigns').select('status,blocked_reason')
    .eq('id', lead.campaign_id).eq('user_id', owner).single();
  if (campaignError || !campaign) throw new Error('Could not load this campaign.');
  if (campaign.status === 'blocked' &&
      /^(Connect your WhatsApp Business account|Add an approved Meta WhatsApp)/.test(campaign.blocked_reason ?? '')) {
    const { error: unblockError } = await db.from('wa_campaigns').update({status: 'active', blocked_reason: null})
      .eq('id', lead.campaign_id).eq('user_id', owner).eq('status', 'blocked');
    if (unblockError) throw unblockError;
  } else if (campaign.status !== 'active') {
    throw new Error('This campaign is not active.');
  }
  const now = new Date().toISOString();
  const { data: saved, error: saveError } = await db.from('wa_leads').update({
    qualified_at: now, consent_source: source,
    conversation_id: conversation.id, delivery_account: conversation.accountId,
    delivery_platform: conversation.platform, template_language: language || null,
    followup_template: conversation.platform === 'whatsapp' ? followup : String(input.followupMessage).trim().slice(0, 1000),
    first_dm_draft: conversation.platform === 'whatsapp' ? template : String(input.firstMessage).trim().slice(0, 1000),
    status: 'ready', error: null, sync_after: now, updated_at: now,
  }).eq('id', id).eq('user_id', owner).eq('status', lead.status).is('qualified_at', null).select('id').maybeSingle();
  if (saveError || !saved) throw new Error('Could not qualify this lead. Check its status and whether the conversation is already linked.');
}

export async function runDelivery(db: SupabaseClient) {
  const now = new Date().toISOString();
  const { data: leads, error } = await db.from('wa_leads').select('*')
    .not('qualified_at', 'is', null).in('status', ['ready', 'sent', 'replied'])
    .lte('sync_after', now).order('sync_after').limit(8);
  if (error) throw error;
  for (const lead of leads ?? []) {
    const retryAt = new Date(Date.now() + 2 * 60_000).toISOString();
    const { data: claim, error: claimError } = await db.from('wa_leads').update({sync_after: retryAt})
      .eq('id', lead.id).eq('sync_after', lead.sync_after).select('id').maybeSingle();
    if (claimError || !claim) continue;
    try {
      await processLead(db, lead);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Sales delivery could not be processed.';
      await db.from('wa_leads').update({error: message}).eq('id', lead.id).in('status', ['ready','sent','replied']);
    }
  }
  return leads?.length ?? 0;
}

// Inbox polling uses the same read API on every supported channel.
async function processLead(db: SupabaseClient, lead: Record<string, string> & { followup_count: number }) {
  const directMeta = lead.conversation_id.startsWith('meta:');
  if (directMeta && (metaAccount(lead.user_id) !== lead.delivery_account || !Deno.env.get('META_APP_SECRET') || !Deno.env.get('META_WEBHOOK_VERIFY_TOKEN'))) {
    throw new Error('Configure the Meta WhatsApp account and signed webhook before sending.');
  }
  const path = '/inbox/conversations/' + encodeURIComponent(lead.conversation_id) + '/messages';
  const incoming: InboxMessage[] = [];
  if (!directMeta) {
    const { data: account, error: accountError } = await db.from('plugkit_accounts').select('account_id')
      .eq('account_id', lead.delivery_account).eq('user_id', lead.user_id).eq('status', 'connected').maybeSingle();
    if (accountError || !account) throw new Error('Reconnect the linked PlugKit account.');
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const results = await plugkit<{messages: InboxMessage[]; pagination: {hasMore: boolean; nextCursor?: string}}>(
        path + '?limit=50' + (cursor ? '&before=' + encodeURIComponent(cursor) : ''),
      );
      if (!Array.isArray(results.messages)) throw new Error('PlugKit returned an unexpected inbox response.');
      const messages = results.messages.filter(message => message.direction === 'incoming' && Number.isFinite(Date.parse(message.createdAt)));
      incoming.push(...messages);
      if (!results.pagination?.hasMore || results.messages.some(message => Date.parse(message.createdAt) < Date.parse(lead.qualified_at))) break;
      cursor = results.pagination.nextCursor;
      if (!cursor || page === 9) throw new Error('The inbox requires review before sending.');
    }
  }
  const recent = incoming.filter(message => Date.parse(message.createdAt) >= Date.parse(lead.qualified_at));
  const stop = incoming.some(message => /^(?:stop|unsubscribe|opt[ -]?out|do not (?:contact|message) me|please stop)[.!\s]*$/i.test(message.message?.trim() ?? ''));
  const declined = recent.some(message => /^(?:no thanks|not interested|no thank you)[.!\s]*$/i.test(message.message?.trim() ?? ''));
  if (stop) {
    const { error } = await db.rpc('wa_stop_lead', {p_owner: lead.user_id, p_lead: lead.id});
    if (error) throw error;
  }
  if (recent.length) {
    const { error } = await db.from('wa_messages').upsert(recent.map(message => ({
      user_id: lead.user_id, lead_id: lead.id, direction: 'inbound', body: message.message || '[Attachment]',
      provider_message_id: message.id, kind: 'text', created_at: message.createdAt,
    })), {onConflict: 'lead_id,provider_message_id', ignoreDuplicates: true});
    if (error) throw error;
  }
  if (stop) return;
  const newest = recent.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  if (newest) {
    const { error } = await db.from('wa_leads').update({
      status: declined ? 'not_interested' : 'replied',
      rejection_reason: declined ? 'Contact declined in the inbox.' : null,
      last_inbound_at: newest.createdAt, next_followup_at: null, error: null,
    }).eq('id', lead.id).in('status', ['ready','sent','replied']);
    if (error) throw error;
    return;
  }
  const step = lead.first_sent_at ? lead.followup_count + 1 : 0;
  if (lead.status === 'replied' || step > 2 ||
      (step > 0 && (!lead.next_followup_at || Date.parse(lead.next_followup_at) > Date.now()))) return;

  if (['instagram', 'facebook', 'messenger'].includes(lead.delivery_platform) &&
      !incoming.some(message => Date.now() - Date.parse(message.createdAt) < 24 * HOUR)) {
    throw new Error('This social conversation needs a new inbound message to open its 24-hour window.');
  }

  const content = step === 0 ? lead.first_dm_draft : lead.followup_template;
  const isWhatsApp = lead.delivery_platform === 'whatsapp';
  const payload = isWhatsApp ? {template: {name: content, language: lead.template_language}} : {text: content};
  const { data: reserved, error: attemptError } = await db.from('wa_delivery_attempts').upsert({
    lead_id: lead.id, step, payload, conversation_id: lead.conversation_id,
  }, {onConflict: 'lead_id,step', ignoreDuplicates: true}).select('lead_id').maybeSingle();
  if (attemptError) throw attemptError;
  if (directMeta && !reserved) throw new Error('An earlier Meta send attempt exists. Check WhatsApp Manager before resending.');
  const { data: attempt, error: readError } = await db.from('wa_delivery_attempts').select('*')
    .eq('lead_id', lead.id).eq('step', step).single();
  if (readError || !attempt) throw readError ?? new Error('Missing delivery attempt.');
  // Bound automatic retries for sends with an unknown outcome.
  if (Date.now() - Date.parse(attempt.created_at) >= 23 * HOUR) throw new Error('Review this delivery in PlugKit before retrying.');
  const { data: current, error: currentError } = await db.from('wa_leads').select('id,wa_campaigns!inner(status)')
    .eq('id', lead.id).eq('status', lead.status).eq('wa_campaigns.status', 'active').maybeSingle();
  if (currentError) throw currentError;
  if (!current) return;
  const sent: {messageId: string; sentAt: string; message?: {status?: string}} = directMeta ? await sendMetaTemplate(lead.delivery_account, lead.conversation_id.split(':')[2], attempt.payload.template) : (await plugkit<{data: {messageId: string; sentAt: string; message?: {status?: string}}}>(
    path, attempt.payload, 'synq-sales-' + lead.id + '-' + step,
  )).data;
  if (!sent?.messageId || !Number.isFinite(Date.parse(sent.sentAt)) ||
      ['failed','undelivered'].includes(sent.message?.status ?? '')) throw new Error('PlugKit did not confirm delivery.');
  const { error: completionError } = await db.rpc('wa_complete_send', {
    p_lead: lead.id, p_step: step, p_provider: sent.messageId, p_sent: sent.sentAt,
    p_body: isWhatsApp ? 'WhatsApp template: ' + attempt.payload.template.name : attempt.payload.text,
    p_kind: step ? 'followup_' + step : isWhatsApp ? 'template' : 'text',
  });
  if (completionError) throw completionError;
}
