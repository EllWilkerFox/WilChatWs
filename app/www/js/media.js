/* ============ WIL CHAT WS - multimedia: subida, editor, grabadores, stickers ============ */
'use strict';

const FILTERS = [
  { id: 'none',    label: 'Normal',    css: '' },
  { id: 'bn',      label: 'B/N',       css: 'grayscale(1)' },
  { id: 'sepia',   label: 'Sepia',     css: 'sepia(.85)' },
  { id: 'calido',  label: 'Cálido',    css: 'saturate(1.25) sepia(.22) brightness(1.04)' },
  { id: 'frio',    label: 'Frío',      css: 'brightness(1.05) contrast(1.07) sepia(.18) hue-rotate(175deg) saturate(1.35)' },
  { id: 'vintage', label: 'Vintage',   css: 'sepia(.45) contrast(1.15) saturate(.8) brightness(.95)' },
  { id: 'vivo',    label: 'Vivo',      css: 'saturate(1.7) contrast(1.12)' },
  { id: 'nieve',   label: 'Nieve',     css: 'brightness(1.18) contrast(.92) saturate(.72) sepia(.12) hue-rotate(170deg)' },
  { id: 'atardecer', label: 'Atardecer', css: 'sepia(.35) saturate(1.5) contrast(1.1) hue-rotate(-12deg) brightness(.98)' },
  { id: 'fiesta',  label: 'Fiesta',    css: 'saturate(2.1) contrast(1.15) hue-rotate(20deg)' }
];
function filterCss(id) {
  const f = FILTERS.find(x => x.id === id); return f ? f.css : '';
}

/* ============ SUBIDA LOCAL (sin Appwrite): data URL ============ */
function extFor(mime, fallback = 'bin') {
  const map = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/3gpp': '3gp',
    'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/3gpp': '3gp'
  };
  return map[(mime || '').split(';')[0]] || fallback;
}
async function uploadMedia(blob, ext, mime) {
  const type = mime || blob.type || 'application/octet-stream';
  // Subir como binario al almacenamiento del servidor (evita cargar videos grandes en memoria).
  try {
    const r = await fetch(API_BASE + '/api/media?ext=' + encodeURIComponent(ext || 'bin'), {
      method: 'POST', headers: { 'Content-Type': type }, body: blob
    });
    if (r.ok) {
      const j = await r.json();
      if (j && j.url) return j.url;
    }
  } catch (e) {}
  // Sin servidor: solo archivos pequenos como data URL local.
  if (blob.size > 1.5 * 1024 * 1024) throw new Error('No se pudo subir el archivo. Revisa tu conexion.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    try { reader.readAsDataURL(blob); } catch (e) { reject(e); }
  });
}
function fileExtName(name, fallback = 'bin') {
  const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : fallback;
}

/* ============ VISOR DE MEDIA ============ */
function openViewer(html) {
  $('#viewer-body').innerHTML = html;
  $('#viewer').classList.remove('hidden');
}
function stopViewerMedia() {
  $$('#viewer-body video, #viewer-body audio').forEach(m => { try { m.pause(); } catch (e) {} });
  $('#viewer-body').innerHTML = '';
}
$('#viewer-close').onclick = () => { $('#viewer').classList.add('hidden'); stopViewerMedia(); };
$('#viewer').addEventListener('click', e => { if (e.target.id === 'viewer' || e.target.id === 'viewer-body') { $('#viewer').classList.add('hidden'); stopViewerMedia(); } });

