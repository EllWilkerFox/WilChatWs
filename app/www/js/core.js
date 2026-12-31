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
  if (!dbs) return [];
  const res = await dbs.listDocuments({ databaseId: DB_ID(), collectionId: col, queries: queries || [] });
  return (res.documents || []).map(norm);
}
async function dbGet(col, id) { if (!dbs) return null; return norm(await dbs.getDocument({ databaseId: DB_ID(), collectionId: col, documentId: id })); }
async function dbCreate(col, data, permissions, docId) {
  if (!dbs) {
    const row = Object.assign({}, data || {}); row.id = docId || ('local_' + Math.random().toString(36).slice(2)); row.$id = row.id; row.$createdAt = new Date().toISOString(); return norm(row);
  }
  const row = await dbs.createDocument({
    databaseId: DB_ID(), collectionId: col, documentId: docId || Appwrite.ID.unique(),
    data, permissions: permissions || null
  });
  return norm(row);
}
async function dbUpdate(col, id, data) {
  if (!dbs) { const row = Object.assign({}, data || {}); row.id = id; row.$id = id; return norm(row); }
  return norm(await dbs.updateDocument({ databaseId: DB_ID(), collectionId: col, documentId: id, data }));
}
async function dbDelete(col, id) { if (!dbs) return null; return dbs.deleteDocument({ databaseId: DB_ID(), collectionId: col, documentId: id }); }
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

/* ============ AUTH (local: correo + contraseña) ============ */
let authEmail = '';
const USERS_KEY = 'wilchat_users';
const SESSION_KEY = 'wilchat_session';
function getUsers() { try { return JSON.parse(localStorage.getItem(USERS_KEY) || '[]'); } catch (e) { return []; } }
function saveUsers(list) { try { localStorage.setItem(USERS_KEY, JSON.stringify(list || [])); } catch (e) {} }
function findUser(email) { return (getUsers() || []).find(u => u.email === String(email || '').toLowerCase()) || null; }
function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { return null; } }
function setSession(email) { try { localStorage.setItem(SESSION_KEY, JSON.stringify({ email: String(email || '').toLowerCase() })); } catch (e) {} }
function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }

function renderAuth(step, msg = '', isErr = false) {
  const box = $('#auth-box');
  const sub = $('#auth-sub');
  const msgHTML = `<div class="auth-msg ${isErr ? 'err' : ''}" id="auth-msg">${esc(msg)}</div>`;
  if (step === 'login') {
    sub.textContent = 'Entra con tu correo y contraseña.';
    box.innerHTML = `
      <div class="field"><label>Correo electrónico</label>
        <input class="input" id="auth-email" type="email" inputmode="email" autocomplete="email" placeholder="tucorreo@ejemplo.com" value="${esc(authEmail)}"></div>
      <div class="field"><label>Contraseña</label>
        <input class="input" id="auth-pass" type="password" autocomplete="current-password" placeholder="••••••"></div>
      <button class="btn block" id="auth-login">Iniciar sesión</button>
      <button class="btn block ghost" id="auth-register">Crear cuenta</button>
      ${msgHTML}`;
    $('#auth-login').onclick = () => doAuth('login');
    $('#auth-register').onclick = () => doAuth('register');
    const em = $('#auth-email'); if (em) em.onkeydown = e => { if (e.key === 'Enter') $('#auth-pass').focus(); };
    const ps = $('#auth-pass'); if (ps) ps.onkeydown = e => { if (e.key === 'Enter') doAuth('login'); };
  } else if (step === 'profile') {
    sub.textContent = 'Cuenta creada. Elige tu usuario y nombre.';
    box.innerHTML = `
      <div class="field"><label>Usuario (único, 3-20: letras, números, . o _)</label>
        <input class="input" id="auth-username" autocapitalize="none" autocomplete="off" placeholder="wil123"></div>
      <div class="field"><label>Nombre visible</label>
        <input class="input" id="auth-name" placeholder="Wil"></div>
      <button class="btn block" id="auth-create">Continuar</button>
      ${msgHTML}`;
    $('#auth-create').onclick = createProfile;
  }
}

async function doAuth(mode) {
  const email = (($('#auth-email').value || authEmail) || '').trim().toLowerCase();
  const pass = ($('#auth-pass').value || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return renderAuth('login', 'Escribe un correo válido.', true);
  if (pass.length < 4) return renderAuth('login', 'La contraseña debe tener al menos 4 caracteres.', true);
  authEmail = email;
  const btn = mode === 'register' ? $('#auth-register') : $('#auth-login');
  if (btn) btn.disabled = true;
  try {
    if (mode === 'register') {
      if (findUser(email)) { if (btn) btn.disabled = false; return renderAuth('login', 'Ya existe una cuenta con ese correo.', true); }
      const id = 'u_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      const u = { id, email, password: pass, username: '', display_name: '', bio: '', avatar_url: '', created_at: new Date().toISOString(), is_bot: false };
      const list = getUsers(); list.push(u); saveUsers(list);
      setSession(email);
      AUTH_UID = id; ME = u;
      showScreen('scr-auth'); renderAuth('profile');
    } else {
      const u = findUser(email);
      if (!u || u.password !== pass) { if (btn) btn.disabled = false; return renderAuth('login', 'Correo o contraseña incorrectos.', true); }
      setSession(email);
      AUTH_UID = u.id; ME = u;
      if (u.username) { await enterApp(); }
      else { showScreen('scr-auth'); renderAuth('profile'); }
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function createProfile() {
  const username = ($('#auth-username').value || '').trim().toLowerCase();
  const display_name = ($('#auth-name').value || '').trim() || username;
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) return renderAuth('profile', 'Usuario inválido: 3 a 20 letras minúsculas, números, punto o guion bajo.', true);
  const btn = $('#auth-create'); btn.disabled = true;
  try {
    const users = getUsers();
    if (users.some(u => u.username === username && u.id !== (ME ? ME.id : ''))) { btn.disabled = false; return renderAuth('profile', 'Ese usuario ya está ocupado. Prueba otro.', true); }
    const idx = users.findIndex(u => u.id === ME.id);
    if (idx >= 0) { users[idx].username = username; users[idx].display_name = display_name; users[idx].bio = users[idx].bio || ''; saveUsers(users); ME = users[idx]; }
    else { ME.username = username; ME.display_name = display_name; }
    await enterApp();
  } catch (e) {
    btn.disabled = false;
    return renderAuth('profile', 'Error: ' + errMsg(e), true);
  }
}

async function loadProfileOrCreate() {
  const sess = loadSession();
  if (sess && sess.email) {
    const u = findUser(sess.email);
    if (u) {
      AUTH_UID = u.id; authEmail = u.email; ME = u;
      if (u.username) { await enterApp(); return; }
      showScreen('scr-auth'); renderAuth('profile'); return;
    }
  }
  showScreen('scr-auth'); renderAuth('login');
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
  clearSession();
  clearOtp();
  cleanupRealtime();
  AUTH_UID = null; ME = null; FRIENDS = []; REQUESTS = []; SENT = []; CURRENT_CHAT = null;
  showScreen('scr-auth'); renderAuth('login');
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
  initClient();
  loadProfileOrCreate();
}
(function boot() { startAuth(); })();
