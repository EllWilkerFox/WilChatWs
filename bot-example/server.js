/*
 * Bot de ejemplo para Wil Chat Ws (sin dependencias).
 * Uso:
 *   1. Crea un bot en la app (Ajustes > Bots > Crear bot) con webhook: http://TU_IP:8787/webhook
 *      (o usa un tunel https como ngrok/cloudflared si el webhook debe ser https publico).
 *   2. Ejecuta:
 *        APPWRITE_ENDPOINT=https://cloud.appwrite.io/v1 APPWRITE_PROJECT_ID=tu_project_id BOT_TOKEN=token_del_bot node server.js
 *   3. Escribele al bot desde la app. El bot recibe el mensaje por el webhook y responde con la API.
 */
const http = require('http');

const PORT = Number(process.env.PORT || 8787);
const ENDPOINT = (process.env.APPWRITE_ENDPOINT || 'https://cloud.appwrite.io/v1').replace(/\/+$/, '');
const PROJECT = process.env.APPWRITE_PROJECT_ID || '';
const FN = process.env.BOT_FUNCTION_ID || 'bots';
const TOKEN = process.env.BOT_TOKEN || '';

async function botReply(toUser, text) {
  const payload = JSON.stringify({ token: TOKEN, to_username: toUser, body: text, kind: 'text' });
  const res = await fetch(`${ENDPOINT}/functions/${FN}/executions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Appwrite-Project': PROJECT },
    body: JSON.stringify({ body: payload, async: false, path: '/', method: 'POST', headers: { 'content-type': 'application/json' } })
  });
  const out = await res.json().catch(() => null);
  let inner = null;
  try { inner = JSON.parse((out && out.responseBody) || '{}'); } catch (e) { /* respuesta no json */ }
  if (!res.ok || !inner || !inner.ok) console.error('Error al responder:', res.status, (out && out.responseBody) || '');
}

function answerFor(text) {
  const t = (text || '').trim().toLowerCase();
  if (t === '/start' || t === 'hola') return '¡Hola! Soy un bot de Wil Chat Ws. Prueba: /hora, /eco texto, /clima';
  if (t === '/hora') return 'Son las ' + new Date().toLocaleTimeString('es');
  if (t.startsWith('/eco')) return t.slice(4).trim() || '(nada que repetir)';
  if (t.startsWith('/clima')) return 'Clima de ejemplo: 27 °C, parcialmente nublado. Conecta una API real aqui.';
  return 'No entendi "' + (text || '').slice(0, 80) + '". Escribe /start para ver comandos.';
}

http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404); return res.end(); }
  let body = '';
  req.on('data', c => body += c);
  req.on('end', async () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    try {
      const ev = JSON.parse(body || '{}');
      if (ev.event !== 'message' || !ev.from || !ev.message) return;
      if (ev.message.kind !== 'text') { await botReply(ev.from, 'Solo leo mensajes de texto por ahora.'); return; }
      await botReply(ev.from, answerFor(ev.message.body));
    } catch (e) { console.error(e); }
  });
}).listen(PORT, () => console.log(`Bot escuchando en http://0.0.0.0:${PORT}/webhook`));
