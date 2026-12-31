/* ============ WIL CHAT WS - amigos, solicitudes, busqueda, estados, perfil ============ */
'use strict';

/* ============ AMIGOS ============ */
async function loadFriends() {
  let frs;
  try {
    frs = await dbList('friend_requests', [
      Q.equal('status', ['accepted']),
      Q.or([Q.equal('from_id', [ME.id]), Q.equal('to_id', [ME.id])]),
      Q.limit(100)
    ]);
  } catch (e) { toast('Error: ' + errMsg(e)); FRIENDS = []; return; }
  const ids = frs.map(r => r.from_id === ME.id ? r.to_id : r.from_id);
  if (!ids.length) { FRIENDS = []; return; }
  let profs = [];
  try { profs = await profilesByIds(ids); } catch (e) { FRIENDS = []; return; }
  const byId = {}; profs.forEach(p => byId[p.id] = p);
  // ultimos mensajes
  let msgs = [];
  try {
    msgs = await dbList('messages', [
      Q.or([Q.equal('sender_id', [ME.id]), Q.equal('receiver_id', [ME.id])]),
      Q.orderDesc('$createdAt'), Q.limit(100)
    ]);
  } catch (e) { msgs = []; }
  const lastByPeer = {};
  for (const m of msgs) {
    const peer = m.sender_id === ME.id ? m.receiver_id : m.sender_id;
    if (!lastByPeer[peer]) lastByPeer[peer] = m;
  }
  FRIENDS = frs.filter(r => byId[r.from_id === ME.id ? r.to_id : r.from_id]).map(r => {
    const pid = r.from_id === ME.id ? r.to_id : r.from_id;
    return { requestId: r.id, profile: byId[pid], lastMsg: lastByPeer[pid] || null };
  });
}

function previewOf(m) {
  if (!m) return 'Toca para chatear';
  const p = m.sender_id === ME.id ? 'Tú: ' : '';
  if (m.kind === 'text') return p + (m.body || '');
  if (m.kind === 'image') return p + '📷 Foto';
  if (m.kind === 'video') return p + '🎥 Video';
  if (m.kind === 'audio') return p + '🎤 Audio';
  if (m.kind === 'sticker') return p + '😀 Sticker';
  return p + '📎 Archivo';
}

function renderFriends() {
  const list = $('#friends-list');
  const sorted = FRIENDS.slice().sort((a, b) => new Date(b.lastMsg ? b.lastMsg.created_at : 0) - new Date(a.lastMsg ? a.lastMsg.created_at : 0));
  if (!sorted.length) { list.innerHTML = ''; $('#friends-empty').classList.remove('hidden'); return; }
  $('#friends-empty').classList.add('hidden');
  list.innerHTML = sorted.map(f => {
    const p = f.profile;
    const time = f.lastMsg ? fmtTime(f.lastMsg.created_at) : '';
    return `<div class="item" data-id="${p.id}">
      ${avatarHTML(p, 'av')}
      <div class="info">
        <div class="nm">${esc(p.display_name || p.username)} ${p.is_bot ? '<span class="dim small">· bot</span>' : ''}</div>
        <div class="sub">${esc(previewOf(f.lastMsg))}</div>
      </div>
      <div class="dim small">${esc(time)}</div>
    </div>`;
  }).join('');
  $$('.item', list).forEach(el => el.onclick = () => {
    const f = FRIENDS.find(x => x.profile.id === el.dataset.id);
    if (f) openChat(f.profile);
  });
}