/* ============ EDITOR DE FOTOS (rayar + filtros) ============ */
let ED = null;
function openEditor(srcBlobOrUrl, maxSize = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
      const canvas = $('#ed-canvas'); canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      const colors = ['#ff3b30', '#ffcc00', '#34c759', '#00c2ff', '#af52de', '#ffffff', '#000000'];
      ED = { img, canvas, ctx, w, h, filter: 'none', color: colors[0], size: 8, paths: [], drawing: null, resolve, reject };
      renderFilterButtons(); renderColorButtons();
      $('#ed-size').value = ED.size;
      redrawEditor();
      $('#editor').classList.remove('hidden');
    };
    img.onerror = () => reject(new Error('No se pudo abrir la imagen'));
    if (typeof srcBlobOrUrl === 'string') { img.src = srcBlobOrUrl; }
    else { const u = URL.createObjectURL(srcBlobOrUrl); img.src = u; }
  });
}
function renderFilterButtons() {
  const box = $('#ed-filters');
  box.innerHTML = FILTERS.map(f => `<button data-f="${f.id}" class="${ED.filter === f.id ? 'on' : ''}">${esc(f.label)}</button>`).join('');
  $$('button', box).forEach(b => b.onclick = () => { ED.filter = b.dataset.f; renderFilterButtons(); redrawEditor(); });
}
function renderColorButtons() {
  const box = $('#ed-colors');
  const colors = ['#ff3b30', '#ffcc00', '#34c759', '#00c2ff', '#af52de', '#ffffff', '#000000'];
  box.innerHTML = colors.map(c => `<button data-c="${c}" style="background:${c}" class="${ED.color === c ? 'on' : ''}"></button>`).join('');
  $$('button', box).forEach(b => b.onclick = () => { ED.color = b.dataset.c; renderColorButtons(); });
}
function redrawEditor() {
  const { ctx, img, w, h } = ED;
  ctx.clearRect(0, 0, w, h);
  ctx.filter = filterCss(ED.filter) || 'none';
  ctx.drawImage(img, 0, 0, w, h);
  ctx.filter = 'none';
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const all = ED.drawing ? ED.paths.concat([ED.drawing]) : ED.paths;
  for (const p of all) {
    ctx.strokeStyle = p.color; ctx.lineWidth = p.size;
    ctx.beginPath();
    if (p.pts.length === 1) {
      ctx.arc(p.pts[0][0], p.pts[0][1], p.size / 2, 0, Math.PI * 2); ctx.fillStyle = p.color; ctx.fill();
    } else {
      ctx.moveTo(p.pts[0][0], p.pts[0][1]);
      for (let i = 1; i < p.pts.length; i++) ctx.lineTo(p.pts[i][0], p.pts[i][1]);
      ctx.stroke();
    }
  }
}
function edPos(e) {
  const r = ED.canvas.getBoundingClientRect();
  return [(e.clientX - r.left) * ED.canvas.width / r.width, (e.clientY - r.top) * ED.canvas.height / r.height];
}
$('#ed-canvas').addEventListener('pointerdown', e => {
  if (!ED) return; e.preventDefault();
  ED.canvas.setPointerCapture(e.pointerId);
  ED.drawing = { color: ED.color, size: Number(ED.size), pts: [edPos(e)] };
  redrawEditor();
});
$('#ed-canvas').addEventListener('pointermove', e => {
  if (!ED || !ED.drawing) return;
  ED.drawing.pts.push(edPos(e));
  redrawEditor();
});
function endStroke() { if (ED && ED.drawing) { ED.paths.push(ED.drawing); ED.drawing = null; redrawEditor(); } }
$('#ed-canvas').addEventListener('pointerup', endStroke);
$('#ed-canvas').addEventListener('pointercancel', endStroke);
$('#ed-size').oninput = e => { if (ED) ED.size = Number(e.target.value); };
$('#ed-undo').onclick = () => { if (ED && ED.paths.length) { ED.paths.pop(); redrawEditor(); } };
$('#ed-clear').onclick = () => { if (ED) { ED.paths = []; redrawEditor(); } };
$('#ed-cancel').onclick = () => closeEditor(true);
$('#ed-done').onclick = () => {
  if (!ED) return;
  ED.canvas.toBlob(b => { if (b) closeEditor(false, b); else toast('No se pudo exportar'); }, 'image/jpeg', 0.88);
};
function closeEditor(cancel, blob) {
  if (!ED) { $('#editor').classList.add('hidden'); return; }
  const r = ED.resolve; ED = null;
  $('#editor').classList.add('hidden');
  if (cancel) r(null); else r(blob || null);
}

