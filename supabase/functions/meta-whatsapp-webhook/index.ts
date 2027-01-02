import { createClient } from 'jsr:@supabase/supabase-js@2';

type Message = {id?: string; from?: string; timestamp?: string; text?: {body?: string}; button?: {text?: string}};
type Event = {entry?: {changes?: {field?: string; value?: {metadata?: {phone_number_id?: string}; messages?: Message[]}}[]}[]};

Deno.serve(async (request) => {
  if (request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    const token = Deno.env.get('META_WEBHOOK_VERIFY_TOKEN');
    const challenge = params.get('hub.challenge');
    if (token && challenge && params.get('hub.mode') === 'subscribe' && params.get('hub.verify_token') === token) {
      return new Response(challenge);
    }
    return new Response(null, {status: 403});
  }
  if (request.method !== 'POST') return new Response(null, {status: 405});

  const secret = Deno.env.get('META_APP_SECRET');
  const owner = Deno.env.get('META_SALES_OWNER_ID');
  const sender = Deno.env.get('META_PHONE_NUMBER_ID');
  const url = Deno.env.get('SUPABASE_URL');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !owner || !sender || !url || !service) return new Response(null, {status: 503});

  const signature = request.headers.get('x-hub-signature-256')?.match(/^sha256=([a-f0-9]{64})$/i)?.[1];
  if (!signature) return new Response(null, {status: 401});
  const body = await request.arrayBuffer();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
  const digest = Uint8Array.from(signature.match(/../g)!, byte => parseInt(byte, 16));
  if (!await crypto.subtle.verify('HMAC', key, digest, body)) return new Response(null, {status: 401});

  const db = createClient(url, service, {auth: {persistSession: false}});
  try {
    const event = JSON.parse(new TextDecoder().decode(body)) as Event;
    for (const entry of event.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== 'messages' || change.value?.metadata?.phone_number_id !== sender) continue;
        for (const message of change.value.messages ?? []) {
          if (!message.id || !message.from || !/^\d+$/.test(message.from)) continue;
          const time = Number(message.timestamp) * 1000;
          if (!Number.isFinite(time) || time <= 0) continue;
          const text = (message.text?.body ?? message.button?.text ?? '[Non-text WhatsApp message]').slice(0, 5000);
          const stop = /^(?:stop|unsubscribe|opt[ -]?out|do not (?:contact|message) me|please stop)[.!\s]*$/i.test(text.trim());
          const declined = /^(?:no thanks|not interested|no thank you)[.!\s]*$/i.test(text.trim());
          const { error } = await db.rpc('wa_record_meta_reply', {
            p_owner: owner, p_sender: sender, p_phone: message.from, p_message: message.id,
            p_body: text, p_received: new Date(time).toISOString(), p_stop: stop, p_declined: declined,
          });
          if (error) throw error;
        }
      }
    }
    return new Response(null, {status: 200});
  } catch {
    return new Response(null, {status: 500});
  }
});