/* ============ NUEVO CHAT (usuarios agregados) ============ */
async function openNewChatPicker() {
  try { await loadFriends(); renderFriends(); } catch (e) {}
  const sorted = FRIENDS.slice().sort((a, b) => new Date(b.lastMsg ? b.lastMsg.created_at : 0) - new Date(a.lastMsg ? a.lastMsg.created_at : 0));
  const rows = sorted.length ? sorted.map(f => {
    const p = f.profile;
    return `<div class="item" data-id="${p.id}">
      ${avatarHTML(p, 'av')}
      <div class="info">
        <div class="nm">${esc(p.display_name || p.username)} ${p.is_bot ? '<span class="dim small">· bot</span>' : ''}</div>
        <div class="sub">@${esc(p.username)}</div>
      </div>
      <div class="act"><span class="dim small">Chatear ›</span></div>
    </div>`;
  }).join('') : `<div class="dim small" style="padding:10px 4px">No tienes usuarios agregados todavía. Busca a alguien con el buscador de arriba y envíale una solicitud. Cuando la acepten, aparecerá aquí.</div>`;
  openModal(`
    <h3>Nuevo chat</h3>
    <div class="list" id="ncp-list">${rows}</div>
    <button class="btn ghost small" id="ncp-close">Cerrar</button>
  `);
  $$('.item', $('#ncp-list')).forEach(el => el.onclick = () => {
    const f = FRIENDS.find(x => x.profile.id === el.dataset.id);
    if (!f) return;
    closeModal();
    openChat(f.profile);
  });
  $('#ncp-close').onclick = closeModal;
}
const fabNewChat = $('#fab-new-chat');
if (fabNewChat) fabNewChat.onclick = openNewChatPicker;

/* ============ SOLICITUDES ============ */
async function loadRequests() {
  let reqs = [];
  try {
    reqs = await dbList('friend_requests', [
      Q.equal('status', ['pending']),
      Q.or([Q.equal('to_id', [ME.id]), Q.equal('from_id', [ME.id])]),
      Q.limit(100)
    ]);
  } catch (e) { reqs = []; }
  const incoming = reqs.filter(r => r.to_id === ME.id);
  const sent = reqs.filter(r => r.from_id === ME.id);
  const ids = Array.from(new Set(incoming.map(r => r.from_id).concat(sent.map(r => r.to_id))));
  let byId = {};
  if (ids.length) {
    try { (await profilesByIds(ids)).forEach(p => byId[p.id] = p); } catch (e) { byId = {}; }
  }
  REQUESTS = incoming.filter(r => byId[r.from_id]).map(r => ({ req: r, profile: byId[r.from_id] }));
  SENT = sent.filter(r => byId[r.to_id]).map(r => ({ req: r, profile: byId[r.to_id] }));
}

function renderRequests() {
  const box = $('#requests-box'), list = $('#requests-list');
  if (!REQUESTS.length) { box.classList.add('hidden'); list.innerHTML = ''; }
  else {
    box.classList.remove('hidden');
    list.innerHTML = REQUESTS.map(x => `<div class="item" data-id="${x.profile.id}">
      ${avatarHTML(x.profile, 'av')}
      <div class="info"><div class="nm">${esc(x.profile.display_name || x.profile.username)}</div><div class="sub">@${esc(x.profile.username)}</div></div>
      <div class="act">
        <button class="btn small" data-do="acc">Aceptar</button>
        <button class="btn ghost small" data-do="rej">Rechazar</button>
      </div></div>`).join('');
    $$('.item', list).forEach(el => {
      const x = REQUESTS.find(r => r.profile.id === el.dataset.id);
      el.querySelector('[data-do="acc"]').onclick = async e => {
        e.stopPropagation();
        try { await dbUpdate('friend_requests', x.req.id, { status: 'accepted' }); } catch (err) { return toast(errMsg(err)); }
        toast('Ahora son amigos'); await refreshSocial();
      };
      el.querySelector('[data-do="rej"]').onclick = async e => {
        e.stopPropagation();
        try { await dbDelete('friend_requests', x.req.id); } catch (err) { return toast(errMsg(err)); }
        await refreshSocial();
      };
      el.onclick = () => { if (x.profile.is_bot) openChat(x.profile); };
    });
  }
  const badge = $('#badge-req');
  badge.textContent = REQUESTS.length;
  badge.classList.toggle('hidden', !REQUESTS.length);
}

