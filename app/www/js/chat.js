/* ============ WIL CHAT WS - chat uno a uno ============ */
'use strict';

const seenMsgIds = new Set();
let chatMessages = [];

function openChat(profile) {
  CURRENT_CHAT = profile;
  $('#chat-name').textContent = profile.display_name || profile.username;
  $('#chat-user').textContent = '@' + profile.username + (profile.is_bot ? ' · bot' : '');
  setAvatar($('#chat-avatar'), profile);
  $('#msg-input').value = '';
  $('#attach-menu').classList.add('hidden');
  chatMessages = [];
  $('#messages').innerHTML = '';
  showScreen('scr-chat');
  const fab = document.getElementById('fab-new-status'); if (fab) fab.classList.add('hidden');
  loadMessages();
  $('#msg-input').focus();
}
function closeChat() {
  $('#attach-menu').classList.add('hidden');
  stopViewerMedia();
  $('#viewer').classList.add('hidden');
  CURRENT_CHAT = null;
  showScreen('scr-main');
  if (typeof updateStatusFab === 'function') updateStatusFab();
}
$('#btn-chat-back').onclick = closeChat;

async function loadMessages() {
  if (!CURRENT_CHAT) return;
  const other = CURRENT_CHAT.id;
  let rows;
  try {
    rows = await dbList('messages', [
      Q.or([Q.equal('sender_id', [ME.id]), Q.equal('receiver_id', [ME.id])]),
      Q.or([Q.equal('sender_id', [other]), Q.equal('receiver_id', [other])]),
      Q.orderDesc('$createdAt'),
      Q.limit(100)
    ]);
  } catch (e) { toast('Error al cargar mensajes: ' + errMsg(e)); return; }
  if (!CURRENT_CHAT || CURRENT_CHAT.id !== other) return;
  chatMessages = rows.reverse();
  seenMsgIds.clear();
  $('#messages').innerHTML = '';
  let lastDay = '';
  for (const m of chatMessages) {
    seenMsgIds.add(m.id);
    const day = new Date(m.created_at).toDateString();
    if (day !== lastDay) {
      lastDay = day;
      const sep = document.createElement('div'); sep.className = 'date-sep';
      const d = new Date(m.created_at); const now = new Date();
      sep.textContent = d.toDateString() === now.toDateString() ? 'Hoy' : d.toLocaleDateString('es', { day: 'numeric', month: 'long' });
      $('#messages').appendChild(sep);
    }
    $('#messages').appendChild(messageNode(m));
  }
  scrollBottom(true);
  markRead();
}

