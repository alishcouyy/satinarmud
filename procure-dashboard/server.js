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

const sessions = new Map(); // token -> { expiresAt }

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
  // Max-Age yoxdur: cookie brauzer sessiyasında qalır, bitmə vaxtına server qərar verir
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

// extend = true olduqda sessiya yenidən SESSION_TTL_MS qədər uzanır
function touchSession(req, extend = true) {
  const token = getValidSession(req);
  if (token && extend) sessions.get(token).expiresAt = Date.now() + SESSION_TTL_MS;
  return token;
}

const LOGIN_PAGE = `<!DOCTYPE html>
<html lang="az">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SATINARMUD — Giriş</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <script>
    tailwind.config = {
      theme: {
        extend: {
          fontFamily: { sans: ['Manrope', 'sans-serif'] },
          colors: { brand: { DEFAULT: '#16A36A', dark: '#0E8A59', soft: '#E7F7EF' } }
        }
      }
    };
  </script>
  <style>
    body {
      background:
        radial-gradient(circle at 15% 10%, rgba(22,163,106,0.14) 0%, transparent 45%),
        radial-gradient(circle at 90% 95%, rgba(22,163,106,0.10) 0%, transparent 40%),
        #F6F8F7;
      min-height: 100vh;
    }
    .card { background: #fff; border: 1px solid #E4E9E6; box-shadow: 0 16px 40px rgba(16,24,40,.08); }
    .input {
      background: #fff; border: 1px solid #D0D5DD; color: #101828;
    }
    .input:focus { outline: none; border-color: #16A36A; box-shadow: 0 0 0 3px rgba(22,163,106,.15); }
  </style>
</head>
<body class="font-sans antialiased text-slate-900 flex items-center justify-center p-4">
  <div class="card rounded-3xl p-8 w-full max-w-sm space-y-6">
    <div class="text-center space-y-3">
      <svg width="64" height="64" viewBox="0 0 64 64" class="mx-auto" aria-hidden="true">
        <defs>
          <linearGradient id="gHex" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#2BD08E"/>
            <stop offset="1" stop-color="#0E8A59"/>
          </linearGradient>
        </defs>
        <polygon points="32,3 58,17.5 58,46.5 32,61 6,46.5 6,17.5" fill="url(#gHex)"/>
        <path d="M42 22 C42 18 22 16 22 26 C22 32 42 30 42 40 C42 50 22 48 22 42" fill="none" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round"/>
      </svg>
      <div>
        <h1 class="text-xl font-extrabold tracking-tight">SATINAR<span class="text-brand">MUD</span></h1>
        <p class="text-xs text-slate-500 mt-1">Satınalma və təklif müqayisə paneli</p>
      </div>
    </div>

    <form method="POST" action="/login" class="space-y-4">
      <div>
        <label class="block text-xs font-semibold text-slate-600 mb-1.5">İstifadəçi adı</label>
        <input name="username" required autocomplete="username" placeholder="istifadəçi adı"
          class="input w-full rounded-xl px-4 py-2.5 text-sm transition" />
      </div>
      <div>
        <label class="block text-xs font-semibold text-slate-600 mb-1.5">Parol</label>
        <input name="password" type="password" required autocomplete="current-password" placeholder="••••••••"
          class="input w-full rounded-xl px-4 py-2.5 text-sm transition" />
      </div>

      ERROR_PLACEHOLDER

      <button type="submit"
        class="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-dark text-white text-sm font-bold shadow-md shadow-brand/25 transition">
        Daxil ol
      </button>
    </form>

    <p class="text-center text-[11px] text-slate-400">Təhlükəsiz giriş</p>
  </div>
</body>
</html>`;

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

  // n8n və digər servis sorğuları: x-api-key ilə
  const key = req.headers['x-api-key'];
  if (API_KEY && key && safeEqual(key, API_KEY)) return next();

  // Brauzer sessiyası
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

// İstifadəçi hərəkəti zamanı çağırılır (x-poll header-i olmadan), sessiyanı uzadır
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

/* ---------------- State ---------------- */

let state = { jobs: [], quotes: [], logs: [] };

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
        logs: Array.isArray(raw.logs) ? raw.logs : []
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

function getJobId(job) {
  return job.job_id || job.id;
}

