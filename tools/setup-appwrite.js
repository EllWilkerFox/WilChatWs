#!/usr/bin/env node
/*
 * Configura el proyecto de Appwrite Cloud de Wil Chat Ws (se corre una sola vez).
 * Crea: base de datos "chat", colecciones, atributos, indices, bucket "media",
 * la plataforma web "wilchat.local" y la funcion "bots".
 *
 * Uso:
 *   APPWRITE_ENDPOINT=https://cloud.appwrite.io/v1 \
 *   APPWRITE_PROJECT_ID=tu_project_id \
 *   APPWRITE_API_KEY=tu_api_key \
 *   node tools/setup-appwrite.js
 *
 * La API key se crea en Appwrite Console: tu proyecto > Overview > API keys > Create API key.
 * Debe tener permisos de: Databases, Collections, Attributes, Indexes, Documents, Buckets,
 * Files, Functions, Executions y Platforms (o simplemente marca todos).
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { Client, Databases, Storage, Functions, Project, Permission, Role, InputFile, Runtime } = require('node-appwrite');

const ROOT = path.resolve(__dirname, '..');
const ENDPOINT = (process.env.APPWRITE_ENDPOINT || 'https://cloud.appwrite.io/v1').trim().replace(/\/+$/, '');
const PROJECT = (process.env.APPWRITE_PROJECT_ID || '').trim();
const API_KEY = (process.env.APPWRITE_API_KEY || '').trim();
const DB = (process.env.WILCHAT_DATABASE_ID || 'chat').trim();
const BUCKET = 'media';
const FN_ID = 'bots';
const HOSTNAME = 'wilchat.local';

if (!PROJECT || !API_KEY) {
  console.error('Faltan APPWRITE_PROJECT_ID y/o APPWRITE_API_KEY.');
  console.error('Guardalos como secretos del proyecto y vuelve a correr: node tools/setup-appwrite.js');
  process.exit(1);
}

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT).setKey(API_KEY);
const dbs = new Databases(client);
const storage = new Storage(client);
const functions = new Functions(client);
const project = new Project(client);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log('OK    ' + name);
  } catch (e) {
    failures++;
    console.log('ERROR ' + name + ': ' + ((e && e.message) || e));
  }
}

/* ---------- Definicion de datos ---------- */
const S = (key, size, required) => ({ key, type: 'string', size, required: !!required });
const DT = (key, required) => ({ key, type: 'datetime', required: !!required });
const B = key => ({ key, type: 'boolean', required: true });

const COLLECTIONS = [
  {
    id: 'profiles', name: 'Profiles',
    attributes: [
      S('ref', 36, true), S('user_id', 36, true), S('username', 32, true),
      S('display_name', 128, true), S('bio', 512, true),
      S('avatar_url', 2048, false), S('wallpaper_url', 2048, false), S('wallpaper_type', 16, false),
      B('is_bot')
    ],
    indexes: [
      { key: 'pf_username', type: 'unique', attributes: ['username'] },
      { key: 'pf_user', type: 'key', attributes: ['user_id', 'is_bot'] },
      { key: 'pf_ref', type: 'key', attributes: ['ref'] }
    ]
  },
  {
    id: 'friend_requests', name: 'Friend requests',
    attributes: [S('from_id', 36, true), S('to_id', 36, true), S('status', 16, true)],
    indexes: [
      { key: 'fr_from', type: 'key', attributes: ['from_id', 'status'] },
      { key: 'fr_to', type: 'key', attributes: ['to_id', 'status'] }
    ]
  },
  {
    id: 'messages', name: 'Messages',
    attributes: [
      S('sender_id', 36, true), S('receiver_id', 36, true), S('kind', 16, true),
      S('body', 8192, false), S('media_url', 2048, false), S('meta', 8192, false),
      DT('read_at', false)
    ],
    indexes: [
      { key: 'msg_pair', type: 'key', attributes: ['sender_id', 'receiver_id', '$createdAt'], orders: ['ASC', 'ASC', 'DESC'] },
      { key: 'msg_recv', type: 'key', attributes: ['receiver_id', '$createdAt'], orders: ['ASC', 'DESC'] },
      { key: 'msg_send', type: 'key', attributes: ['sender_id', '$createdAt'], orders: ['ASC', 'DESC'] }
    ]
  },
  {
    id: 'statuses', name: 'Statuses',
    attributes: [
      S('user_id', 36, true), S('kind', 16, true), S('body', 4096, false),
      S('media_url', 2048, false), S('meta', 8192, false), DT('expires_at', true)
    ],
    indexes: [{ key: 'st_exp', type: 'key', attributes: ['expires_at', '$createdAt'], orders: ['ASC', 'ASC'] }]
  },
  {
    id: 'status_views', name: 'Status views',
    attributes: [S('status_id', 36, true), S('viewer_id', 36, true)],
    indexes: [{ key: 'sv_status', type: 'key', attributes: ['status_id'] }]
  },
  {
    id: 'stickers', name: 'Stickers',
    attributes: [
      S('owner_id', 36, true), S('name', 255, true), S('media_url', 2048, true),
      S('kind', 16, true), B('has_audio')
    ],
    indexes: [{ key: 'stk_owner', type: 'key', attributes: ['owner_id', '$createdAt'], orders: ['ASC', 'DESC'] }]
  },
  {
    id: 'bots', name: 'Bots',
    attributes: [
      S('owner_id', 36, true), S('profile_id', 36, true), S('username', 32, true),
      S('name', 128, true), S('description', 512, true), S('webhook_url', 1024, false), S('token', 128, true)
    ],
    indexes: [
      { key: 'bot_owner', type: 'key', attributes: ['owner_id'] },
      { key: 'bot_token', type: 'unique', attributes: ['token'] },
      { key: 'bot_profile', type: 'key', attributes: ['profile_id'] }
    ]
  }
];