function scrollBottom(force = false) {
  const box = $('#messages');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  if (force || near) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

function messageNode(m) {
  const mine = m.sender_id === ME.id;
  const meta = m.meta || {};
  const div = document.createElement('div');
  div.className = 'msg ' + (mine ? 'me' : 'them') + (m.kind === 'sticker' ? ' sticker-msg' : '');
  div.dataset.id = m.id;
  let inner = '';
  const filt = filterCss(meta.filter || 'none');
  if (m.kind === 'text') {
    inner = `<div class="txt">${esc(m.body || '')}</div>`;
  } else if (m.kind === 'image') {
    inner = `<div class="media" data-open="image"><img src="${esc(m.media_url)}" alt="" style="filter:${filt}" loading="lazy"></div>`
      + (m.body ? `<div class="txt">${esc(m.body)}</div>` : '');
  } else if (m.kind === 'video') {
    if (meta.live || meta.loop) {
      inner = `<div class="media" data-open="video"><video src="${esc(m.media_url)}" autoplay loop muted playsinline style="filter:${filt}"></video><span class="dur">Live</span></div>`;
    } else {
      inner = `<div class="media" data-open="video"><video src="${esc(m.media_url)}" controls playsinline preload="metadata" style="filter:${filt};width:100%"></video>${meta.duration ? `<span class="dur">${fmtDur(meta.duration)}</span>` : ''}</div>`
        + (m.body ? `<div class="txt">${esc(m.body)}</div>` : '');
    }
  } else if (m.kind === 'audio') {
    inner = `<div class="audio-msg"><audio controls preload="metadata" src="${esc(m.media_url)}"></audio></div>`;
  } else if (m.kind === 'sticker') {
    const stk = meta.kind === 'image'
      ? `<img class="stk" src="${esc(m.media_url)}" alt="">`
      : `<video class="stk" src="${esc(m.media_url)}" autoplay loop playsinline ${meta.has_audio ? '' : 'muted'}></video>`;
    inner = stk + `<div class="time">${esc(fmtTime(m.created_at))}</div>`;
    div.innerHTML = inner;
    if (m.kind === 'sticker' && meta.kind !== 'image') {
      const v = div.querySelector('video');
      if (v) { v.muted = !meta.has_audio; v.onclick = () => { v.muted = !v.muted; v.play().catch(() => {}); }; }
      v && v.play && v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
    }
    return div;
  } else {
    inner = `<div class="txt">📎 ${esc(m.media_url || m.body || 'Archivo')}</div>`;
  }
  const check = mine ? `<span class="chk">${m.read_at ? '✓✓' : '✓'}</span>` : '';
  div.innerHTML = inner + `<div class="time">${esc(fmtTime(m.created_at))} ${check}</div>`;
  const media = div.querySelector('[data-open]');
  if (media) media.onclick = () => {
    if (m.kind === 'image') openViewer(`<img src="${esc(m.media_url)}" style="filter:${filt}" alt="">`);
    else openViewer(`<video src="${esc(m.media_url)}" controls autoplay playsinline style="filter:${filt}"></video>`);
  };
  return div;
}

async function markRead() {
  if (!CURRENT_CHAT) return;
  const other = CURRENT_CHAT.id;
  const unread = chatMessages.filter(m => m.receiver_id === ME.id && m.sender_id === other && !m.read_at);
  for (const m of unread) {
    try {
      const now = new Date().toISOString();
      await dbUpdate('messages', m.id, { read_at: now });
      m.read_at = now;
    } catch (e) { /* sin permiso o sin red */ }
  }
}

/* ============ RECIBIR EN TIEMPO REAL ============ */
function handleIncomingMessage(m) {
  if (seenMsgIds.has(m.id)) return;
  const relevant = m.sender_id === ME.id || m.receiver_id === ME.id;
  if (!relevant) return;
  seenMsgIds.add(m.id);
  if (CURRENT_CHAT) {
    const other = CURRENT_CHAT.id;
    if ((m.sender_id === other && m.receiver_id === ME.id) || (m.sender_id === ME.id && m.receiver_id === other)) {
      const box = $('#messages');
      if (!box.querySelector(`[data-id="${m.id}"]`)) {
        box.appendChild(messageNode(m));
        scrollBottom();
      }
      if (m.sender_id === other) markRead();
      chatMessages.push(m);
    }
  }
  // actualizar vista previa del chat en la lista de amigos
  const peerId = m.sender_id === ME.id ? m.receiver_id : m.sender_id;
  const f = FRIENDS.find(x => x.profile.id === peerId);
  if (f) { f.lastMsg = m; if (!CURRENT_CHAT || CURRENT_CHAT.id !== peerId) renderFriends(); }
}

function handleReadReceipt(updated) {
  const node = document.querySelector(`.msg[data-id="${updated.id}"] .chk`);
  if (node && updated.read_at) node.textContent = '✓✓';
  const m = chatMessages.find(x => x.id === updated.id); if (m) m.read_at = updated.read_at;
}

/* ============ ENVIAR ============ */
async function createMessage(peer, payload) {
  const data = Object.assign({ sender_id: ME.id, receiver_id: peer.id }, payload);
  data.meta = JSON.stringify(payload.meta || {});
  if (data.body == null) data.body = '';
  if (data.media_url == null) data.media_url = '';
  try {
    return await dbCreate('messages', data, messagePerms(peer));
  } catch (e) { throw new Error(errMsg(e)); }
}

async function insertMessage(payload) {
  const data = await createMessage(CURRENT_CHAT, payload);
  if (!seenMsgIds.has(data.id)) {
    seenMsgIds.add(data.id);
    chatMessages.push(data);
    $('#messages').appendChild(messageNode(data));
    scrollBottom(true);
  }
  const f = FRIENDS.find(x => x.profile.id === CURRENT_CHAT.id);
  if (f) { f.lastMsg = data; }
  return data;
}

async function sendText() {
  const input = $('#msg-input');
  const text = input.value.trim();
  if (!text || !CURRENT_CHAT) return;
  input.value = ''; input.style.height = 'auto';
  try { await insertMessage({ kind: 'text', body: text }); }
  catch (e) { toast(e.message); input.value = text; }
}
$('#btn-send').onclick = sendText;
$('#msg-input').addEventListener('input', e => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(100, e.target.scrollHeight) + 'px';
});
$('#msg-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); sendText(); }
});

/* Adjuntos */
$('#btn-attach').onclick = () => $('#attach-menu').classList.toggle('hidden');
document.addEventListener('click', e => {
  const menu = $('#attach-menu');
  if (menu.classList.contains('hidden')) return;
  if (!e.target.closest('#attach-menu') && !e.target.closest('#btn-attach')) menu.classList.add('hidden');
});
$$('#attach-menu button').forEach(b => b.onclick = () => {
  $('#attach-menu').classList.add('hidden');
  const att = b.dataset.att;
  if (att === 'photo') $('#file-photo').click();
  else if (att === 'video') $('#file-video').click();
  else if (att === 'live') $('#file-live').click();
  else if (att === 'sticker') sendSticker();
  else if (att === 'camera') startCameraRecording();
});