function normalizeJobStatus(value) {
  if (value === 'stopped') return 'stopped';
  if (value === 'search_stopped') return 'search_stopped';
  return 'active';
}

function findJob(jobId) {
  return state.jobs.find((j) => getJobId(j) === jobId) || null;
}

function ensureJobTracking(job) {
  if (!Array.isArray(job.suppliers)) job.suppliers = [];
  if (!Array.isArray(job.events)) job.events = [];
  return job;
}

function getJobStats(job) {
  ensureJobTracking(job);
  const suppliers = job.suppliers;
  const found = suppliers.length;
  const sent = suppliers.filter((s) => ['sent', 'replied'].includes(s.status)).length;
  const replied = suppliers.filter((s) => s.status === 'replied').length;
  const failed = suppliers.filter((s) => s.status === 'failed').length;
  const skipped = suppliers.filter((s) => s.status === 'skipped').length;
  const waiting = Math.max(0, sent - replied);
  const completed = replied + failed + skipped;
  const progress = found ? Math.min(100, Math.round((completed / found) * 100)) : 0;
  return { found, sent, replied, waiting, failed, skipped, progress };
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
      suppliers: [],
      events: [],
      created_at: new Date().toISOString()
    };
    state.jobs.unshift(job);
  }
  return ensureJobTracking(job);
}

loadStateFromDisk();
state.jobs.forEach(ensureJobTracking);

/* ---------------- Routes: state & jobs ---------------- */

app.get('/api/state', (req, res) => {
  const jobs = state.jobs.map((job) => ({
    ...job,
    stats: getJobStats(job)
  }));
  res.json({ ...state, jobs });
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
    status: normalizeJobStatus(targetJob.status),
    job_id: getJobId(targetJob),
    file_name: targetJob.file_name || targetJob.fileName || ''
  });
});

app.post('/api/jobs', (req, res) => {
  const body = req.body || {};
  const rawJobId = cleanText(body.job_id || body.id, '');
  const jobId = rawJobId || `JOB-${Date.now()}`;
  const fileName = cleanText(body.file_name || body.fileName, 'materials.xlsx');
  const category = cleanText(body.category, 'auto');
  const region = cleanText(body.region, 'Bakı');
  const status = normalizeJobStatus(body.status);

  const existing = findJob(jobId);
  if (existing) {
    existing.file_name = fileName;
    existing.fileName = fileName;
    existing.category = category;
    existing.region = region;
    existing.status = status;
    saveStateToDisk();
    return res.json({ ok: true, job: existing });
  }

  const job = ensureJob(jobId, { file_name: fileName, category, region });
  job.status = status;
  addLog('sent', `Yeni Excel işi yaradıldı: ${jobId} (${fileName})`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});


/* ----------- Per-job detail & supplier tracking ----------- */

app.get('/api/jobs/:jobId/detail', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  ensureJobTracking(job);
  const quotes = state.quotes.filter((q) => (q.job_id || q.jobId) === req.params.jobId);
  const logs = job.events.slice(-100).reverse();
  return res.json({
    ok: true,
    job: { ...job, stats: getJobStats(job) },
    stats: getJobStats(job),
    suppliers: job.suppliers,
    quotes,
    events: logs
  });
});

/*
 * n8n calls this endpoint after finding a supplier, successfully sending a
 * WhatsApp message, receiving a reply, or failing to send.
 *
 * POST /api/jobs/:jobId/events
 * { "events": [{ "type": "supplier_found|message_sent|reply_received|send_failed|supplier_skipped",
 *                "phone": "994XXXXXXXXX", "supplier_name": "..." }] }
 */
