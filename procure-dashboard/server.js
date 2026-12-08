const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json');

/* ---------------- Sessiya ilə giriş ---------------- */
const DASH_USER = process.env.DASH_USER || 'admin';
const DASH_PASS = process.env.DASH_PASS || '';
const API_KEY = process.env.API_KEY || '';
const SESSION_MIN_DEFAULT = 20;
let SESSION_TTL_MS = SESSION_MIN_DEFAULT * 60 * 1000;
const COOKIE_NAME = 'pa_session';
const sessions = new Map();

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(header = '') {
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

function createSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/`
  );
}

function getValidSession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() > s.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return token;
}

function touchSession(req, extend = true) {
  const token = getValidSession(req);
  if (token && extend) sessions.get(token).expiresAt = Date.now() + SESSION_TTL_MS;
  return token;
}

const LOGIN_PAGE = `<!DOCTYPE html><html lang="az"><head>  <meta charset="UTF-8" />  <meta name="viewport" content="width=device-width, initial-scale=1.0" />  <title>SATINARMUD — Giriş</title>  <script src="https://cdn.tailwindcss.com"></script>  <link rel="preconnect" href="https://fonts.googleapis.com" />  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet" />  <script>    tailwind.config = {      theme: {        extend: {          fontFamily: { sans: ['Manrope', 'sans-serif'] },          colors: { brand: { DEFAULT: '#16A36A', dark: '#0E8A59', soft: '#E7F7EF' } }        }      }    };  </script>  <style>    body {      background:        radial-gradient(circle at 15% 10%, rgba(22,163,106,0.14) 0%, transparent 45%),        radial-gradient(circle at 90% 95%, rgba(22,163,106,0.10) 0%, transparent 40%),        #F6F8F7;      min-height: 100vh;    }    .card { background: #fff; border: 1px solid #E4E9E6; box-shadow: 0 16px 40px rgba(16,24,40,.08); }    .input {      background: #fff; border: 1px solid #D0D5DD; color: #101828;    }    .input:focus { outline: none; border-color: #16A36A; box-shadow: 0 0 0 3px rgba(22,163,106,.15); }  </style></head><body class="font-sans antialiased text-slate-900 flex items-center justify-center p-4">  <div class="card rounded-3xl p-8 w-full max-w-sm space-y-6">    <div class="text-center space-y-3">      <svg width="64" height="64" viewBox="0 0 64 64" class="mx-auto" aria-hidden="true">        <defs>          <linearGradient id="gHex" x1="0" y1="0" x2="1" y2="1">            <stop offset="0" stop-color="#2BD08E"/>            <stop offset="1" stop-color="#0E8A59"/>          </linearGradient>        </defs>        <polygon points="32,3 58,17.5 58,46.5 32,61 6,46.5 6,17.5" fill="url(#gHex)"/>        <path d="M42 22 C42 18 22 16 22 26 C22 32 42 30 42 40 C42 50 22 48 22 42" fill="none" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round"/>      </svg>      <div>        <h1 class="text-xl font-extrabold tracking-tight">SATINAR<span class="text-brand">MUD</span></h1>        <p class="text-xs text-slate-500 mt-1">Satınalma və təklif müqayisə paneli</p>      </div>    </div>    <form method="POST" action="/login" class="space-y-4">      <div>        <label class="block text-xs font-semibold text-slate-600 mb-1.5">İstifadəçi adı</label>        <input name="username" required autocomplete="username" placeholder="istifadəçi adı"          class="input w-full rounded-xl px-4 py-2.5 text-sm transition" />      </div>      <div>        <label class="block text-xs font-semibold text-slate-600 mb-1.5">Parol</label>        <input name="password" type="password" required autocomplete="current-password" placeholder="••••••••"          class="input w-full rounded-xl px-4 py-2.5 text-sm transition" />      </div>      ERROR_PLACEHOLDER      <button type="submit"        class="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-dark text-white text-sm font-bold shadow-md shadow-brand/25 transition">        Daxil ol      </button>    </form>    <p class="text-center text-[11px] text-slate-400">Təhlükəsiz giriş</p>  </div></body></html>`;

function renderLogin(errorHtml = '') {
  return LOGIN_PAGE.replace('ERROR_PLACEHOLDER', errorHtml);
}

app.get('/login', (req, res) => {
  if (getValidSession(req)) return res.redirect('/');
  res.type('html').send(renderLogin());
});

app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const ok = DASH_PASS && safeEqual(username, DASH_USER) && safeEqual(password, DASH_PASS);
  if (!ok) {
    return res.status(401).type('html').send(
      renderLogin('<p class="text-xs text-rose-300 text-center">Yanlış istifadəçi adı və ya parol</p>')
    );
  }
  createSession(res);
  return res.redirect('/');
});

