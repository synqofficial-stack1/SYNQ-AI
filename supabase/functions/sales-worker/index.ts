import { createClient } from 'jsr:@supabase/supabase-js@2';
import { runDelivery } from '../sales-mvp/delivery.ts';

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response(null, {status: 405});
  const secret = Deno.env.get('SALES_WORKER_SECRET');
  if (!secret || request.headers.get('x-sales-worker') !== secret) return new Response(null, {status: 401});
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key || !(Deno.env.get('PLUGKIT_API_KEY') || Deno.env.get('META_GENERATED_TOKEN'))) return new Response(null, {status: 503});
  try {
    const count = await runDelivery(createClient(url, key, {auth: {persistSession: false}}));
    return Response.json({processed: count});
  } catch {
    return Response.json({error: 'Sales worker could not load its queue.'}, {status: 500});
  }
});