async function startCameraRecording() {
  try {
    const res = await openRecorder();
    if (!res) return;
    await sendEditedVideo(res.blob, res.duration, 'video');
  } catch (e) {
    toast('Cámara no disponible. Elige un video de la galería.');
    $('#file-video').click();
  }
}

$('#file-photo').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !CURRENT_CHAT) return;
  try {
    const blob = await openEditor(f, 1600);
    if (!blob) return;
    toast('Enviando foto...');
    const url = await uploadMedia(blob, 'jpg', 'image/jpeg');
    await insertMessage({ kind: 'image', media_url: url, meta: {} });
  } catch (err) { toast(err.message || 'No se pudo enviar la foto'); }
};

$('#file-video').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !CURRENT_CHAT) return;
  await handleVideoFile(f, false);
};
$('#file-live').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !CURRENT_CHAT) return;
  await handleVideoFile(f, true);
};

async function handleVideoFile(f, live) {
  try {
    const dur = await videoDuration(f);
    if (isFinite(dur) && dur > MAX_VIDEO_SEC + 0.5) {
      toast('El video dura ' + fmtDur(dur) + '. El máximo es 30 segundos.');
      return;
    }
    await sendEditedVideo(f, isFinite(dur) ? dur : 0, live ? 'live' : 'video');
  } catch (err) { toast(err.message || 'No se pudo enviar el video'); }
}

/* Elige filtro para el video y lo sube */
function pickFilter(title) {
  return new Promise(resolve => {
    openModal(`
      <h3>${esc(title || 'Filtro del video')}</h3>
      <div class="ed-filters" id="vf-list" style="background:none;padding:0"></div>
      <div class="row"><button class="btn ghost small" id="vf-cancel" style="flex:1">Cancelar</button></div>
    `);
    const box = $('#vf-list');
    box.innerHTML = FILTERS.map(f => `<button data-f="${f.id}" class="${f.id === 'none' ? 'on' : ''}">${esc(f.label)}</button>`).join('');
    let chosen = 'none';
    $$('button', box).forEach(b => b.onclick = () => {
      chosen = b.dataset.f;
      $$('button', box).forEach(x => x.classList.toggle('on', x === b));
    });
    const done = v => { closeModal(); resolve(v); };
    $('#vf-cancel').onclick = () => done(null);
    const apply = document.createElement('button');
    apply.className = 'btn small'; apply.id = 'vf-apply'; apply.textContent = 'Aplicar filtro y enviar'; apply.style.flex = '1';
    apply.onclick = () => done(chosen);
    $('#modal-body .row').insertBefore(apply, $('#vf-cancel'));
  });
}

async function sendEditedVideo(blob, duration, mode) {
  const filter = await pickFilter(mode === 'live' ? 'Foto animada (Live) · elige filtro' : 'Video · elige filtro');
  if (filter === null) return;
  toast('Subiendo video...');
  let ext = 'webm';
  const mime = blob.type || 'video/webm';
  if (mime.includes('mp4')) ext = 'mp4'; else if (mime.includes('quicktime')) ext = 'mov';
  const url = await uploadMedia(blob, ext, mime);
  await insertMessage({
    kind: 'video', media_url: url,
    meta: { filter, duration: Math.round(duration || 0), live: mode === 'live', loop: mode === 'live' }
  });
}

async function sendSticker() {
  openStickers();
  stickerResolve = async (sel) => {
    if (!sel || !CURRENT_CHAT) return;
    try {
      await insertMessage({ kind: 'sticker', media_url: sel.url, meta: { kind: sel.kind, has_audio: !!sel.has_audio } });
    } catch (e) { toast(e.message); }
  };
}

/* Audio: nota de voz */
$('#btn-mic').onclick = () => { if (!AREC) startAudioRec(); };
async function onAudioReady(res) {
  if (!CURRENT_CHAT) return;
  try {
    toast('Enviando audio...');
    const url = await uploadMedia(res.blob, extFor(res.mime, 'webm'), res.mime);
    await insertMessage({ kind: 'audio', media_url: url, meta: { duration: Math.round(res.duration) } });
  } catch (e) { toast(e.message || 'No se pudo enviar el audio'); }
}

/* Menu del chat */
$('#btn-chat-menu').onclick = () => {
  if (!CURRENT_CHAT) return;
  const p = CURRENT_CHAT;
  openModal(`
    <h3>@${esc(p.username)}</h3>
    <div class="dim small">${esc(p.bio || (p.is_bot ? 'Bot' : 'Sin descripción'))}</div>
    ${p.avatar_url ? `<img src="${esc(p.avatar_url)}" style="width:100%;border-radius:12px" alt="">` : ''}
    <button class="btn ghost small" id="cm-close">Cerrar</button>
  `);
  $('#cm-close').onclick = closeModal;
};