app.post('/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`);
  res.redirect('/login');
});

function requireAuth(req, res, next) {
  if (!DASH_PASS) return next();

  const key = req.headers['x-api-key'];
  if (API_KEY && key && safeEqual(key, API_KEY)) return next();

  const isPoll = req.headers['x-poll'] === '1';
  if (touchSession(req, !isPoll)) return next();

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ ok: false, error: 'Sessiya bitib, yenidən daxil ol' });
  }
  return res.redirect('/login');
}

app.use(requireAuth);
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* ---------------- Ping & Settings ---------------- */
app.post('/api/ping', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/settings', (req, res) => {
  res.json({ session_minutes: SESSION_TTL_MS / 60000 });
});

app.post('/api/settings', (req, res) => {
  const minutes = parseInt(req.body?.session_minutes, 10);
  if (!minutes || minutes < 1 || minutes > 1440) {
    return res.status(400).json({ ok: false, error: 'Müddət 1–1440 dəqiqə olmalıdır' });
  }
  SESSION_TTL_MS = minutes * 60 * 1000;
  return res.json({ ok: true, session_minutes: minutes });
});

/* ---------------- Helpers ---------------- */
function formatBakuTime(date = new Date()) {
  return new Intl.DateTimeFormat('az-AZ', {
    timeZone: 'Asia/Baku',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date);
}

function formatBakuDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baku',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function cleanText(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  if (!s || s === '=' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return fallback;
  }
  return s;
}

function normalizePhone(val) {
  return cleanText(val, '').replace(/[^\d+]/g, '');
}

function parseNumber(val, fallback = 0) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  const cleaned = cleanText(val, '');
  if (!cleaned) return fallback;
  const num = parseFloat(cleaned.replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(num) ? num : fallback;
}

function normalizeCategoryServer(cat) {
  const s = String(cat || '').toLowerCase();
  if (s.includes('elektr') || s.includes('kabel')) return 'Elektrik';
  if (s.includes('santex') || s.includes('boru') || s.includes('plumb')) return 'Santexnika';
  if (s.includes('tikint') || s.includes('const')) return 'Tikinti';
  return cleanText(cat, 'Tikinti');
}

/* ---------------- State & Job Tracking ---------------- */
let state = { jobs: [], quotes: [], logs: [], jobEvents: {} };

function createEmptyJobTracker() {
  return {
    suppliers_found: 0,
    messages_sent: 0,
    replies_received: 0,
    send_errors: 0,
    suppliers: {},
    events: []
  };
}

function ensureJobTracker(jobId) {
  if (!state.jobEvents || typeof state.jobEvents !== 'object') {
    state.jobEvents = {};
  }
  if (!state.jobEvents[jobId]) {
    state.jobEvents[jobId] = createEmptyJobTracker();
  }
  const tr = state.jobEvents[jobId];
  tr.suppliers_found = Number(tr.suppliers_found || 0);
  tr.messages_sent = Number(tr.messages_sent || 0);
  tr.replies_received = Number(tr.replies_received || 0);
  tr.send_errors = Number(tr.send_errors || 0);
  if (!tr.suppliers || typeof tr.suppliers !== 'object') tr.suppliers = {};
  if (!Array.isArray(tr.events)) tr.events = [];
  return tr;
}

function getSupplierKey(phone, supplierName) {
  const normPhone = normalizePhone(phone);
  if (normPhone) return `p:${normPhone}`;
  return `n:${cleanText(supplierName, 'Satıcı').toLowerCase()}`;
}