async function refreshSocial() {
  await Promise.all([loadFriends(), loadRequests()]);
  renderFriends(); renderRequests();
}

/* ============ BUSCAR POR USUARIO ============ */
let searchTimer = null;
$('#search-input').addEventListener('input', e => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim().toLowerCase().replace(/^@/, '');
  if (!q) { $('#search-results').classList.add('hidden'); $('#search-results').innerHTML = ''; return; }
  searchTimer = setTimeout(() => doSearch(q), 350);
});

async function doSearch(q) {
  const box = $('#search-results');
  box.classList.remove('hidden');
  box.innerHTML = `<div class="dim small" style="padding:10px 6px">Buscando...</div>`;
  let rows;
  try {
    rows = await dbList('profiles', [Q.orderAsc('username'), Q.limit(100)]);
  } catch (e) { box.innerHTML = `<div class="dim small" style="padding:10px 6px">Error: ${esc(errMsg(e))}</div>`; return; }
  const data = rows.filter(p => p.id !== ME.id && p.username && p.username.toLowerCase().indexOf(q) >= 0).slice(0, 20);
  if (!data.length) { box.innerHTML = `<div class="dim small" style="padding:10px 6px">Nadie con ese usuario.</div>`; return; }
  box.innerHTML = data.map(p => {
    const isFriend = FRIENDS.some(f => f.profile.id === p.id);
    const sent = SENT.some(s => s.profile.id === p.id);
    const incoming = REQUESTS.some(r => r.profile.id === p.id);
    let act;
    if (isFriend) act = `<button class="btn small" data-do="chat">Chatear</button>`;
    else if (incoming) act = `<button class="btn small" data-do="acc">Aceptar</button>`;
    else if (sent) act = `<button class="btn ghost small" data-do="cancel">Cancelar</button>`;
    else act = `<button class="btn small" data-do="add">＋ Agregar</button>`;
    return `<div class="item" data-id="${p.id}">
      ${avatarHTML(p, 'av')}
      <div class="info"><div class="nm">${esc(p.display_name || p.username)} ${p.is_bot ? '<span class="dim small">· bot</span>' : ''}</div><div class="sub">@${esc(p.username)}</div></div>
      <div class="act">${act}</div></div>`;
  }).join('');
  $$('.item', box).forEach(el => {
    const p = data.find(x => x.id === el.dataset.id);
    const btn = el.querySelector('button'); if (!btn) return;
    btn.onclick = async () => {
      const act = btn.dataset.do;
      btn.disabled = true;
      try {
        if (act === 'chat') { openChat(p); return; }
        if (act === 'add') {
          try {
            await dbCreate('friend_requests', { from_id: ME.id, to_id: p.id, status: p.is_bot ? 'accepted' : 'pending' }, pairPerms(AUTH_UID, p.user_id));
          } catch (err) { toast(errMsg(err)); return; }
          toast(p.is_bot ? 'Ahora son amigos' : 'Solicitud enviada a @' + p.username);
        } else if (act === 'acc') {
          const r = REQUESTS.find(x => x.profile.id === p.id);
          if (r) { try { await dbUpdate('friend_requests', r.req.id, { status: 'accepted' }); } catch (err) { return toast(errMsg(err)); } }
          toast('Ahora son amigos');
        } else if (act === 'cancel') {
          const s = SENT.find(x => x.profile.id === p.id);
          if (s) { try { await dbDelete('friend_requests', s.req.id); } catch (err) { toast(errMsg(err)); } }
        }
        await refreshSocial();
        doSearch(q);
      } finally { btn.disabled = false; }
    };
  });
}

