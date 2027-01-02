export function metaAccount(owner: string): string | null {
  const id = Deno.env.get('META_PHONE_NUMBER_ID')?.trim();
  return owner === Deno.env.get('META_SALES_OWNER_ID') && id && /^\d+$/.test(id) &&
    Deno.env.get('META_GENERATED_TOKEN')?.trim() ? id : null;
}

export async function sendMetaTemplate(account: string, phone: string, template: {name: string; language: string}) {
  const token = Deno.env.get('META_GENERATED_TOKEN')?.trim();
  const version = Deno.env.get('META_GRAPH_VERSION') ?? 'v27.0';
  if (!token || !/^v\d+\.\d+$/.test(version) || !/^\d+$/.test(account) || !/^[1-9]\d{7,14}$/.test(phone)) {
    throw new Error('Check the Meta WhatsApp token, account and recipient configuration.');
  }
  const response = await fetch('https://graph.facebook.com/' + version + '/' + account + '/messages', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: phone, type: 'template',
      template: {name: template.name, language: {code: template.language}},
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Meta returned HTTP ' + response.status + '. Review this attempt before resending.');
  const data = await response.json() as {messages?: {id?: string}[]};
  const messageId = data.messages?.[0]?.id;
  if (!messageId) throw new Error('Meta did not confirm acceptance. Review this attempt before resending.');
  return {messageId, sentAt: new Date().toISOString()};
}