function upsertSupplierRecord(tr, { phone, supplier_name, status, error, note }) {
  const cleanPhone = normalizePhone(phone);
  const name = cleanText(supplier_name, cleanPhone || 'Satıcı');
  const key = getSupplierKey(cleanPhone, name);
  const nowIso = new Date().toISOString();

  if (!tr.suppliers[key]) {
    tr.suppliers[key] = {
      key,
      supplier_name: name,
      phone: cleanPhone,
      status: status || 'found',
      messages_sent: 0,
      replies_received: 0,
      errors_count: 0,
      last_error: '',
      last_note: '',
      first_seen_at: nowIso,
      updated_at: nowIso
    };
  }

  const s = tr.suppliers[key];
  if (supplier_name && cleanText(supplier_name)) s.supplier_name = cleanText(supplier_name);
  if (cleanPhone) s.phone = cleanPhone;
  if (status) s.status = status;
  if (error) s.last_error = cleanText(error);
  if (note) s.last_note = cleanText(note);
  s.updated_at = nowIso;
  return s;
}

function computeJobStats(jobId) {
  const tr = ensureJobTracker(jobId);
  const supplierList = Object.values(tr.suppliers || {});
  const quoteSuppliers = new Set(
    state.quotes
      .filter((q) => (q.job_id || q.jobId) === jobId && (q.source || 'supplier') !== 'request')
      .map((q) => getSupplierKey(q.phone, q.supplier_name || q.supplier))
  );

  const allSupplierKeys = new Set([
    ...supplierList.map((s) => s.key),
    ...quoteSuppliers
  ]);

  const suppliersFound = Math.max(Number(tr.suppliers_found || 0), allSupplierKeys.size);
  const messagesSent = Number(tr.messages_sent || 0);
  const repliesCount = supplierList.filter((s) => s.replies_received > 0 || s.status === 'replied').length;
  const repliesReceived = Math.max(Number(tr.replies_received || 0), repliesCount);
  const sendErrors = Number(tr.send_errors || 0);

  const sentSupplierKeys = new Set(
    supplierList.filter((s) => s.messages_sent > 0 || s.status === 'sent' || s.status === 'waiting_reply').map((s) => s.key)
  );
  const repliedSupplierKeys = new Set(
    supplierList.filter((s) => s.replies_received > 0 || s.status === 'replied').map((s) => s.key)
  );
  const awaitingReply = Math.max(
    0,
    sentSupplierKeys.size
      ? [...sentSupplierKeys].filter((k) => !repliedSupplierKeys.has(k)).length
      : messagesSent - repliesReceived
  );

  return {
    job_id: jobId,
    suppliers_found: suppliersFound,
    messages_sent: messagesSent,
    replies_received: repliesReceived,
    awaiting_reply: awaitingReply,
    send_errors: sendErrors,
    suppliers: supplierList.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))),
    events: tr.events.slice(0, 100)
  };
}

function ensureDataDir() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function saveStateToDisk() {
  try {
    ensureDataDir();
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('State yazma xətası:', err);
  }
}

function loadStateFromDisk() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      state = {
        jobs: Array.isArray(raw.jobs) ? raw.jobs : [],
        quotes: Array.isArray(raw.quotes) ? raw.quotes : [],
        logs: Array.isArray(raw.logs) ? raw.logs : [],
        jobEvents: raw.jobEvents && typeof raw.jobEvents === 'object' ? raw.jobEvents : {}
      };
    } else {
      saveStateToDisk();
    }
  } catch (err) {
    console.error('State oxuma xətası:', err);
  }
}

function addLog(type, message) {
  state.logs.unshift({ time: formatBakuTime(), type, message });
  if (state.logs.length > 200) state.logs = state.logs.slice(0, 200);
}