app.post('/api/jobs/:jobId/events', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  ensureJobTracking(job);

  const incoming = Array.isArray(req.body?.events)
    ? req.body.events
    : [req.body || {}];

  const allowed = new Set([
    'supplier_found', 'message_sent', 'reply_received', 'send_failed', 'supplier_skipped'
  ]);
  const accepted = [];

  for (const raw of incoming) {
    const type = cleanText(raw.type, '');
    const phone = cleanText(raw.phone, '').replace(/[^\d]/g, '');
    if (!allowed.has(type) || !phone) continue;

    const category = cleanText(raw.category, '');
    let supplier = job.suppliers.find((s) => s.phone === phone && String(s.category || '') === category);
    const now = new Date().toISOString();
    const supplierName = cleanText(raw.supplier_name || raw.name, 'Satıcı');

    if (!supplier) {
      supplier = {
        phone,
        supplier_name: supplierName,
        category,
        status: 'found',
        discovered_at: now,
        sent_at: null,
        replied_at: null,
        message_count: 0,
        last_message: '',
        error: ''
      };
      job.suppliers.push(supplier);
    } else if (supplierName !== 'Satıcı') {
      supplier.supplier_name = supplierName;
    }

    if (type === 'supplier_found') {
      // Discovery is idempotent: repeated search results do not inflate counts.
      supplier.last_seen_at = now;
    } else if (type === 'message_sent') {
      supplier.status = 'sent';
      supplier.sent_at = now;
      supplier.message_count = Number(supplier.message_count || 0) + 1;
      supplier.error = '';
    } else if (type === 'reply_received') {
      supplier.status = 'replied';
      supplier.replied_at = now;
      supplier.last_message = cleanText(raw.message || raw.text, '');
    } else if (type === 'send_failed') {
      supplier.status = 'failed';
      supplier.error = cleanText(raw.error || raw.message, 'Göndərilmə xətası');
    } else if (type === 'supplier_skipped') {
      supplier.status = 'skipped';
      supplier.error = cleanText(raw.reason || raw.message, 'Buraxıldı');
    }

    const event = {
      id: `E-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type,
      phone,
      supplier_name: supplier.supplier_name,
      category,
      message: cleanText(raw.message || raw.text || raw.error || raw.reason, ''),
      time: formatBakuTime(),
      created_at: now
    };
    job.events.push(event);
    if (job.events.length > 1000) job.events = job.events.slice(-1000);
    accepted.push(event);
  }

  if (!accepted.length) {
    return res.status(400).json({ ok: false, error: 'Düzgün event və telefon məlumatı göndərilməyib' });
  }

  addLog('info', `${getJobId(job)}: ${accepted.length} təchizatçı hadisəsi qeydə alındı.`);
  saveStateToDisk();
  return res.json({
    ok: true,
    accepted: accepted.length,
    stats: getJobStats(job),
    suppliers: job.suppliers
  });
});

/*
 * Yalnız axtarışı dayandırır: yeni satıcılara mesaj getmir,
 * amma artıq yazılmış satıcıların cavabları qəbul olunur və bazaya yazılır.
 * n8n /api/jobs/status cavabında status = "search_stopped" görür.
 */
app.post('/api/jobs/:jobId/stop-search', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });

  job.status = 'search_stopped';
  addLog('info', `${getJobId(job)} (${job.file_name || job.fileName}) üzrə axtarış dayandırıldı. Yeni satıcıya mesaj getməyəcək, gələn cavablar qeyd olunacaq.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.post('/api/jobs/:jobId/stop', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });

  job.status = 'stopped';
  addLog('stop', `${getJobId(job)} (${job.file_name || job.fileName}) dayandırıldı. Yeni yazanlara "Çox sağ ol, ehtiyac olmadı." gedəcək.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.post('/api/jobs/:jobId/resume', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });

  job.status = 'active';
  addLog('sent', `${getJobId(job)} (${job.file_name || job.fileName}) yenidən aktiv edildi.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.delete('/api/jobs/:jobId', (req, res) => {
  const jobId = req.params.jobId;
  const before = state.jobs.length;

  state.jobs = state.jobs.filter((j) => getJobId(j) !== jobId);
  state.quotes = state.quotes.filter((q) => (q.job_id || q.jobId) !== jobId);

  if (state.jobs.length === before) {
    return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  }

  addLog('info', `${jobId} işi və ona bağlı təkliflər bazadan silindi.`);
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

    const jobId = cleanText(item.job_id || item.jobId || body.job_id, '') ||
      getJobId(state.jobs.find((j) => j.status === 'active') || state.jobs[0] || {}) ||
      'JOB-MANUAL';

    const job = ensureJob(jobId);
    const supplierName = cleanText(item.supplier_name || item.supplier, 'Satıcı');
    const phone = cleanText(item.phone, '');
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