/* ---------- Pasos ---------- */
async function ensureDatabase() {
  try {
    await dbs.get({ databaseId: DB });
  } catch (e) {
    if (e.code !== 404) throw e;
    await dbs.create({ databaseId: DB, name: 'Wil Chat' });
  }
}

async function createAttr(collectionId, a) {
  const base = { databaseId: DB, collectionId, key: a.key, required: !!a.required };
  if (a.type === 'string') return dbs.createStringAttribute({ ...base, size: a.size });
  if (a.type === 'boolean') return dbs.createBooleanAttribute(base);
  if (a.type === 'datetime') return dbs.createDatetimeAttribute(base);
  throw new Error('Tipo de atributo desconocido: ' + a.type);
}

async function waitAttributes(collectionId, keys, timeoutMs = 90000) {
  const start = Date.now();
  for (;;) {
    const col = await dbs.getCollection({ databaseId: DB, collectionId });
    const attrs = col.attributes || [];
    const bad = attrs.find(a => keys.includes(a.key) && (a.status === 'failed' || a.status === 'stuck'));
    if (bad) throw new Error('El atributo ' + bad.key + ' fallo (' + (bad.error || bad.status) + ')');
    const ready = keys.every(k => { const a = attrs.find(x => x.key === k); return a && a.status === 'available'; });
    if (ready) return;
    if (Date.now() - start > timeoutMs) throw new Error('Tiempo de espera agotado creando atributos');
    await sleep(1000);
  }
}

async function ensureCollection(def) {
  let col = null;
  try { col = await dbs.getCollection({ databaseId: DB, collectionId: def.id }); }
  catch (e) { if (e.code !== 404) throw e; }
  if (!col) {
    await dbs.createCollection({
      databaseId: DB, collectionId: def.id, name: def.name,
      permissions: [Permission.create(Role.users())],
      documentSecurity: true, enabled: true
    });
    col = await dbs.getCollection({ databaseId: DB, collectionId: def.id });
  }
  const have = new Set((col.attributes || []).map(a => a.key));
  for (const a of def.attributes) {
    if (have.has(a.key)) continue;
    try { await createAttr(def.id, a); }
    catch (e) {
      if (e.code !== 409) throw new Error('atributo ' + a.key + ': ' + (e.message || e));
    }
  }
  await waitAttributes(def.id, def.attributes.map(a => a.key));
  col = await dbs.getCollection({ databaseId: DB, collectionId: def.id });
  const haveIdx = new Set((col.indexes || []).map(i => i.key));
  for (const ix of def.indexes) {
    if (haveIdx.has(ix.key)) continue;
    try {
      await dbs.createIndex({ databaseId: DB, collectionId: def.id, key: ix.key, type: ix.type, attributes: ix.attributes, orders: ix.orders });
    } catch (e) {
      if (e.code === 409) continue;
      console.log('AVISO indice ' + def.id + '.' + ix.key + ': ' + (e.message || e));
    }
  }
}