/* ============ TIEMPO REAL ============ */
let rtSvc = null, rtSubs = [];
function cleanupRealtime() {
  rtSubs.forEach(s => { try { s.unsubscribe(); } catch (e) {} });
  rtSubs = [];
  if (rtSvc) { try { rtSvc.disconnect(); } catch (e) {} rtSvc = null; }
  realtimeChannels = [];
}
function debounce(fn, ms) { let t = null; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
async function listenRealtime() {
  cleanupRealtime();
  if (!A || !A.client || !window.Appwrite || !window.Appwrite.Realtime) return;
  rtSvc = new Appwrite.Realtime(A.client);
  const db = DB_ID();
  const sub = async (col, cb) => {
    try {
      const s = await rtSvc.subscribe([`databases.${db}.collections.${col}.documents`], cb);
      rtSubs.push(s); realtimeChannels.push(s);
    } catch (e) { console.warn('Tiempo real (' + col + '):', e && e.message); }
  };
  const evType = ev => { const first = (ev && ev.events && ev.events[0]) || ''; return first.split('.').pop() || ''; };

  await sub('messages', ev => {
    if (!ev || !ev.payload) return;
    const m = norm(ev.payload);
    const type = evType(ev);
    if (type === 'create') handleIncomingMessage(m);
    else if (type === 'update') handleReadReceipt(m);
  });

  const socialChanged = debounce(async () => {
    const before = REQUESTS.map(r => r.req.id).join(',');
    await loadRelationsLight();
    renderRequests(); renderFriends();
    if (before !== REQUESTS.map(r => r.req.id).join(',')) toast('Tienes novedades de solicitudes');
  }, 250);
  await sub('friend_requests', socialChanged);

  const statusChanged = debounce(() => loadStatuses(), 400);
  await sub('statuses', statusChanged);

  await sub('stickers', () => { if (!$('#modal').classList.contains('hidden') && $('#stk-grid')) refreshStickers(); });
}
async function loadRelationsLight() {
  await Promise.all([loadFriends(), loadRequests()]);
}

/* ============ ESTADOS ============ */
let STATUSES = []; // [{profile, items:[...]}]

function statusExpiry() { return new Date(Date.now() + 24 * 3600 * 1000).toISOString(); }

async function loadStatuses() {
  let list;
  try {
    list = await dbList('statuses', [
      Q.greaterThan('expires_at', new Date().toISOString()),
      Q.orderAsc('$createdAt'), Q.limit(100)
    ]);
  } catch (e) { return; }
  const ids = Array.from(new Set(list.map(s => s.user_id)));
  const profs = {};
  if (ids.length) {
    try { (await profilesByIds(ids)).forEach(p => profs[p.id] = p); } catch (e) { /* sin perfiles */ }
  }
  const friendIds = new Set(FRIENDS.map(f => f.profile.id));
  const groups = {};
  for (const s of list) {
    if (s.user_id !== ME.id && !friendIds.has(s.user_id)) continue;
    if (!profs[s.user_id]) continue;
    (groups[s.user_id] = groups[s.user_id] || []).push(s);
  }
  STATUSES = Object.keys(groups).map(uid => ({ profile: profs[uid], items: groups[uid] }));
  STATUSES.sort((a, b) => (a.profile.id === ME.id ? -1 : b.profile.id === ME.id ? 1 : 0));
  renderStatuses();
}

function renderStatuses() {
  const list = $('#status-list');
  const mine = STATUSES.find(g => g.profile.id === ME.id);
  let html = `<div class="status-card" id="my-status-card">
      <div class="status-ring"><span class="av" style="background:${hashColor(ME.id)}">${ME.avatar_url ? `<img src="${esc(ME.avatar_url)}">` : esc(initials(ME.display_name || ME.username))}</span></div>
      <div class="info" style="flex:1"><div class="nm">Mi estado</div><div class="sub">${mine ? mine.items.length + ' estado(s) activo(s)' : 'Sin estados activos'}</div></div>
    </div>`;
  const others = STATUSES.filter(g => g.profile.id !== ME.id);
  html += others.map((g, i) => `<div class="status-card" data-gi="${i + (mine ? 1 : 0)}" data-uid="${g.profile.id}">
      <div class="status-ring"><span class="av" style="background:${hashColor(g.profile.id)}">${g.profile.avatar_url ? `<img src="${esc(g.profile.avatar_url)}">` : esc(initials(g.profile.display_name || g.profile.username))}</span></div>
      <div class="info" style="flex:1"><div class="nm">${esc(g.profile.display_name || g.profile.username)}</div>
      <div class="sub">${g.items.length} estado(s) · ${esc(fmtTime(g.items[g.items.length - 1].created_at))}</div></div>
    </div>`).join('');
  list.innerHTML = html;
  $('#status-empty').classList.toggle('hidden', others.length > 0 || !!mine);
  $('#my-status-card').onclick = e => {
    if (mine) openStatusViewer(STATUSES, 0, 0);
    else toast('Usa el botón + de abajo para crear un estado');
  };
  $$('.status-card[data-uid]', list).forEach(el => el.onclick = () => {
    const gi = STATUSES.findIndex(g => g.profile.id === el.dataset.uid);
    if (gi >= 0) openStatusViewer(STATUSES, gi, 0);
  });
}

const fabStatus = $('#fab-new-status');
const fabTextStatus = $('#fab-text-status');
if (fabStatus) fabStatus.onclick = () => { const inp = $('#status-media-input'); if (inp) inp.click(); };
if (fabTextStatus) fabTextStatus.onclick = () => openNewStatus();
const btnNewStatus = $('#btn-new-status');
if (btnNewStatus) btnNewStatus.onclick = () => openNewStatus();

async function publishStatusMedia(f) {
  if (!f) return;
  const mime = f.type || '';
  if (mime.startsWith('image/')) {
    try {
      const blob = await openEditor(f, 1600);
      if (!blob) return;
      toast('Publicando...');
      const url = await uploadMedia(blob, 'jpg', 'image/jpeg');
      await dbCreate('statuses', { user_id: ME.id, kind: 'image', media_url: url, meta: '{}', expires_at: statusExpiry() }, ownerPerms(AUTH_UID));
      toast('Estado publicado'); loadStatuses();
    } catch (err) { toast(err.message || 'No se pudo publicar'); }
    return;
  }
  if (mime.startsWith('video/')) {
    try {
      const dur = await videoDuration(f);
      if (isFinite(dur) && dur > MAX_STATUS_VIDEO_SEC + 0.5) { toast('El video máximo es de 1 min 30 s'); return; }
      const filter = await pickFilter('Estado en video · elige filtro');
      if (filter === null) return;
      toast('Publicando...');
      const url = await uploadMedia(f, extFor(f.type, fileExtName(f.name, 'mp4')), f.type || 'video/mp4');
      await dbCreate('statuses', { user_id: ME.id, kind: 'video', media_url: url, meta: JSON.stringify({ filter, duration: Math.round(dur || 0) }), expires_at: statusExpiry() }, ownerPerms(AUTH_UID));
      toast('Estado publicado'); loadStatuses();
    } catch (err) { toast(err.message || 'No se pudo publicar'); }
    return;
  }
  toast('Elige una foto o un video');
}
const statusMediaInput = $('#status-media-input');
if (statusMediaInput) statusMediaInput.onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (f) await publishStatusMedia(f);
};

