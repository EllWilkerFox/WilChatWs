/* ============ WIL CHAT WS - bots (API estilo WhatsApp Business) ============ */
'use strict';

let BOTS = [];

function randomToken() {
  const a = new Uint8Array(24);
  (window.crypto || window.msCrypto).getRandomValues(a);
  return Array.from(a).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function loadBots() {
  try {
    BOTS = await dbList('bots', [Q.equal('owner_id', [ME.id]), Q.orderDesc('$createdAt')]);
  } catch (e) { return; }
  renderBots();
}

function renderBots() {
  const box = $('#bots-list');
  if (!BOTS.length) { box.innerHTML = `<div class="dim small">No has creado bots todavía.</div>`; return; }
  box.innerHTML = BOTS.map(b => `<div class="item" data-id="${b.id}">
      <span class="av" style="background:${hashColor(b.profile_id)}">${esc(initials(b.name))}</span>
      <div class="info"><div class="nm">${esc(b.name)}</div><div class="sub">@${esc(b.username)} · bot</div></div>
      <div class="act">
        <button class="btn small" data-do="chat">Chatear</button>
        <button class="btn ghost small" data-do="info">API</button>
      </div>
    </div>`).join('');
  $$('.item', box).forEach(el => {
    const bot = BOTS.find(b => b.id === el.dataset.id);
    el.querySelector('[data-do="chat"]').onclick = () => chatWithBot(bot);
    el.querySelector('[data-do="info"]').onclick = () => showBotInfo(bot);
  });
}

async function chatWithBot(bot) {
  const prof = { id: bot.profile_id, username: bot.username, display_name: bot.name, is_bot: true, user_id: AUTH_UID };
  if (!FRIENDS.some(f => f.profile.id === bot.profile_id)) {
    try {
      await dbCreate('friend_requests', { from_id: ME.id, to_id: bot.profile_id, status: 'accepted' }, pairPerms(AUTH_UID));
      await refreshSocial();
    } catch (e) { /* si ya existe, seguimos */ }
  }
  openChat(prof);
}

function botApiText(bot) {
  const endpoint = A.cfg.endpoint;
  const fn = BOT_FN_ID();
  const project = A.cfg.projectId;
  const body = JSON.stringify({ token: bot.token, to_username: 'usuario_destino', body: 'Hola, soy un bot', kind: 'text' });
  return `POST ${endpoint}/functions/${fn}/executions
X-Appwrite-Project: ${project}
Content-Type: application/json

${JSON.stringify({ body })}`;
}

function showBotInfo(bot) {
  openModal(`
    <h3>${esc(bot.name)} · bot</h3>
    <div class="dim small">Usuario: @${esc(bot.username)}</div>
    <div class="field"><label>Token del bot</label><div class="token-box">${esc(bot.token)}</div></div>
    <div class="field"><label>Webhook (recibe cada mensaje que le escriben)</label><div class="token-box">${esc(bot.webhook_url || 'Sin webhook')}</div></div>
    <div class="field"><label>Responder por API</label>
      <pre class="api">${esc(botApiText(bot))}</pre></div>
    <div class="dim small">También acepta kind (text, image, audio, sticker), media_url y meta dentro del campo body. El webhook recibe {"event":"message","from":"usuario","message":{...}} y debe responder 200 rápido.</div>
    <div class="row">
      <button class="btn small" id="bi-chat" style="flex:1">Chatear</button>
      <button class="btn ghost small" id="bi-close">Cerrar</button>
      <button class="btn danger small" id="bi-del">Eliminar</button>
    </div>
  `);
  $('#bi-close').onclick = closeModal;
  $('#bi-chat').onclick = () => { closeModal(); chatWithBot(bot); };
  $('#bi-del').onclick = async () => {
    if (!confirm('¿Eliminar el bot @' + bot.username + '?')) return;
    try { await dbDelete('bots', bot.id); } catch (e) { return toast(errMsg(e)); }
    try { await dbDelete('profiles', bot.profile_id); } catch (e) { /* el perfil pudo quedar */ }
    closeModal(); toast('Bot eliminado'); loadBots();
  };
}

$('#btn-new-bot').onclick = () => {
  openModal(`
    <h3>Crear bot</h3>
    <div class="field"><label>Usuario del bot (3-20, único)</label><input class="input" id="nb-user" autocapitalize="none" placeholder="mibot"></div>
    <div class="field"><label>Nombre</label><input class="input" id="nb-name" placeholder="Mi Bot"></div>
    <div class="field"><label>Descripción</label><input class="input" id="nb-desc" placeholder="Qué hace tu bot"></div>
    <div class="field"><label>Webhook (opcional, URL https)</label><input class="input" id="nb-hook" placeholder="https://mi-servidor.com/webhook" autocapitalize="none"></div>
    <div class="row">
      <button class="btn small" id="nb-create" style="flex:1">Crear bot</button>
      <button class="btn ghost small" id="nb-cancel">Cancelar</button>
    </div>
    <div class="dim small">Al crearlo recibes un token. Puedes chatear con él como con cualquier contacto; él responde usando la API.</div>
  `);
  $('#nb-cancel').onclick = closeModal;
  $('#nb-create').onclick = async () => {
    const username = ($('#nb-user').value || '').trim().toLowerCase();
    const name = ($('#nb-name').value || '').trim();
    const description = ($('#nb-desc').value || '').trim();
    const webhook = ($('#nb-hook').value || '').trim();
    if (!/^[a-z0-9_.]{3,20}$/.test(username)) return toast('Usuario del bot inválido');
    if (!name) return toast('Escribe un nombre');
    if (webhook && !/^https:\/\//i.test(webhook)) return toast('El webhook debe empezar con https://');
    const btn = $('#nb-create'); btn.disabled = true;
    let pid = '';
    try {
      const used = await dbList('profiles', [Q.equal('username', [username]), Q.limit(1)]);
      if (used.length) { btn.disabled = false; return toast('Ese usuario ya existe'); }
      pid = Appwrite.ID.unique();
      await dbCreate('profiles', { ref: pid, user_id: AUTH_UID, username, display_name: name, bio: description, is_bot: true }, ownerPerms(AUTH_UID), pid);
      const token = randomToken();
      await dbCreate('bots', { owner_id: ME.id, profile_id: pid, username, name, description, webhook_url: webhook, token }, ownerPerms(AUTH_UID));
    } catch (e) {
      if (pid) { try { await dbDelete('profiles', pid); } catch (e2) {} }
      btn.disabled = false;
      return toast(isConflict(e) ? 'Ese usuario ya existe' : errMsg(e));
    }
    closeModal();
    toast('Bot @' + username + ' creado');
    await loadBots();
    const bot = BOTS.find(b => b.username === username);
    if (bot) showBotInfo(bot);
  };
};