/* ============ GRABADOR DE VIDEO (max 30 s con audio) ============ */
const MAX_VIDEO_SEC = 30;
const MAX_STATUS_VIDEO_SEC = 90;
const MAX_STATUS_AUDIO_SEC = 50;
let REC = null;
function openRecorder() {
  return new Promise(async (resolve, reject) => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) throw new Error('sin camara');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } }, audio: true });
      const preview = $('#rec-preview');
      preview.srcObject = stream; preview.muted = true;
      try { await preview.play(); } catch (e) {}
      REC = { stream, resolve, reject, recorder: null, chunks: [], blob: null, duration: 0, timer: null, started: 0 };
      resetRecUI();
      $('#recorder').classList.remove('hidden');
    } catch (e) {
      reject(new Error('No se pudo abrir la cámara. ' + (e.message || '')));
    }
  });
}
function resetRecUI() {
  $('#rec-time').textContent = '0:00 / 0:30';
  $('#rec-start').classList.remove('hidden'); $('#rec-stop').classList.add('hidden'); $('#rec-use').classList.add('hidden');
  const p = $('#rec-preview'); p.muted = true; if (REC && REC.stream) { p.srcObject = REC.stream; p.play().catch(() => {}); }
}
function pickRecMime() {
  const cands = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];
  for (const c of cands) if (window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(c)) return c;
  return '';
}
$('#rec-start').onclick = () => {
  if (!REC) return;
  const mime = pickRecMime();
  try { REC.recorder = mime ? new MediaRecorder(REC.stream, { mimeType: mime, videoBitsPerSecond: 1500000 }) : new MediaRecorder(REC.stream); }
  catch (e) { toast('No se pudo grabar: ' + e.message); return; }
  REC.chunks = []; REC.started = Date.now();
  REC.recorder.ondataavailable = e => { if (e.data && e.data.size) REC.chunks.push(e.data); };
  REC.recorder.onstop = () => {
    clearInterval(REC.timer);
    REC.blob = new Blob(REC.chunks, { type: mime || 'video/webm' });
    REC.duration = Math.min(MAX_VIDEO_SEC, (Date.now() - REC.started) / 1000);
    // mostrar resultado en el preview
    const p = $('#rec-preview'); p.muted = false; p.srcObject = null;
    p.src = URL.createObjectURL(REC.blob); p.loop = true; p.play().catch(() => {});
    $('#rec-start').classList.add('hidden'); $('#rec-stop').classList.add('hidden'); $('#rec-use').classList.remove('hidden');
  };
  REC.recorder.start(250);
  $('#rec-start').classList.add('hidden'); $('#rec-stop').classList.remove('hidden');
  REC.timer = setInterval(() => {
    const s = (Date.now() - REC.started) / 1000;
    $('#rec-time').textContent = fmtDur(s) + ' / 0:30';
    if (s >= MAX_VIDEO_SEC) stopRec();
  }, 200);
};
function stopRec() {
  if (REC && REC.recorder && REC.recorder.state !== 'inactive') REC.recorder.stop();
}
$('#rec-stop').onclick = stopRec;
$('#rec-use').onclick = () => {
  if (!REC || !REC.blob) return;
  const r = REC.resolve, blob = REC.blob, dur = REC.duration;
  stopRecorderStream();
  $('#recorder').classList.add('hidden');
  r({ blob, duration: dur });
};
$('#rec-cancel').onclick = () => {
  if (!REC) return;
  const r = REC.resolve;
  stopRecorderStream();
  $('#recorder').classList.add('hidden');
  r(null);
};
function stopRecorderStream() {
  if (!REC) return;
  clearInterval(REC.timer);
  try { if (REC.recorder && REC.recorder.state !== 'inactive') REC.recorder.stop(); } catch (e) {}
  if (REC.stream) REC.stream.getTracks().forEach(t => t.stop());
  const p = $('#rec-preview'); try { p.pause(); } catch (e) {}
  p.srcObject = null; p.removeAttribute('src');
  REC = null;
}
function closeRecorder() { $('#rec-cancel').click(); }

/* ============ DURACION DE VIDEO ============ */
function videoDuration(blobOrUrl) {
  return new Promise(resolve => {
    const v = document.createElement('video'); v.preload = 'metadata';
    const url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
    const done = d => { clearTimeout(t); try { if (typeof blobOrUrl !== 'string') URL.revokeObjectURL(url); } catch (e) {} resolve(d); };
    const t = setTimeout(() => done(NaN), 8000);
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(NaN);
    v.src = url;
  });
}