let SAREC = null;
function statusAudioSupported() { return !!(navigator.mediaDevices && window.MediaRecorder); }
function stopStatusAudio(keep) {
  return new Promise(resolve => {
    if (!SAREC) return resolve(null);
    const a = SAREC;
    const cleanup = () => {
      clearInterval(a.timer);
      try { a.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
      SAREC = null;
      const bar = $('#ns-audio-bar'); if (bar) bar.classList.add('hidden');
      const btn = $('#ns-audio'); if (btn) { btn.disabled = false; btn.textContent = '🎤 Grabar audio (máx. 50 s)'; }
    };
    if (!keep) { try { if (a.rec.state !== 'inactive') a.rec.stop(); } catch (e) {} cleanup(); return resolve(null); }
    a.rec.onstop = () => {
      const blob = new Blob(a.chunks, { type: a.mime });
      const dur = Math.min(MAX_STATUS_AUDIO_SEC, (Date.now() - a.started) / 1000);
      cleanup();
      resolve({ blob, duration: dur, mime: a.mime });
    };
    try { a.rec.stop(); } catch (e) { cleanup(); resolve(null); }
  });
}
async function finishStatusAudio() {
  if (!SAREC) return;
  const res = await stopStatusAudio(true);
  closeModal();
  if (!res || !res.blob || res.blob.size < 500) { toast('Audio muy corto'); return; }
  try {
    toast('Publicando...');
    const url = await uploadMedia(res.blob, extFor(res.mime, 'webm'), res.mime || 'audio/webm');
    await dbCreate('statuses', { user_id: ME.id, kind: 'audio', media_url: url, meta: JSON.stringify({ duration: Math.round(res.duration) }), expires_at: statusExpiry() }, ownerPerms(AUTH_UID));
    toast('Estado publicado'); loadStatuses();
  } catch (err) { toast(err.message || 'No se pudo publicar'); }
}
async function startStatusAudio() {
  if (SAREC) return;
  if (!statusAudioSupported()) { toast('Este dispositivo no permite grabar audio'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    SAREC = { stream, rec, chunks: [], started: Date.now(), timer: null, mime: mime || 'audio/webm' };
    rec.ondataavailable = e => { if (e.data && e.data.size && SAREC) SAREC.chunks.push(e.data); };
    rec.start(200);
    const bar = $('#ns-audio-bar'); if (bar) bar.classList.remove('hidden');
    const btn = $('#ns-audio'); if (btn) { btn.disabled = true; btn.textContent = 'Grabando...'; }
    const tEl = $('#ns-audio-time'); if (tEl) tEl.textContent = '0:00 / 0:50';
    SAREC.timer = setInterval(() => {
      if (!SAREC) return;
      const s = (Date.now() - SAREC.started) / 1000;
      if (tEl) tEl.textContent = fmtDur(s) + ' / 0:50';
      if (s >= MAX_STATUS_AUDIO_SEC) finishStatusAudio();
    }, 200);
  } catch (e) {
    toast('No se pudo usar el micrófono. ' + (e.message || ''));
  }
}
window.onModalClosed = () => { if (SAREC) stopStatusAudio(false); };

function openNewStatus() {
  if (SAREC) stopStatusAudio(false);
  openModal(`
    <h3>Nuevo estado</h3>
    <textarea class="input" id="ns-text" rows="3" placeholder="Escribe un estado..."></textarea>
    <button class="btn block" id="ns-text-send">Publicar estado de texto</button>
    <div class="row">
      <button class="btn ghost small" id="ns-audio" style="flex:1">🎤 Grabar audio (máx. 50 s)</button>
    </div>
    <div id="ns-audio-bar" class="ns-audio-bar hidden">
      <span class="rec-dot"></span>
      <span id="ns-audio-time">0:00 / 0:50</span>
      <button class="btn small" id="ns-audio-stop">Enviar</button>
      <button class="btn ghost small" id="ns-audio-cancel">Cancelar</button>
    </div>
    <div class="dim small">Tu estado se ve por 24 horas y lo ven tus amigos. El audio dura máximo 50 segundos.</div>
  `);
  $('#ns-text-send').onclick = async () => {
    const text = $('#ns-text').value.trim();
    if (!text) return toast('Escribe algo');
    try { await dbCreate('statuses', { user_id: ME.id, kind: 'text', body: text, meta: '{}', expires_at: statusExpiry() }, ownerPerms(AUTH_UID)); }
    catch (e) { return toast(errMsg(e)); }
    closeModal(); toast('Estado publicado'); loadStatuses();
  };
  $('#ns-audio').onclick = () => startStatusAudio();
  $('#ns-audio-stop').onclick = () => finishStatusAudio();
  $('#ns-audio-cancel').onclick = () => stopStatusAudio(false);
}

/* ============ VISOR DE ESTADOS ============ */
let STV = null;
function openStatusViewer(groups, gi, ii) {
  STV = { groups, gi, ii: ii || 0, timer: null, dur: 0 };
  $('#status-viewer').classList.remove('hidden');
  showStatusItem();
}
function closeStatusViewer() {
  if (STV) clearTimeout(STV.timer);
  const body = $('#stv-body'); $$('video,audio', body).forEach(m => { try { m.pause(); } catch (e) {} });
  $('#stv-body').innerHTML = '';
  STV = null;
  $('#status-viewer').classList.add('hidden');
}
function showStatusItem() {
  if (!STV) return;
  const g = STV.groups[STV.gi];
  if (!g) return closeStatusViewer();
  const it = g.items[STV.ii];
  if (!it) return nextStatusItem();
  clearTimeout(STV.timer);
  const body = $('#stv-body'); body.innerHTML = '';
  setAvatar($('#stv-avatar'), g.profile);
  $('#stv-name').textContent = g.profile.display_name || g.profile.username;
  $('#stv-time').textContent = fmtTime(it.created_at) + ' · ' + it.kind;
  const delBtn = $('#stv-delete');
  if (delBtn) {
    const isMine = (g.profile.id === ME.id);
    delBtn.style.display = isMine ? 'inline-flex' : 'none';
    delBtn.onclick = isMine ? async () => {
      try { await dbDelete('statuses', it.id); } catch (e) { return toast(errMsg(e)); }
      toast('Estado eliminado');
      closeStatusViewer();
      loadStatuses();
    } : null;
  }
  // barras de progreso
  $('#stv-bars').innerHTML = g.items.map((_, i) => `<i><b style="width:${i < STV.ii ? 100 : 0}%"></b></i>`).join('');
  const bar = $$('#stv-bars b')[STV.ii];
  // contenido
  let dur = 5000;
  const filt = filterCss((it.meta || {}).filter || 'none');
  if (it.kind === 'text') {
    body.innerHTML = `<div class="stv-text">${esc(it.body || '')}</div>`;
  } else if (it.kind === 'image') {
    body.innerHTML = `<img src="${esc(it.media_url)}" style="filter:${filt}" alt="">`;
  } else if (it.kind === 'video') {
    body.innerHTML = `<video src="${esc(it.media_url)}" autoplay playsinline controls style="filter:${filt}"></video>`;
    const v = body.querySelector('video');
    dur = 12000;
    v.onloadedmetadata = () => { dur = Math.min(MAX_STATUS_VIDEO_SEC + 1, (isFinite(v.duration) ? v.duration : 12)) * 1000; STV.dur = dur; restartBar(bar, dur); STV.timer = setTimeout(nextStatusItem, dur); };
    v.onended = () => nextStatusItem();
  } else if (it.kind === 'audio') {
    const secs = Math.min(MAX_STATUS_AUDIO_SEC, Number((it.meta || {}).duration || 10) || 10);
    dur = Math.max(3000, secs * 1000);
    body.innerHTML = `<div class="stv-audio"><div class="stv-audio-ic">🎤</div><div class="stv-audio-info">Nota de voz · ${esc(fmtDur(secs))}</div><audio src="${esc(it.media_url)}" controls autoplay></audio></div>`;
    const a = body.querySelector('audio');
    if (a) a.onended = () => nextStatusItem();
  }
  if (it.kind !== 'video') { STV.dur = dur; }
  restartBar(bar, STV.dur || dur);
  STV.timer = setTimeout(nextStatusItem, STV.dur || dur);
  // marcar visto
  if (g.profile.id !== ME.id) {
    dbCreate('status_views', { status_id: it.id, viewer_id: ME.id }, pairPerms(AUTH_UID)).catch(() => {});
  }
  $('#stv-reply-input').placeholder = 'Responder a ' + (g.profile.display_name || g.profile.username);
}
function restartBar(bar, dur) {
  if (!bar) return;
  const parent = bar.parentElement;
  parent.innerHTML = `<b style="width:0;transition:width ${dur}ms linear"></b>`;
  const b = parent.firstElementChild;
  requestAnimationFrame(() => requestAnimationFrame(() => { b.style.width = '100%'; }));
}
function nextStatusItem() {
  if (!STV) return;
  const g = STV.groups[STV.gi];
  if (STV.ii + 1 < g.items.length) { STV.ii++; showStatusItem(); }
  else if (STV.gi + 1 < STV.groups.length) { STV.gi++; STV.ii = 0; showStatusItem(); }
  else closeStatusViewer();
}
function prevStatusItem() {
  if (!STV) return;
  if (STV.ii > 0) { STV.ii--; showStatusItem(); }
  else if (STV.gi > 0) { STV.gi--; STV.ii = STV.groups[STV.gi].items.length - 1; showStatusItem(); }
  else showStatusItem();
}
$('#stv-next').onclick = nextStatusItem;
$('#stv-prev').onclick = prevStatusItem;
$('#stv-close').onclick = closeStatusViewer;
$('#stv-reply-send').onclick = async () => {
  if (!STV) return;
  const g = STV.groups[STV.gi];
  const text = $('#stv-reply-input').value.trim();
  if (!text) return;
  if (g.profile.id === ME.id) return toast('No puedes responder tu propio estado');
  try { await createMessage(g.profile, { kind: 'text', body: '↩ Estado: ' + text }); }
  catch (e) { return toast(errMsg(e)); }
  $('#stv-reply-input').value = '';
  toast('Respuesta enviada');
};

/* ============ EDITAR PERFIL ============ */
$('#btn-edit-profile').onclick = () => {
  openModal(`
    <h3>Editar perfil</h3>
    <div class="field"><label>Nombre visible</label><input class="input" id="ep-name" value="${esc(ME.display_name || '')}"></div>
    <div class="field"><label>Usuario</label><input class="input" id="ep-user" value="${esc(ME.username)}" autocapitalize="none"></div>
    <div class="field"><label>Descripción</label><input class="input" id="ep-bio" value="${esc(ME.bio || '')}" placeholder="Opcional"></div>
    <div class="row">
      <button class="btn ghost small" id="ep-avatar" style="flex:1">Cambiar foto</button>
      <button class="btn small" id="ep-save" style="flex:1">Guardar</button>
    </div>
    <input type="file" id="ep-file" accept="image/*" class="hidden-input">
  `);
  $('#ep-avatar').onclick = () => $('#ep-file').click();
  $('#ep-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const blob = await openEditor(f, 512);
      if (!blob) return;
      toast('Subiendo foto...');
      const url = await uploadMedia(blob, 'jpg', 'image/jpeg');
      await dbUpdate('profiles', ME.id, { avatar_url: url });
      ME.avatar_url = url; renderProfileUI(); toast('Foto actualizada');
    } catch (err) { toast(err.message || 'Error'); }
  };
  $('#ep-save').onclick = async () => {
    const display_name = $('#ep-name').value.trim();
    const username = $('#ep-user').value.trim().toLowerCase();
    const bio = $('#ep-bio').value.trim();
    if (!display_name) return toast('Escribe tu nombre');
    if (!/^[a-z0-9_.]{3,20}$/.test(username)) return toast('Usuario inválido');
    try {
      const used = await dbList('profiles', [Q.equal('username', [username]), Q.limit(1)]);
      if (used.some(p => p.id !== ME.id)) return toast('Ese usuario ya está ocupado');
      await dbUpdate('profiles', ME.id, { display_name, username, bio });
    } catch (err) { return toast(isConflict(err) ? 'Ese usuario ya está ocupado' : errMsg(err)); }
    ME.display_name = display_name; ME.username = username; ME.bio = bio;
    renderProfileUI(); closeModal(); toast('Perfil guardado');
  };
};
$('#btn-avatar').onclick = () => $('#btn-edit-profile').click();
$('#btn-profile').onclick = () => $$('.nav-btn')[2].click();
