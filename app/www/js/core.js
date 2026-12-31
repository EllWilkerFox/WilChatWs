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
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; if (typeof window.onModalClosed === 'function') { try { window.onModalClosed(); } catch (e) {} } }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });

// Estado global
let A = null;             // { client, cfg } de Appwrite
let account = null;       // Appwrite.Account
let dbs = null;           // Appwrite.Databases
let storage = null;       // Appwrite.Storage
let fnSvc = null;         // Appwrite.Functions
// Q definido abajo (base local)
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
function initClient() { return false; }

// Base de datos local (sin Appwrite): colecciones en localStorage, compartidas en este navegador.
const COL_PREFIX = 'wilchat_col_';
function readCol(col) { try { return JSON.parse(localStorage.getItem(COL_PREFIX + col) || '[]'); } catch (e) { return []; } }
function writeCol(col, rows) { try { localStorage.setItem(COL_PREFIX + col, JSON.stringify(rows || [])); } catch (e) {} }
function genId(prefix) { return (prefix || 'id') + '_' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
function sortVal(row, field) {
  if (field === '$createdAt' || field === 'created_at' || field === 'expires_at') {
    const t = Date.parse(row.created_at || row[field]); return isNaN(t) ? 0 : t;
  }
  const v = row[field === '$id' ? 'id' : field];
  const t = Date.parse(v); if (!isNaN(t) && typeof v === 'string' && /T/.test(v)) return t;
  return (typeof v === 'number') ? v : String(v == null ? '' : v);
}
function matchFilter(row, f) {
  if (!f) return true;
  if (f.type === 'eq') {
    const key = f.field === '$id' ? 'id' : (f.field === '$createdAt' ? 'created_at' : f.field);
    const v = row[key];
    return (f.values || []).some(x => String(x) === String(v));
  }
  if (f.type === 'or') return (f.filters || []).some(sf => matchFilter(row, sf));
  if (f.type === 'gt') {
    const key = f.field === '$createdAt' ? 'created_at' : f.field;
    return new Date(row[key]) > new Date(f.value);
  }
  if (f.type === 'lt') {
    const key = f.field === '$createdAt' ? 'created_at' : f.field;
    return new Date(row[key]) < new Date(f.value);
  }
  return true;
}
const Q = {
  equal: (field, values) => ({ type: 'eq', field, values: Array.isArray(values) ? values : [values] }),
  or: (filters) => ({ type: 'or', filters }),
  greaterThan: (field, value) => ({ type: 'gt', field, value }),
  lessThan: (field, value) => ({ type: 'lt', field, value }),
  orderDesc: (field) => ({ type: 'orderDesc', field }),
  orderAsc: (field) => ({ type: 'orderAsc', field }),
  limit: (n) => ({ type: 'limit', n }),
};
window.Q = Q;
const DB_ID = () => (A && A.cfg) ? A.cfg.databaseId : 'chat';
const BUCKET_ID = () => (A && A.cfg) ? A.cfg.bucketId : 'media';
const BOT_FN_ID = () => (A && A.cfg) ? A.cfg.functionId : 'bots';

/* ============ AYUDA DE BASE DE DATOS ============ */
// Version de la app instalada; se compara con /version.json del servidor.
const APP_VERSION = '1.0.4';

// Base de la API compartida. En la web es relativo; en el APK (file://) apunta al sitio publicado.
const API_BASE = (function () {
  try {
    if (location.protocol === 'file:') return 'https://wil-chat-ws-l38trv-preview.freebuff.site';
    const c = (window.WILCHAT_CONFIG || {});
    if (c.API_BASE) return String(c.API_BASE).replace(/\/+$/, '');
  } catch (e) {}
  return '';
})();

function errMsg(e) {
  if (!e) return 'Error de conexion';
  return e.message || String(e);
}
function isConflict(e) { return !!(e && (e.code === 409 || /already exists|unique/i.test(e.message || ''))); }
// Convierte una fila de Appwrite a la forma que usa la app (id, created_at, meta objeto)
function norm(row) {
  if (!row) return row;
  const o = Object.assign({}, row);
  if (!o.id && o.$id) o.id = o.$id;
  if (!o.id) o.id = genId('r');
  if (!o.$id) o.$id = o.id;
  if (!o.created_at && o.$createdAt) o.created_at = o.$createdAt;
  if (!o.created_at) o.created_at = new Date().toISOString();
  if (!o.$createdAt) o.$createdAt = o.created_at;
  if (typeof o.meta === 'string') {
    try { o.meta = JSON.parse(o.meta || '{}'); } catch (e) { o.meta = {}; }
  }
  if (!o.meta || typeof o.meta !== 'object') o.meta = {};
  return o;
}
async function remoteFetch(path, opts) {
  try {
    const r = await fetch(API_BASE + path, opts);
    if (!r.ok && r.status !== 404) throw new Error('http ' + r.status);
    const txt = await r.text();
    const data = txt ? JSON.parse(txt) : null;
    return { ok: r.ok, status: r.status, data };
  } catch (e) {
    return null; // sin red / sin backend -> fallback local
  }
}
function applyQueries(rows, queries) {
  const qs = queries || [];
  const filters = [], sorts = []; let limit = null;
  for (const q of qs) {
    if (!q) continue;
    if (q.type === 'limit') { limit = q.n; continue; }
    if (q.type === 'orderAsc' || q.type === 'orderDesc') { sorts.push(q); continue; }
    filters.push(q);
  }
  let out = rows.filter(r => filters.every(f => matchFilter(r, f)));
  for (const s of sorts) {
    out.sort((a, b) => {
      const va = sortVal(a, s.field), vb = sortVal(b, s.field);
      let cmp = 0;
      if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
      else cmp = String(va).localeCompare(String(vb));
      return s.type === 'orderDesc' ? -cmp : cmp;
    });
  }
  if (limit != null) out = out.slice(0, limit);
  return out;
}
async function dbList(col, queries) {
  const rf = await remoteFetch('/api/' + encodeURIComponent(col));
  let rows;
  if (rf && rf.ok && Array.isArray(rf.data)) rows = rf.data;
  else if (rf === null) rows = readCol(col);
  else rows = [];
  rows = (rows || []).map(norm);
  return applyQueries(rows, queries).map(norm);
}
async function dbGet(col, id) {
  const rf = await remoteFetch('/api/' + encodeURIComponent(col) + '/' + encodeURIComponent(id));
  if (rf) {
    if (rf.status === 404) return null;
    if (rf.ok) return norm(rf.data);
  }
  const rows = readCol(col).map(norm);
  return rows.find(r => String(r.id) === String(id)) || null;
}
async function dbCreate(col, data, permissions, docId) {
  const body = Object.assign({}, data || {});
  if (docId) body.id = docId;
  if (!body.created_at) body.created_at = new Date().toISOString();
  const rf = await remoteFetch('/api/' + encodeURIComponent(col), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (rf && rf.ok && rf.data) return norm(rf.data);
  // fallback local
  const rows = readCol(col);
  const row = Object.assign({}, data || {});
  row.id = docId || genId(col.slice(0, 2));
  row.$id = row.id;
  row.created_at = row.created_at || new Date().toISOString();
  row.$createdAt = row.created_at;
  rows.push(row);
  writeCol(col, rows);
  return norm(row);
}
async function dbUpdate(col, id, data) {
  const body = Object.assign({}, data || {});
  if (!body.created_at) body.created_at = body.created_at || undefined;
  const rf = await remoteFetch('/api/' + encodeURIComponent(col) + '/' + encodeURIComponent(id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (rf && rf.ok && rf.data) return norm(rf.data);
  // fallback local
  const rows = readCol(col);
  const idx = rows.findIndex(r => String(r.id) === String(id) || String(r.$id) === String(id));
  const merged = Object.assign({}, idx >= 0 ? rows[idx] : {}, data || {});
  merged.id = id; merged.$id = id;
  if (idx >= 0) rows[idx] = merged; else rows.push(merged);
  writeCol(col, rows);
  return norm(merged);
}
async function dbDelete(col, id) {
  const rf = await remoteFetch('/api/' + encodeURIComponent(col) + '/' + encodeURIComponent(id), { method: 'DELETE' });
  if (rf && rf.ok) return null;
  if (rf === null) {
    const rows = readCol(col).filter(r => String(r.id) !== String(id) && String(r.$id) !== String(id));
    writeCol(col, rows);
  }
  return null;
}
async function profilesByIds(ids) {
  const uniq = Array.from(new Set((ids || []).filter(Boolean)));
  if (!uniq.length) return [];
  const all = await dbList('profiles');
  return all.filter(p => uniq.map(String).includes(String(p.id)) || uniq.map(String).includes(String(p.ref)));
}

/* ============ PERMISOS (sin Appwrite) ============ */
function perm() { return []; }
function ownerPerms(uid) { return []; }
function pairPerms(uidA, uidB) { return []; }
function messagePerms(peerProfile) { return []; }

/* ============ AUTH (local: correo + contraseña) ============ */
let authEmail = '';
const USERS_KEY = 'wilchat_users';
const SESSION_KEY = 'wilchat_session';
function getUsers() { try { return JSON.parse(localStorage.getItem(USERS_KEY) || '[]'); } catch (e) { return []; } }
function saveUsers(list) { try { localStorage.setItem(USERS_KEY, JSON.stringify(list || [])); } catch (e) {} }
function findUser(email) { return (getUsers() || []).find(u => u.email === String(email || '').toLowerCase()) || null; }
function upsertLocalUser(u) {
  const list = getUsers(); const email = String(u.email || '').toLowerCase();
  const i = list.findIndex(x => String(x.email || '').toLowerCase() === email);
  if (i >= 0) list[i] = Object.assign({}, list[i], u, { email }); else list.push(Object.assign({}, u, { email }));
  saveUsers(list);
}
async function authFetch(action, body) {
  try {
    const r = await fetch(API_BASE + '/api/auth/' + action, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = null; try { data = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, data };
  } catch (e) { return null; }
}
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
      if (findUser(email)) { if (btn) btn.disabled = false; return renderAuth('login', 'Ya existe una cuenta con ese correo. Inicia sesión.', true); }
      const id = 'u_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      const u = { id, email, password: pass, username: '', display_name: '', bio: '', avatar_url: '', created_at: new Date().toISOString(), is_bot: false };
      const remote = await authFetch('register', { id, email, password: pass, username: '', display_name: '' });
      if (remote && remote.status === 409) { if (btn) btn.disabled = false; return renderAuth('login', 'Ya existe una cuenta con ese correo. Inicia sesión.', true); }
      if (remote && remote.data && remote.ok && remote.data.id) { u.id = remote.data.id; u.created_at = remote.data.created_at || u.created_at; }
      upsertLocalUser(u);
      setSession(email);
      AUTH_UID = u.id; ME = u;
      try { await dbCreate('profiles', { ref: u.id, user_id: u.id, username: '', display_name: '', bio: '', avatar_url: '', is_bot: false }, [], u.id); } catch (e) {}
      showScreen('scr-auth'); renderAuth('profile');
    } else {
      const local = findUser(email);
      let u = null;
      const remote = await authFetch('login', { email, password: pass });
      if (remote && remote.ok && remote.data && remote.data.id) {
        u = Object.assign({}, remote.data, { password: pass, is_bot: false });
      } else if (remote && remote.status === 401) {
        // Cuenta antigua creada solo en este dispositivo: migrarla al servidor.
        if (local && local.password === pass) {
          const reg = await authFetch('register', { id: local.id, email, password: pass, username: local.username || '', display_name: local.display_name || '' });
          if (!reg || reg.ok) u = local;
        }
      } else if (remote === null) {
        if (local && local.password === pass) u = local;
      } else {
        if (local && local.password === pass) u = local;
      }
      if (!u) { if (btn) btn.disabled = false; return renderAuth('login', 'Correo o contraseña incorrectos.', true); }
      upsertLocalUser(u);
      setSession(email);
      AUTH_UID = u.id; ME = u;
      try {
        const prof = await dbGet('profiles', u.id);
        if (!prof) await dbCreate('profiles', { ref: u.id, user_id: u.id, username: u.username || '', display_name: u.display_name || '', bio: u.bio || '', avatar_url: u.avatar_url || '', is_bot: false }, [], u.id);
        else await dbUpdate('profiles', u.id, { username: u.username || prof.username || '', display_name: u.display_name || prof.display_name || '' });
      } catch (e) {}
      if (u.username) { await enterApp(); }
      else { showScreen('scr-auth'); renderAuth('profile'); }
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function createProfile() {
  let username = ($('#auth-username').value || '').trim().toLowerCase();
  if (!username) username = 'user_' + Math.random().toString(36).slice(2, 8);
  const display_name = ($('#auth-name').value || '').trim() || username;
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) return renderAuth('profile', 'Usuario inválido: 3 a 20 letras minúsculas, números, punto o guion bajo.', true);
  const btn = $('#auth-create'); btn.disabled = true;
  try {
    const users = getUsers();
    let taken = users.some(u => u.username === username && u.id !== (ME ? ME.id : ''));
    if (!taken) {
      try {
        const allProfiles = await dbList('profiles');
        taken = allProfiles.some(p => String(p.username || '').toLowerCase() === username && String(p.id) !== String(ME ? ME.id : ''));
      } catch (e) {}
    }
    if (taken) { btn.disabled = false; return renderAuth('profile', 'Ese usuario ya está ocupado. Prueba otro.', true); }
    const idx = users.findIndex(u => u.id === ME.id);
    if (idx >= 0) { users[idx].username = username; users[idx].display_name = display_name; users[idx].bio = users[idx].bio || ''; saveUsers(users); ME = users[idx]; }
    else { ME.username = username; ME.display_name = display_name; upsertLocalUser(ME); }
    try { await authFetch('update', { email: authEmail || ME.email, password: ME.password || '', username, display_name, bio: ME.bio || '' }); } catch (e) {}
    try { await dbUpdate('profiles', ME.id, { username, display_name, bio: (ME.bio || '') }); } catch (e) {}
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
      try {
        const prof = await dbGet('profiles', u.id);
        if (!prof) await dbCreate('profiles', { ref: u.id, user_id: u.id, username: u.username || '', display_name: u.display_name || '', bio: u.bio || '', avatar_url: u.avatar_url || '', is_bot: false }, [], u.id);
      } catch (e) {}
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
  updateStatusFab();
  checkForUpdate();
}

async function checkForUpdate() {
  try {
    const r = await fetch(API_BASE + '/version.json', { cache: 'no-store' });
    if (!r.ok) return;
    const v = await r.json();
    const latest = (v && v.version) ? String(v.version) : '';
    if (!latest || latest === APP_VERSION) return;
    // solo avisar si la version remota es mayor
    if (!isNewer(latest, APP_VERSION)) return;
    const url = (v && v.apkUrl) ? v.apkUrl : (API_BASE + '/WilChatWs-1.0.apk');
    openModal(`
      <h3>Nueva versión disponible</h3>
      <div class="dim small">Hay una actualización de Wil Chat Ws (${esc(latest)}). Descárgala e instálala encima de la app actual para no perder tus chats, usuarios ni cuentas.</div>
      <button class="btn block" id="upd-download">Descargar actualización</button>
      <button class="btn ghost block" id="upd-later">Más tarde</button>
    `);
    $('#upd-download').onclick = () => { window.location.href = url; };
    $('#upd-later').onclick = closeModal;
  } catch (e) { /* sin red */ }
}
function isNewer(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x > y) return true; if (x < y) return false;
  }
  return false;
}

function renderProfileUI() {
  setAvatar($('#btn-profile'), ME);
  setAvatar($('#btn-avatar'), ME);
  $('#pf-name').textContent = ME.display_name || ME.username;
  $('#pf-user').textContent = '@' + ME.username;
  $('#acct-email').textContent = 'Correo: ' + (authEmail || ME.email || '—');
}

/* Navegacion principal */
function updateStatusFab() {
  const mainActive = $('#scr-main').classList.contains('active');
  const statusActive = $('#view-status').classList.contains('active');
  const chatsActive = $('#view-chats').classList.contains('active');
  $$('#fab-new-status, #fab-text-status').forEach(el => el.classList.toggle('hidden', !(mainActive && statusActive)));
  $$('#fab-new-chat').forEach(el => el.classList.toggle('hidden', !(mainActive && chatsActive)));
}
$$('.nav-btn').forEach(b => b.onclick = () => {
  $$('.nav-btn').forEach(x => x.classList.toggle('active', x === b));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
  updateStatusFab();
});
updateStatusFab();

/* Cerrar sesion */
$('#btn-logout').onclick = async () => {
  clearSession();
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
