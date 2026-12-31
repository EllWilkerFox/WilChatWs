/* ============ WIL CHAT WS - nucleo: utilidades, sesion, perfil ============ */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hashColor(s) {
  let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 45% 38%)`;
}
function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
}
function avatarHTML(profile, cls = 'av') {
  if (!profile) return `<span class="${cls}"></span>`;
  const name = profile.display_name || profile.username || '?';
  const inner = profile.avatar_url
    ? `<img src="${esc(profile.avatar_url)}" alt="">`
    : `<span>${esc(initials(name))}</span>`;
  return `<span class="${cls}" style="background:${hashColor(profile.id || name)}">${inner}</span>`;
}
function setAvatar(el, profile) {
  el.innerHTML = profile && profile.avatar_url ? `<img src="${esc(profile.avatar_url)}" alt="">` : esc(initials(profile ? (profile.display_name || profile.username) : '?'));
  el.style.background = profile ? hashColor(profile.id || profile.username) : '';
}
function fmtTime(iso) {
  const d = new Date(iso); const n = new Date();
  const hm = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === n.toDateString()) return hm;
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Ayer ' + hm;
  return d.toLocaleDateString('es', { day: '2-digit', month: '2-digit' }) + ' ' + hm;
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}
let toastTimer = null;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function showScreen(id) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
}
function openModal(html) {
  $('#modal-body').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });

// Estado global
let A = null;             // { client, cfg } de Appwrite
let account = null;       // Appwrite.Account
let dbs = null;           // Appwrite.Databases
let storage = null;       // Appwrite.Storage
let fnSvc = null;         // Appwrite.Functions
let Q = null;             // Appwrite.Query
let AUTH_UID = null;      // id de la cuenta (usuario de Appwrite)
let ME = null;            // fila de profiles del usuario actual
let FRIENDS = [];         // [{profile, requestId, lastMsg}]
let REQUESTS = [];        // solicitudes pendientes recibidas
let SENT = [];            // solicitudes enviadas pendientes
let CURRENT_CHAT = null;  // perfil del contacto abierto
let realtimeChannels = [];
let favicon = null;

/* ============ CONFIG ============ */
function getConfig() {
  const c = window.WILCHAT_CONFIG || {};
  const base = {
    endpoint: 'https://cloud.appwrite.io/v1',
    databaseId: c.DATABASE_ID || 'chat',
    bucketId: c.BUCKET_ID || 'media',
    functionId: c.BOT_FUNCTION_ID || 'bots'
  };
  const build = (endpoint, projectId) => ({
    endpoint: String(endpoint || base.endpoint).trim().replace(/\/+$/, ''),
    projectId: String(projectId || '').trim(),
    databaseId: base.databaseId, bucketId: base.bucketId, functionId: base.functionId
  });
  if (c.APPWRITE_PROJECT_ID) return build(c.APPWRITE_ENDPOINT, c.APPWRITE_PROJECT_ID);
  try {
    const saved = JSON.parse(localStorage.getItem('wilchat_cfg') || 'null');
    if (saved && saved.projectId && saved.endpoint) return build(saved.endpoint, saved.projectId);
  } catch (e) {}
  return null;
}
function initClient() {
  const cfg = getConfig();
  if (!cfg || !cfg.projectId || !window.Appwrite) return false;
  const client = new window.Appwrite.Client().setEndpoint(cfg.endpoint).setProject(cfg.projectId);
  account = new Appwrite.Account(client);
  dbs = new Appwrite.Databases(client);
  storage = new Appwrite.Storage(client);
  fnSvc = new Appwrite.Functions(client);
  Q = Appwrite.Query;
  A = { client, cfg };
  return true;
}
const DB_ID = () => A.cfg.databaseId;
const BUCKET_ID = () => A.cfg.bucketId;
const BOT_FN_ID = () => A.cfg.functionId;

/* ============ AYUDA DE BASE DE DATOS ============ */
function errMsg(e) {
  if (!e) return 'Error de conexion';
  return e.message || String(e);
}
function isConflict(e) { return !!(e && (e.code === 409 || /already exists|unique/i.test(e.message || ''))); }
// Convierte una fila de Appwrite a la forma que usa la app (id, created_at, meta objeto)
function norm(row) {
  if (!row) return row;
  const o = Object.assign({}, row);
  o.id = row.$id;
  o.created_at = row.$createdAt;
  if (typeof o.meta === 'string') {
    try { o.meta = JSON.parse(o.meta || '{}'); } catch (e) { o.meta = {}; }
  }
  if (!o.meta || typeof o.meta !== 'object') o.meta = {};
  return o;
}
async function dbList(col, queries) {
  const res = await dbs.listDocuments({ databaseId: DB_ID(), collectionId: col, queries: queries || [] });
  return (res.documents || []).map(norm);
}
async function dbGet(col, id) { return norm(await dbs.getDocument({ databaseId: DB_ID(), collectionId: col, documentId: id })); }
async function dbCreate(col, data, permissions, docId) {
  const row = await dbs.createDocument({
    databaseId: DB_ID(), collectionId: col, documentId: docId || Appwrite.ID.unique(),
    data, permissions: permissions || null
  });
  return norm(row);
}
async function dbUpdate(col, id, data) {
  return norm(await dbs.updateDocument({ databaseId: DB_ID(), collectionId: col, documentId: id, data }));
}
async function dbDelete(col, id) { return dbs.deleteDocument({ databaseId: DB_ID(), collectionId: col, documentId: id }); }
async function profilesByIds(ids) {
  const uniq = Array.from(new Set((ids || []).filter(Boolean)));
  if (!uniq.length) return [];
  return dbList('profiles', [Q.equal('ref', uniq), Q.limit(100)]);
}

/* ============ PERMISOS ============ */
function perm() {
  const set = new Set();
  for (const p of arguments) { if (Array.isArray(p)) p.forEach(x => set.add(x)); else if (p) set.add(p); }
  return Array.from(set);
}
function ownerPerms(uid) {
  return perm(
    Appwrite.Permission.read(Appwrite.Role.users()),
    Appwrite.Permission.update(Appwrite.Role.user(uid)),
    Appwrite.Permission.delete(Appwrite.Role.user(uid))
  );
}
function pairPerms(uidA, uidB) {
  const list = [uidA, uidB].filter(Boolean).map(u => Appwrite.Role.user(u));
  return perm(
    list.map(r => Appwrite.Permission.read(r)),
    list.map(r => Appwrite.Permission.update(r)),
    list.map(r => Appwrite.Permission.delete(r))
  );
}
function messagePerms(peerProfile) {
  const other = peerProfile && peerProfile.user_id ? peerProfile.user_id : AUTH_UID;
  return pairPerms(AUTH_UID, other);
}

/* ============ AUTH ============ */
let authEmail = '';
let authTokenId = '';
function saveOtp(email, tokenId) {
  authEmail = email; authTokenId = tokenId;
  try { localStorage.setItem('wilchat_otp', JSON.stringify({ email, tokenId })); } catch (e) {}
}
function loadOtp() {
  try {
    const o = JSON.parse(localStorage.getItem('wilchat_otp') || 'null');
    if (o && o.tokenId) { authEmail = o.email || ''; authTokenId = o.tokenId; return true; }
  } catch (e) {}
  return false;
}
function clearOtp() {
  authTokenId = '';
  try { localStorage.removeItem('wilchat_otp'); } catch (e) {}
}
function renderAuth(step, msg = '', isErr = false) {
  const box = $('#auth-box');
  const sub = $('#auth-sub');
  const msgHTML = `<div class="auth-msg ${isErr ? 'err' : ''}" id="auth-msg">${esc(msg)}</div>`;
  if (step === 'email') {
    sub.textContent = 'Entra con tu correo. Te enviamos un código de verificación.';
    box.innerHTML = `
      <div class="field"><label>Correo electrónico</label>
        <input class="input" id="auth-email" type="email" inputmode="email" autocomplete="email" placeholder="tucorreo@ejemplo.com" value="${esc(authEmail)}"></div>
      <button class="btn block" id="auth-send">Enviar código</button>
      ${msgHTML}`;
    $('#auth-send').onclick = () => sendCode(false);
    $('#auth-email').onkeydown = e => { if (e.key === 'Enter') sendCode(false); };
  } else if (step === 'code') {
    sub.textContent = `Escribimos un código a ${authEmail}.` + ' Revisa tu correo (y la carpeta de spam).';
    box.innerHTML = `
      <div class="field"><label>Código de verificación</label>
        <input class="input code-input" id="auth-code" type="text" inputmode="numeric" maxlength="12" autocomplete="one-time-code" placeholder="••••••"></div>
      <button class="btn block" id="auth-verify">Verificar</button>
      <div class="row" style="justify-content:space-between">
        <button class="link" id="auth-back">Cambiar correo</button>
        <button class="link" id="auth-resend">Reenviar código</button>
      </div>
      ${msgHTML}`;
    $('#auth-verify').onclick = verifyCode;
    $('#auth-code').onkeydown = e => { if (e.key === 'Enter') verifyCode(); };
    $('#auth-code').focus();
    $('#auth-back').onclick = () => { clearOtp(); renderAuth('email'); };
    $('#auth-resend').onclick = () => sendCode(true);
  } else if (step === 'profile') {
    sub.textContent = 'Cuenta verificada. Elige tu usuario y nombre.';
    box.innerHTML = `
      <div class="field"><label>Usuario (único, 3-20: letras, números, . o _)</label>
        <input class="input" id="auth-username" autocapitalize="none" autocomplete="off" placeholder="wil123"></div>
      <div class="field"><label>Nombre visible</label>
        <input class="input" id="auth-name" placeholder="Wil"></div>
      <button class="btn block" id="auth-create">Crear cuenta</button>
      ${msgHTML}`;
    $('#auth-create').onclick = createProfile;
  }
}

async function sendCode(resend = false) {
  if (!A) return renderAuth('email', 'No se pudo conectar. Intenta de nuevo más tarde.', true);
  const inp = $('#auth-email');
  const email = ((inp ? inp.value : authEmail) || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return renderAuth(resend ? 'code' : 'email', 'Escribe un correo válido.', true);
  authEmail = email;
  const btn = resend ? $('#auth-resend') : $('#auth-send');
  if (btn) btn.disabled = true;
  try {
    const token = await account.createEmailToken({ userId: Appwrite.ID.unique(), email });
    saveOtp(email, token.$id || token.userId);
    renderAuth('code', resend ? 'Código reenviado.' : 'Código enviado. Revisa tu correo (y la carpeta de spam).');
  } catch (e) {
    renderAuth(resend ? 'code' : 'email', 'No se pudo enviar: ' + errMsg(e), true);
  }
}

async function verifyCode() {
  if (!authTokenId) return renderAuth('email', 'Pide un código nuevo.', true);
  const code = ($('#auth-code').value || '').replace(/\s+/g, '');
  if (code.length < 4) return renderAuth('code', 'Escribe el código que llegó a tu correo.', true);
  const btn = $('#auth-verify'); btn.disabled = true; btn.textContent = 'Verificando...';
  try {
    await account.createSession({ tokenId: authTokenId, secret: code });
    clearOtp();
    await loadProfileOrCreate();
  } catch (e) {
    renderAuth('code', 'Código incorrecto o vencido. ' + errMsg(e), true);
  }
}

async function createProfile() {
  const username = ($('#auth-username').value || '').trim().toLowerCase();
  const display_name = ($('#auth-name').value || '').trim() || username;
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) return renderAuth('profile', 'Usuario inválido: 3 a 20 letras minúsculas, números, punto o guion bajo.', true);
  const btn = $('#auth-create'); btn.disabled = true;
  try {
    const used = await dbList('profiles', [Q.equal('username', [username]), Q.limit(1)]);
    if (used.length) { btn.disabled = false; return renderAuth('profile', 'Ese usuario ya está ocupado. Prueba otro.', true); }
    const pid = Appwrite.ID.unique();
    const doc = await dbCreate('profiles', {
      ref: pid, user_id: AUTH_UID, username, display_name, bio: '', is_bot: false
    }, ownerPerms(AUTH_UID), pid);
    ME = doc;
    await enterApp();
  } catch (e) {
    btn.disabled = false;
    return renderAuth('profile', isConflict(e) ? 'Ese usuario ya está ocupado. Prueba otro.' : 'Error: ' + errMsg(e), true);
  }
}

async function loadProfileOrCreate() {
  let user = null;
  try { user = await account.get(); } catch (e) { user = null; }
  if (!user) { showScreen('scr-auth'); renderAuth('email'); return; }
  AUTH_UID = user.$id;
  authEmail = user.email || authEmail;
  try {
    const rows = await dbList('profiles', [Q.equal('user_id', [AUTH_UID]), Q.equal('is_bot', [false]), Q.limit(1)]);
    if (rows.length) { ME = rows[0]; await enterApp(); return; }
  } catch (e) { toast('Error: ' + errMsg(e)); }
  ME = { id: '', user_id: AUTH_UID, email: user.email };
  showScreen('scr-auth'); renderAuth('profile');
}

/* ============ ENTRAR A LA APP ============ */
async function enterApp() {
  showScreen('scr-main');
  renderProfileUI();
  await Promise.all([loadFriends(), loadRequests()]);
  renderFriends(); renderRequests();
  listenRealtime();
  loadStatuses();
  loadBots();
  applyWallpaper();
}

function renderProfileUI() {
  setAvatar($('#btn-profile'), ME);
  setAvatar($('#btn-avatar'), ME);
  $('#pf-name').textContent = ME.display_name || ME.username;
  $('#pf-user').textContent = '@' + ME.username;
  $('#acct-email').textContent = 'Correo: ' + (authEmail || ME.email || '—');
}

/* Navegacion principal */
$$('.nav-btn').forEach(b => b.onclick = () => {
  $$('.nav-btn').forEach(x => x.classList.toggle('active', x === b));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
});

/* Cerrar sesion */
$('#btn-logout').onclick = async () => {
  try { await account.deleteSession({ sessionId: 'current' }); } catch (e) {}
  clearOtp();
  cleanupRealtime();
  AUTH_UID = null; ME = null; FRIENDS = []; REQUESTS = []; SENT = []; CURRENT_CHAT = null;
  showScreen('scr-auth'); renderAuth('email');
};

/* Back del telefono */
window.wilBack = function () {
  if (!$('#editor').classList.contains('hidden')) { closeEditor(); return true; }
  if (!$('#recorder').classList.contains('hidden')) { closeRecorder(); return true; }
  if (!$('#status-viewer').classList.contains('hidden')) { closeStatusViewer(); return true; }
  if (!$('#viewer').classList.contains('hidden')) { $('#viewer').classList.add('hidden'); stopViewerMedia(); return true; }
  if (!$('#modal').classList.contains('hidden')) { closeModal(); return true; }
  if ($('#scr-chat').classList.contains('active')) { closeChat(); return true; }
  if ($('#scr-main').classList.contains('active') && !$('#view-chats').classList.contains('active')) {
    $$('.nav-btn')[0].click(); return true;
  }
  return false;
};

/* ============ ARRANQUE ============ */
function startAuth() {
  account.get()
    .then(user => { AUTH_UID = user.$id; authEmail = user.email || authEmail; return loadProfileOrCreate(); })
    .catch(() => {
      const hasOtp = loadOtp();
      showScreen('scr-auth');
      renderAuth(hasOtp ? 'code' : 'email');
    });
}
(function boot() {
  initClient();
  if (!A) { showScreen('scr-auth'); renderAuth('email'); return; }
  startAuth();
})();