async function ensureBucket() {
  try { await storage.getBucket({ bucketId: BUCKET }); return; }
  catch (e) { if (e.code !== 404) throw e; }
  await storage.createBucket({
    bucketId: BUCKET, name: 'media',
    permissions: [Permission.read(Role.any()), Permission.create(Role.users())],
    fileSecurity: true, enabled: true, maximumFileSize: 104857600
  });
}

async function ensurePlatform() {
  try {
    await project.createWebPlatform({ platformId: 'wilchat-webview', name: 'Wil Chat Ws (WebView)', hostname: HOSTNAME });
  } catch (e) {
    if (e.code === 409) return;
    throw new Error((e.message || e) + ' -> agrega a mano en Appwrite: Overview > Platforms > Add platform > Web, hostname: ' + HOSTNAME);
  }
}

async function ensureFunction() {
  const src = path.join(ROOT, 'appwrite', 'function');
  const dist = path.join(src, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.copyFileSync(path.join(src, 'bot.js'), path.join(dist, 'index.js'));
  fs.copyFileSync(path.join(src, 'package.json'), path.join(dist, 'package.json'));
  const tgz = path.join(dist, 'bots.tar.gz');
  execFileSync('tar', ['-czf', tgz, '-C', dist, 'index.js', 'package.json']);

  let created = false;
  try {
    await functions.create({
      functionId: FN_ID, name: 'Wil Chat bots', runtime: Runtime.Node22,
      execute: ['any'],
      events: [`databases.${DB}.collections.messages.documents.*.create`],
      scopes: ['documents.read', 'documents.write', 'collections.read'],
      timeout: 20, enabled: true, logging: true, entrypoint: 'index.js'
    });
    created = true;
  } catch (e) {
    if (e.code !== 409) throw e;
  }
  if (!created) return;
  const dep = await functions.createDeployment({
    functionId: FN_ID, code: InputFile.fromPath(tgz, 'bots.tar.gz'), activate: true, entrypoint: 'index.js'
  });
  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const d = await functions.getDeployment({ functionId: FN_ID, deploymentId: dep.$id });
    if (d.status === 'ready') return;
    if (d.status === 'failed' || d.status === 'canceled') throw new Error('la funcion no compilo (' + d.status + '); revisa Functions en Appwrite');
  }
  throw new Error('la funcion sigue construyendo; revisa Functions en Appwrite en unos minutos');
}

/* Escribe el endpoint y el Project ID en la configuracion de la app */
function writeAppConfig() {
  const file = path.join(ROOT, 'app', 'www', 'js', 'config.js');
  const txt = fs.readFileSync(file, 'utf8')
    .replace(/APPWRITE_ENDPOINT: "[^"]*"/, 'APPWRITE_ENDPOINT: ' + JSON.stringify(ENDPOINT))
    .replace(/APPWRITE_PROJECT_ID: "[^"]*"/, 'APPWRITE_PROJECT_ID: ' + JSON.stringify(PROJECT));
  fs.writeFileSync(file, txt);
}

(async () => {
  console.log('Proyecto Appwrite: ' + ENDPOINT + ' / ' + PROJECT);
  await step('base de datos "' + DB + '"', ensureDatabase);
  await step('plataforma web "' + HOSTNAME + '"', ensurePlatform);
  for (const def of COLLECTIONS) await step('coleccion "' + def.id + '" (atributos e indices)', () => ensureCollection(def));
  await step('bucket "media"', ensureBucket);
  await step('funcion "bots"', ensureFunction);
  console.log('');
  if (failures) {
    console.log('Termino con ' + failures + ' error(es). Revisa los mensajes de arriba y vuelve a correr el script: se puede repetir sin danar lo ya creado.');
    process.exit(2);
  }
  writeAppConfig();
  console.log('Listo. Project ID ' + PROJECT + ' guardado en app/www/js/config.js. Ahora compila el APK con ./build.sh');
})();