/* ============ GRABADOR DE AUDIO (notas de voz) ============ */
let AREC = null;
async function startAudioRec() {
  try {
    if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('sin microfono');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    AREC = { stream, rec, chunks: [], started: Date.now(), timer: null, mime: mime || 'audio/webm' };
    rec.ondataavailable = e => { if (e.data && e.data.size) AREC.chunks.push(e.data); };
    rec.start(200);
    $('#audiobar').classList.remove('hidden');
    $('#audio-time').textContent = '0:00';
    AREC.timer = setInterval(() => {
      const s = (Date.now() - AREC.started) / 1000;
      $('#audio-time').textContent = fmtDur(s);
      if (s >= 300) $('#audio-send').click();
    }, 250);
  } catch (e) {
    toast('No se pudo usar el micrófono. ' + (e.message || ''));
  }
}
function finishAudioRec(keep) {
  return new Promise(resolve => {
    if (!AREC) return resolve(null);
    const a = AREC;
    if (!keep) { cleanup(); return resolve(null); }
    a.rec.onstop = () => {
      const blob = new Blob(a.chunks, { type: a.mime });
      const dur = (Date.now() - a.started) / 1000;
      cleanup(); resolve({ blob, duration: dur, mime: a.mime });
    };
    try { a.rec.stop(); } catch (e) { cleanup(); resolve(null); }
    function cleanup() {
      clearInterval(a.timer); a.stream.getTracks().forEach(t => t.stop()); AREC = null; $('#audiobar').classList.add('hidden');
    }
  });
}
$('#audio-cancel').onclick = () => finishAudioRec(false);
$('#audio-send').onclick = () => {
  if (!AREC) return;
  const started = AREC.started;
  finishAudioRec(true).then(r => { if (r && r.blob.size > 600) onAudioReady(r); else toast('Audio muy corto'); });
};

/* ============ STICKERS ============ */
let STICKERS = [];
let stickerResolve = null;
function stickerHTML(s) {
  if (s.kind === 'image') return `<img src="${esc(s.media_url)}" alt="">`;
  return `<video src="${esc(s.media_url)}" ${s.kind === 'gif' ? '' : 'muted'} loop playsinline preload="metadata"></video>`;
}
async function refreshStickers() {
  try { STICKERS = await dbList('stickers', [Q.equal('owner_id', [ME.id]), Q.orderDesc('$createdAt')]); } catch (e) { STICKERS = []; }
  if ($('#stk-grid')) renderStickerGrid();
  return STICKERS;
}
async function openStickers() {
  await refreshStickers();
  openModal(`
    <h3>Stickers</h3>
    <div class="stk-grid" id="stk-grid"></div>
    <div class="row">
      <button class="btn small" id="stk-new">＋ Crear sticker</button>
      <button class="btn ghost small" id="stk-close">Cerrar</button>
    </div>
    <div class="dim small">Crea stickers animados con audio desde un video corto (hasta 10 s, incluido .mov de Live Photo) o stickers fijos desde una foto.</div>
    <input type="file" id="stk-file" accept="video/*,image/*,.gif,.mov" class="hidden-input">
  `);
  renderStickerGrid();
  $('#stk-close').onclick = () => { const r = stickerResolve; stickerResolve = null; closeModal(); if (r) r(null); };
  $('#stk-new').onclick = () => $('#stk-file').click();
  $('#stk-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    await createSticker(f);
  };
  $$('#stk-grid video').forEach(v => { v.addEventListener('loadeddata', () => { try { v.currentTime = 0.1; } catch (e) {} }, { once: true }); });
}
function renderStickerGrid() {
  const g = $('#stk-grid'); if (!g) return;
  if (!STICKERS.length) { g.innerHTML = `<div class="dim small" style="grid-column:1/-1">Aún no tienes stickers.</div>`; return; }
  g.innerHTML = STICKERS.map(s => `<button class="stk-cell" data-id="${s.id}">${stickerHTML(s)}</button>`).join('');
  $$('.stk-cell', g).forEach(b => b.onclick = () => {
    const s = STICKERS.find(x => x.id === b.dataset.id);
    const r = stickerResolve; stickerResolve = null; closeModal(); if (r && s) r({ url: s.media_url, kind: s.kind, has_audio: s.has_audio });
  });
}
async function createSticker(file) {
  try {
    const mime = file.type || '';
    let kind = 'video', ext, m;
    if (mime.startsWith('image/')) {
      kind = file.name.toLowerCase().endsWith('.gif') ? 'gif' : 'image';
      let blob = file;
      if (kind === 'image') {
        const edited = await openEditor(file, 512);
        if (!edited) return;
        blob = edited; ext = 'jpg';
      } else { ext = 'gif'; }
      toast('Subiendo sticker...');
      const url = await uploadMedia(blob, ext, kind === 'image' ? 'image/jpeg' : 'image/gif');
      await dbCreate('stickers', { owner_id: ME.id, media_url: url, kind, has_audio: false, name: file.name }, ownerPerms(AUTH_UID));
    } else {
      const dur = await videoDuration(file);
      if (isFinite(dur) && dur > 10.5) { toast('El sticker de video debe durar máximo 10 s'); return; }
      ext = file.name.toLowerCase().endsWith('.mov') ? 'mov' : (mime.includes('mp4') ? 'mp4' : extFor(mime, 'webm'));
      toast('Subiendo sticker...');
      const url = await uploadMedia(file, ext, mime || 'video/mp4');
      await dbCreate('stickers', { owner_id: ME.id, media_url: url, kind: 'video', has_audio: true, name: file.name }, ownerPerms(AUTH_UID));
    }
    toast('Sticker creado');
    await refreshStickers();
  } catch (e) { toast(e.message || 'Error al crear sticker'); }
}