function addJobEvent(jobId, type, payload = {}) {
  const tr = ensureJobTracker(jobId);
  const entry = {
    id: `EV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    job_id: jobId,
    type,
    time: formatBakuTime(),
    date: formatBakuDate(),
    created_at: new Date().toISOString(),
    supplier_name: cleanText(payload.supplier_name || payload.supplier, ''),
    phone: normalizePhone(payload.phone || ''),
    message: cleanText(payload.message || payload.text || payload.error || '', '')
  };
  tr.events.unshift(entry);
  if (tr.events.length > 150) tr.events = tr.events.slice(0, 150);
  return entry;
}

function getJobId(job) {
  return job.job_id || job.id;
}

function findJob(jobId) {
  return state.jobs.find((j) => getJobId(j) === jobId) || null;
}

function ensureJob(jobId, extra = {}) {
  let job = findJob(jobId);
  if (!job) {
    job = {
      id: jobId,
      job_id: jobId,
      file_name: extra.file_name || 'materials.xlsx',
      fileName: extra.file_name || 'materials.xlsx',
      category: extra.category || 'auto',
      region: extra.region || 'Bakı',
      status: 'active',
      created_at: new Date().toISOString()
    };
    state.jobs.unshift(job);
  }
  ensureJobTracker(jobId);
  return job;
}

loadStateFromDisk();

/* ---------------- Routes: state & jobs ---------------- */
app.get('/api/state', (req, res) => {
  const jobStats = {};
  for (const j of state.jobs) {
    const jid = getJobId(j);
    jobStats[jid] = computeJobStats(jid);
  }
  for (const jid of Object.keys(state.jobEvents || {})) {
    if (!jobStats[jid]) jobStats[jid] = computeJobStats(jid);
  }
  res.json({
    ...state,
    jobStats
  });
});

app.get('/api/jobs/status', (req, res) => {
  const requestedJobId = cleanText(req.query.job_id, '');
  let targetJob = null;

  if (requestedJobId) {
    targetJob = findJob(requestedJobId);
  } else {
    targetJob = state.jobs.find((j) => j.status === 'active') || state.jobs[0] || null;
  }

  if (!targetJob) {
    return res.json({ status: 'active', job_id: null });
  }

  return res.json({
    status: targetJob.status === 'stopped' ? 'stopped' : 'active',
    job_id: getJobId(targetJob),
    file_name: targetJob.file_name || targetJob.fileName || ''
  });
});

app.get('/api/jobs/:jobId/stats', (req, res) => {
  const jobId = cleanText(req.params.jobId, '');
  if (!jobId) return res.status(400).json({ ok: false, error: 'job_id tələb olunur' });
  ensureJob(jobId);
  return res.json({ ok: true, stats: computeJobStats(jobId) });
});

app.post('/api/jobs/:jobId/events', (req, res) => {
  const jobId = cleanText(req.params.jobId, '');
  if (!jobId) return res.status(400).json({ ok: false, error: 'job_id tələb olunur' });

  const body = req.body || {};
  const type = cleanText(body.type || body.event || body.event_type, '').toLowerCase();
  const phone = normalizePhone(body.phone || body.wa_phone || body.sender || '');
  const supplierName = cleanText(body.supplier_name || body.supplier || body.name, '');
  const count = Math.max(1, parseInt(body.count || 1, 10) || 1);
  const messageText = cleanText(body.message || body.text || body.reply || body.error || '', '');

  if (!type) {
    return res.status(400).json({ ok: false, error: 'Hadisə tipi (type) göndərilməlidir' });
  }

  const job = ensureJob(jobId, {
    file_name: cleanText(body.file_name || body.fileName, '') || undefined
  });
  const tr = ensureJobTracker(jobId);

  if (type === 'suppliers_found' || type === 'supplier_found') {
    const suppliersArr = Array.isArray(body.suppliers) ? body.suppliers : [];
    if (suppliersArr.length > 0) {
      for (const item of suppliersArr) {
        upsertSupplierRecord(tr, {
          phone: item.phone,
          supplier_name: item.supplier_name || item.supplier || item.name,
          status: 'found',
          note: messageText
        });
      }
      tr.suppliers_found = Math.max(tr.suppliers_found, Object.keys(tr.suppliers).length);
    } else if (phone || supplierName) {
      upsertSupplierRecord(tr, {
        phone,
        supplier_name: supplierName,
        status: 'found',
        note: messageText
      });
      tr.suppliers_found = Math.max(tr.suppliers_found, Object.keys(tr.suppliers).length);
    } else {
      tr.suppliers_found += count;
    }
    addJobEvent(jobId, 'suppliers_found', {
      phone,
      supplier_name: supplierName || `${count} satıcı`,
      message: messageText || `Satıcı tapıldı (${jobId})`
    });
    addLog('info', `[${jobId}] Satıcı məlumatı yeniləndi: ${supplierName || phone || count}`);
  } else if (type === 'message_sent' || type === 'sent') {
    tr.messages_sent += count;
    const sup = upsertSupplierRecord(tr, {
      phone,
      supplier_name: supplierName,
      status: 'waiting_reply',
      note: messageText
    });
    sup.messages_sent = Number(sup.messages_sent || 0) + count;
    addJobEvent(jobId, 'message_sent', {
      phone,
      supplier_name: sup.supplier_name,
      message: messageText || 'WhatsApp sorğusu göndərildi'
    });
    addLog('sent', `[${jobId}] Mesaj göndərildi → ${sup.supplier_name} (${phone || 'nömrəsiz'})`);
  } else if (type === 'reply_received' || type === 'replied') {
    tr.replies_received += count;
    const sup = upsertSupplierRecord(tr, {
      phone,
      supplier_name: supplierName,
      status: 'replied',
      note: messageText
    });
    sup.replies_received = Number(sup.replies_received || 0) + count;
    addJobEvent(jobId, 'reply_received', {
      phone,
      supplier_name: sup.supplier_name,
      message: messageText || 'Satıcı cavab verdi'
    });
    addLog('quote', `[${jobId}] Cavab alındı ← ${sup.supplier_name} (${phone || 'nömrəsiz'})`);
  } else if (type === 'send_failed' || type === 'error' || type === 'failed') {
    tr.send_errors += count;
    const sup = upsertSupplierRecord(tr, {
      phone,
      supplier_name: supplierName,
      status: 'error',
      error: messageText || 'Göndərilmə xətası',
      note: messageText
    });
    sup.errors_count = Number(sup.errors_count || 0) + count;
    addJobEvent(jobId, 'send_failed', {
      phone,
      supplier_name: sup.supplier_name,
      message: messageText || 'Mesaj göndərilmədi'
    });
    addLog('stop', `[${jobId}] Göndərilmə xətası: ${sup.supplier_name} (${messageText || 'xəta'})`);
  } else {
    upsertSupplierRecord(tr, {
      phone,
      supplier_name: supplierName,
      note: messageText
    });
    addJobEvent(jobId, type, {
      phone,
      supplier_name: supplierName,
      message: messageText
    });
    addLog('info', `[${jobId}] Hadisə (${type}): ${supplierName || phone || ''}`);
  }

  saveStateToDisk();
  return res.json({
    ok: true,
    job_id: jobId,
    job_status: job.status,
    stats: computeJobStats(jobId)
  });
});

app.post('/api/jobs', (req, res) => {
  const body = req.body || {};
  const rawJobId = cleanText(body.job_id || body.id, '');
  const jobId = rawJobId || `JOB-${Date.now()}`;
  const fileName = cleanText(body.file_name || body.fileName, 'materials.xlsx');
  const category = cleanText(body.category, 'auto');
  const region = cleanText(body.region, 'Bakı');
  const status = body.status === 'stopped' ? 'stopped' : 'active';

  const existing = findJob(jobId);
  if (existing) {
    existing.file_name = fileName;
    existing.fileName = fileName;
    existing.category = category;
    existing.region = region;
    existing.status = status;
    ensureJobTracker(jobId);
    saveStateToDisk();
    return res.json({ ok: true, job: existing, stats: computeJobStats(jobId) });
  }

  const job = ensureJob(jobId, { file_name: fileName, category, region });
  job.status = status;
  addJobEvent(jobId, 'job_created', { message: `Yeni Excel işi yaradıldı: ${fileName}` });
  addLog('sent', `Yeni Excel işi yaradıldı: ${jobId} (${fileName})`);
  saveStateToDisk();
  return res.json({ ok: true, job, stats: computeJobStats(jobId) });
});

app.post('/api/jobs/:jobId/stop', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });

  job.status = 'stopped';
  addJobEvent(getJobId(job), 'job_stopped', { message: 'İş dayandırıldı' });
  addLog('stop', `${getJobId(job)} (${job.file_name || job.fileName}) dayandırıldı. Yeni yazanlara "Çox sağ ol, ehtiyac olmadı." gedəcək.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.post('/api/jobs/:jobId/resume', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });

  job.status = 'active';
  addJobEvent(getJobId(job), 'job_resumed', { message: 'İş yenidən aktiv edildi' });
  addLog('sent', `${getJobId(job)} (${job.file_name || job.fileName}) yenidən aktiv edildi.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.delete('/api/jobs/:jobId', (req, res) => {
  const jobId = req.params.jobId;
  const before = state.jobs.length;

  state.jobs = state.jobs.filter((j) => getJobId(j) !== jobId);
  state.quotes = state.quotes.filter((q) => (q.job_id || q.jobId) !== jobId);
  if (state.jobEvents && state.jobEvents[jobId]) {
    delete state.jobEvents[jobId];
  }

  if (state.jobs.length === before) {
    return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  }

  addLog('info', `${jobId} işi, ona bağlı təkliflər və statistikalar bazadan silindi.`);
  saveStateToDisk();
  return res.json({ ok: true, deleted_job_id: jobId, state });
});

/* ---------------- Routes: quotes ---------------- */
app.post('/api/quotes', (req, res) => {
  const body = req.body || {};
  const incoming = Array.isArray(body.quotes) ? body.quotes : Array.isArray(body) ? body : [body];
  const created = [];

  for (const item of incoming) {
    const material = cleanText(item.material, '');
    if (!material) continue;

    const jobId =
      cleanText(item.job_id || item.jobId || body.job_id, '') ||
      getJobId(state.jobs.find((j) => j.status === 'active') || state.jobs[0] || {}) ||
      'JOB-MANUAL';

    const job = ensureJob(jobId);
    const supplierName = cleanText(item.supplier_name || item.supplier, 'Satıcı');
    const phone = normalizePhone(item.phone || '');
    const supplierKey = (phone || supplierName).toLowerCase();
    const source = cleanText(item.source, 'supplier');
    const qty = parseNumber(item.qty ?? item.quantity, 1) || 1;
    const price = Math.max(0, parseNumber(item.price ?? item.unit_price ?? item.unitPrice, 0));

    const dupKey = [jobId, supplierKey, material.toLowerCase(), String(qty), String(price)].join('|');
    const isDuplicate = state.quotes.some((q) => {
      const k = [
        q.job_id || q.jobId,
        (q.phone || q.supplier_name || '').toLowerCase(),
        String(q.material || '').toLowerCase(),
        String(q.qty),
        String(q.price)
      ].join('|');
      return k === dupKey && (q.source || 'supplier') === source;
    });
    if (isDuplicate) continue;

    const sameSupplierInJob = state.quotes.filter(
      (q) => (q.job_id || q.jobId) === jobId && (q.phone || q.supplier_name || '').toLowerCase() === supplierKey
    ).length;
    const itemNo = parseNumber(item.item_no ?? item.itemNo, sameSupplierInJob + 1);

    const quoteObj = {
      id: `Q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      job_id: jobId,
      jobId,
      item_no: itemNo,
      source,
      category: normalizeCategoryServer(item.category || job.category),
      material,
      unit: cleanText(item.unit, 'ədəd'),
      qty,
      supplier_name: supplierName,
      supplier: supplierName,
      phone,
      price,
      terms: cleanText(item.terms || item.payment, '—'),
      delivery: cleanText(item.delivery, '—'),
      date: cleanText(item.date, formatBakuDate()),
      discount_total_percent: Math.min(100, Math.max(0, parseNumber(item.discount_total_percent ?? item.discount, 0))),
      selected: false,
      created_at: new Date().toISOString()
    };

    state.quotes.push(quoteObj);
    created.push(quoteObj);

    if (source !== 'request') {
      const tr = ensureJobTracker(jobId);
      const sup = upsertSupplierRecord(tr, {
        phone,
        supplier_name: supplierName,
        status: 'replied',
        note: `${material} (${price} AZN)`
      });
      sup.replies_received = Math.max(Number(sup.replies_received || 0), 1);
      tr.replies_received = Math.max(
        tr.replies_received,
        Object.values(tr.suppliers).filter((s) => s.replies_received > 0 || s.status === 'replied').length
      );
      addJobEvent(jobId, 'quote_received', {
        phone,
        supplier_name: supplierName,
        message: `${material} — ${price} AZN`
      });
    }
  }

  if (!created.length) {
    return res.status(400).json({ ok: false, error: 'Keçərli və ya təkrarlanmayan təklif məlumatı gəlmədi' });
  }

  addLog('quote', `${created.length} sətir təklif qeydə alındı (${created[0].supplier_name}, ${created[0].job_id}).`);
  saveStateToDisk();
  return res.json({ ok: true, count: created.length, quote: created[0], quotes: created });
});

