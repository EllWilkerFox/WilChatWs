/*
 * Funcion "bots" de Wil Chat Ws (Appwrite Function, runtime node-22, sin dependencias).
 * Hace dos cosas:
 *  1) Evento: cuando se crea un mensaje dirigido a un bot con webhook, llama al webhook.
 *  2) HTTP: recibe { token, to_username, body, kind, media_url, meta } y envia el mensaje
 *     como si lo escribiera el bot (valida el token del bot).
 */
const DB = 'chat';

export default async ({ req, res }) => {
  const endpoint = (process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_FUNCTION_ENDPOINT || 'https://cloud.appwrite.io/v1').replace(/\/+$/, '');
  const project = process.env.APPWRITE_FUNCTION_PROJECT_ID || '';
  const key = (req.headers && req.headers['x-appwrite-key']) || '';

  const api = async (method, path, body, queries) => {
    const url = new URL(endpoint + path);
    url.searchParams.append('project', project);
    (queries || []).forEach((q, i) => url.searchParams.append('queries[' + i + ']', q));
    const r = await fetch(url.toString(), {
      method,
      headers: { 'x-appwrite-key': key, 'content-type': 'application/json' },
      body: body === undefined || body === null ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { /* no json */ }
    if (!r.ok) throw new Error((json && json.message) || ('HTTP ' + r.status));
    return json;
  };
  const qEq = (attribute, value) => JSON.stringify({ method: 'equal', attribute, values: [value] });
  const qLimit = n => JSON.stringify({ method: 'limit', values: [n] });
  const docs = res => (res && res.documents) || [];
  const newId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

  try {
    // ---------- 1) Ejecucion por evento: mensaje nuevo -> webhook del bot ----------
    if (req.headers && req.headers['x-appwrite-trigger'] === 'event') {
      const body = req.bodyJson || {};
      const doc = body.payload;
      if (!doc || !doc.receiver_id) return res.json({ ok: true, skipped: true });
      const bot = docs(await api('GET', `/databases/${DB}/collections/bots/documents`, null, [qEq('profile_id', doc.receiver_id), qLimit(1)]))[0];
      if (!bot || !bot.webhook_url) return res.json({ ok: true, skipped: true });
      let sender = null;
      try { sender = await api('GET', `/databases/${DB}/collections/profiles/documents/${encodeURIComponent(doc.sender_id)}`); } catch (e) { sender = null; }
      let meta = {};
      try { meta = JSON.parse(doc.meta || '{}'); } catch (e) { meta = {}; }
      const payload = {
        event: 'message',
        from: sender ? sender.username : '',
        message: { id: doc.$id, kind: doc.kind, body: doc.body || '', media_url: doc.media_url || '', meta, created_at: doc.$createdAt }
      };
      let status = 0;
      try {
        const wr = await fetch(bot.webhook_url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
        status = wr.status;
      } catch (e) { status = -1; }
      return res.json({ ok: true, webhook: status });
    }

    // ---------- 2) Ejecucion HTTP: el bot responde ----------
    const data = req.bodyJson || {};
    const token = String(data.token || '').trim();
    const toUsername = String(data.to_username || '').trim().toLowerCase();
    if (!token) return res.json({ ok: false, error: 'Falta token del bot' }, 400);
    if (!toUsername) return res.json({ ok: false, error: 'Falta to_username' }, 400);

    const bot = docs(await api('GET', `/databases/${DB}/collections/bots/documents`, null, [qEq('token', token), qLimit(1)]))[0];
    if (!bot) return res.json({ ok: false, error: 'Token de bot invalido' }, 401);

    const to = docs(await api('GET', `/databases/${DB}/collections/profiles/documents`, null, [qEq('username', toUsername), qEq('is_bot', false), qLimit(1)]))[0];
    if (!to) return res.json({ ok: false, error: 'Usuario destino no existe' }, 404);

    let owner = null;
    try { owner = await api('GET', `/databases/${DB}/collections/profiles/documents/${encodeURIComponent(bot.owner_id)}`); } catch (e) { owner = null; }

    const perms = new Set();
    [owner && owner.user_id, to.user_id].filter(Boolean).forEach(u => {
      perms.add(`read("user:${u}")`);
      perms.add(`update("user:${u}")`);
    });
    const meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
    const msg = await api('POST', `/databases/${DB}/collections/messages/documents`, {
      documentId: newId(),
      data: {
        sender_id: bot.profile_id,
        receiver_id: to.$id,
        kind: String(data.kind || 'text'),
        body: String(data.body || ''),
        media_url: String(data.media_url || ''),
        meta: JSON.stringify(meta)
      },
      permissions: Array.from(perms)
    });
    return res.json({ ok: true, id: msg.$id });
  } catch (e) {
    return res.json({ ok: false, error: (e && e.message) || String(e) }, 500);
  }
};