/* ============ FONDO ANIMADO DEL CHAT ============ */
function applyWallpaper() {
  const box = $('#chat-wallpaper');
  box.innerHTML = '';
  if (!ME || !ME.wallpaper_url) { box.style.background = ''; return; }
  if (ME.wallpaper_type === 'video' || ME.wallpaper_type === 'gif') {
    const v = document.createElement('video');
    v.src = ME.wallpaper_url; v.autoplay = true; v.loop = true; v.muted = true; v.playsInline = true;
    v.setAttribute('playsinline', ''); box.appendChild(v);
  } else {
    const img = document.createElement('img'); img.src = ME.wallpaper_url; box.appendChild(img);
  }
}
$('#btn-wallpaper').onclick = () => $('#wallpaper-input').click();
$('#wallpaper-input').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const isVideo = (f.type || '').startsWith('video/');
    const isGif = /gif$/i.test(f.name) || f.type === 'image/gif';
    if (f.size > 80 * 1024 * 1024) { toast('El archivo es muy grande (máx. 80 MB)'); return; }
    toast('Subiendo fondo...');
    const url = await uploadMedia(f, fileExtName(f.name, isVideo ? 'mp4' : 'jpg'), f.type || (isVideo ? 'video/mp4' : 'image/jpeg'));
    const type = isVideo ? 'video' : (isGif ? 'gif' : 'image');
    await dbUpdate('profiles', ME.id, { wallpaper_url: url, wallpaper_type: type });
    ME.wallpaper_url = url; ME.wallpaper_type = type;
    applyWallpaper();
    $('#wallpaper-info').textContent = 'Fondo aplicado: ' + (type === 'video' ? 'video animado' : type === 'gif' ? 'GIF animado' : 'foto');
    toast('Fondo aplicado');
  } catch (err) { toast(err.message || 'No se pudo poner el fondo'); }
};
$('#btn-wallpaper-clear').onclick = async () => {
  try { await dbUpdate('profiles', ME.id, { wallpaper_url: '', wallpaper_type: '' }); }
  catch (e) { return toast(errMsg(e)); }
  ME.wallpaper_url = ''; ME.wallpaper_type = ''; applyWallpaper();
  $('#wallpaper-info').textContent = 'Fondo quitado.';
  toast('Fondo quitado');
};