app.post('/api/quotes/:quoteId/select', (req, res) => {
  const target = state.quotes.find((q) => q.id === req.params.quoteId);
  if (!target) return res.status(404).json({ ok: false, error: 'Təklif tapılmadı' });

  const nextSelected = !target.selected;
  const jobId = target.job_id || target.jobId;
  const mat = String(target.material || '').toLowerCase();

  state.quotes.forEach((q) => {
    if ((q.job_id || q.jobId) === jobId && String(q.material || '').toLowerCase() === mat) {
      q.selected = false;
    }
  });

  target.selected = nextSelected;
  addLog(
    'info',
    nextSelected
      ? `Qalib təklif seçildi: ${target.material} → ${target.supplier_name} (${Number(target.price).toFixed(2)} AZN)`
      : `Qalib seçimi ləğv edildi: ${target.material}`
  );

  saveStateToDisk();
  return res.json({ ok: true, quote: target });
});

/* ---------------- Route: supplier summary ---------------- */
app.get('/api/suppliers/summary', (req, res) => {
  const jobFilter = cleanText(req.query.job_id, '');
  const map = new Map();

  for (const q of state.quotes) {
    if ((q.source || 'supplier') === 'request') continue;

    const jobId = q.job_id || q.jobId;
    if (jobFilter && jobId !== jobFilter) continue;

    const supplierKey = (q.phone || q.supplier_name || q.supplier || '').toLowerCase();
    const key = `${supplierKey}|${jobId}`;

    if (!map.has(key)) {
      map.set(key, {
        key,
        supplier_name: q.supplier_name || q.supplier || 'Satıcı',
        phone: q.phone || '',
        job_id: jobId,
        category: q.category || 'Tikinti',
        payment: q.terms || '—',
        delivery: q.delivery || '—',
        date: q.date || '',
        items_count: 0,
        subtotal: 0,
        discount_percent: 0,
        min_unit_price: Infinity,
        lines: []
      });
    }

    const s = map.get(key);
    const lineTotal = Number(((q.price || 0) * (q.qty || 1)).toFixed(2));
    s.items_count += 1;
    s.subtotal += lineTotal;
    if (q.discount_total_percent) s.discount_percent = q.discount_total_percent;
    s.min_unit_price = Math.min(s.min_unit_price, q.price || 0);
    s.lines.push({
      id: q.id,
      item_no: q.item_no,
      material: q.material,
      unit: q.unit,
      qty: q.qty,
      unit_price: q.price,
      line_total: lineTotal,
      selected: Boolean(q.selected)
    });
  }

  const suppliers = [...map.values()].map((s) => {
    const subtotal = Number(s.subtotal.toFixed(2));
    const total = Number((subtotal * (1 - s.discount_percent / 100)).toFixed(2));
    return {
      ...s,
      subtotal,
      total,
      min_unit_price: s.min_unit_price === Infinity ? 0 : s.min_unit_price,
      lines: s.lines.sort((a, b) => (a.item_no || 0) - (b.item_no || 0))
    };
  });

  res.json({ ok: true, suppliers });
});

/* ---------------- Fallback ---------------- */
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`PROCURE AI server running on port ${PORT}`);
});
