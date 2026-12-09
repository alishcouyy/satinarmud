const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const HTML_FILE = fs.existsSync(path.join(__dirname, 'public', 'index.html'))
  ? path.join(__dirname, 'public', 'index.html')
  : path.join(__dirname, 'index.html');

const APP_USER = process.env.APP_USER || 'admin';
const APP_PASS = process.env.APP_PASS || '12345';
const COOKIE_NAME = 'satinalmud_sid';
// n8n üçün ayrıca API açarı. Railway Variables bölməsində N8N_API_KEY təyin edilməlidir.
const N8N_API_KEY = cleanEnv(process.env.N8N_API_KEY || '');

function cleanEnv(value) { return String(value || '').trim(); }

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true }));
if (fs.existsSync(path.join(__dirname, 'public'))) {
  app.use(express.static(path.join(__dirname, 'public')));
}
app.use(express.static(__dirname));

function cleanText(v, fallback = '') {
  if (v === undefined || v === null) return fallback;
  return String(v).trim();
}

function parseNum(v, fallback = 0) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  const n = parseFloat(
    String(v ?? '')
      .replace(/\s+/g, '')
      .replace(',', '.')
      .replace(/[^\d.-]/g, '')
  );
  return Number.isFinite(n) ? n : fallback;
}

function nowTimeAz() {
  return new Date().toLocaleTimeString('az-AZ', {
    timeZone: 'Asia/Baku',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function createDefaultState() {
  return {
    settings: {
      session_minutes: 20
    },
    jobs: [],
    quotes: [],
    logs: [],
    jobEvents: {},
    jobSuppliers: {}
  };
}

function loadState() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const def = createDefaultState();
      fs.writeFileSync(DATA_FILE, JSON.stringify(def, null, 2), 'utf8');
      return def;
    }
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    const def = createDefaultState();
    return {
      settings: { ...def.settings, ...(raw.settings || {}) },
      jobs: Array.isArray(raw.jobs) ? raw.jobs : [],
      quotes: Array.isArray(raw.quotes) ? raw.quotes : [],
      logs: Array.isArray(raw.logs) ? raw.logs : [],
      jobEvents: raw.jobEvents && typeof raw.jobEvents === 'object' ? raw.jobEvents : {},
      jobSuppliers: raw.jobSuppliers && typeof raw.jobSuppliers === 'object' ? raw.jobSuppliers : {}
    };
  } catch (err) {
    console.error('Data load error:', err.message);
    return createDefaultState();
  }
}

let state = loadState();

function saveState() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('Data save error:', err.message);
  }
}

function addLog(type, message) {
  state.logs.unshift({
    id: 'LOG-' + crypto.randomBytes(4).toString('hex'),
    time: nowTimeAz(),
    type,
    message
  });
  if (state.logs.length > 200) {
    state.logs = state.logs.slice(0, 200);
  }
}

/* ---------------- Session & Auth ---------------- */
const sessions = new Map();

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function isHttpsRequest(req) {
  return req.secure || cleanText(req.headers['x-forwarded-proto']).toLowerCase() === 'https';
}

function createSession(req, res) {
  const sid = crypto.randomBytes(24).toString('hex');
  const minutes = Number(state.settings?.session_minutes) || 20;
  const expiresAt = Date.now() + minutes * 60 * 1000;
  sessions.set(sid, { user: APP_USER, expiresAt });

  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${minutes * 60}${securePart}`
  );
}

function getActiveSession(req) {
  const cookies = parseCookies(req);
  const sid = cookies[COOKIE_NAME];
  if (!sid) return null;
  const sess = sessions.get(sid);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    sessions.delete(sid);
    return null;
  }
  const minutes = Number(state.settings?.session_minutes) || 20;
  sess.expiresAt = Date.now() + minutes * 60 * 1000;
  return sess;
}

function requireAuth(req, res, next) {
  const suppliedKey = cleanText(req.headers['x-api-key']);
  if (N8N_API_KEY && suppliedKey && suppliedKey.length === N8N_API_KEY.length) {
    const a = Buffer.from(suppliedKey);
    const b = Buffer.from(N8N_API_KEY);
    if (crypto.timingSafeEqual(a, b)) return next();
  }
  const sess = getActiveSession(req);
  if (sess) {
    req.session = sess;
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  return res.redirect('/login');
}

app.get('/login', (req, res) => {
  if (getActiveSession(req)) return res.redirect('/');
  const errMsg = cleanText(req.query.err);
  res.send(`<!DOCTYPE html>
<html lang="az">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SATINARMUD — Giriş</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-slate-100 flex items-center justify-center p-4">
  <form method="POST" action="/login" class="bg-white border border-slate-200 rounded-2xl p-6 w-full max-w-sm shadow-sm space-y-4">
    <h1 class="text-xl font-extrabold text-slate-900">SATINAR<span class="text-emerald-600">MUD</span> Giriş</h1>
    ${errMsg ? `<div class="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">${errMsg}</div>` : ''}
    <div>
      <label class="block text-xs font-semibold text-slate-600 mb-1">İstifadəçi adı</label>
      <input name="username" type="text" required class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
    </div>
    <div>
      <label class="block text-xs font-semibold text-slate-600 mb-1">Şifrə</label>
      <input name="password" type="password" required class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
    </div>
    <button type="submit" class="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 text-sm">Daxil ol</button>
  </form>
</body>
</html>`);
});

app.post('/login', (req, res) => {
  const username = cleanText(req.body?.username);
  const password = cleanText(req.body?.password);
  if (username === APP_USER && password === APP_PASS) {
    createSession(req, res);
    return res.redirect('/');
  }
  return res.redirect('/login?err=' + encodeURIComponent('İstifadəçi adı və ya şifrə yanlışdır.'));
});

app.post('/logout', (req, res) => {
  const cookies = parseCookies(req);
  const sid = cookies[COOKIE_NAME];
  if (sid) sessions.delete(sid);
  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${securePart}`);
  return res.redirect('/login');
});

/* ---------------- Job & Stats Helpers ---------------- */
function getJobId(job) {
  return cleanText(job?.job_id || job?.id, '');
}

function findJob(jobId) {
  const target = cleanText(jobId, '');
  return state.jobs.find((j) => getJobId(j) === target) || null;
}

function ensureJobExists(jobId, meta = {}) {
  const jid = cleanText(jobId, 'JOB-MANUAL');
  let job = findJob(jid);
  if (!job) {
    job = {
      id: jid,
      job_id: jid,
      file_name: cleanText(meta.file_name || meta.fileName, `${jid}.xlsx`),
      fileName: cleanText(meta.file_name || meta.fileName, `${jid}.xlsx`),
      category: cleanText(meta.category, 'Tikinti'),
      region: cleanText(meta.region, 'Bakı'),
      status: 'active',
      created_at: new Date().toISOString()
    };
    state.jobs.unshift(job);
  }
  if (!state.jobSuppliers[jid]) state.jobSuppliers[jid] = {};
  if (!state.jobEvents[jid]) state.jobEvents[jid] = [];
  return job;
}

function computeJobStats(jobId) {
  const jid = cleanText(jobId, '');
  const suppliersMap = state.jobSuppliers?.[jid] || {};
  const suppliers = Object.values(suppliersMap);
  const events = Array.isArray(state.jobEvents?.[jid]) ? state.jobEvents[jid] : [];

  let suppliers_found = suppliers.length;
  let messages_sent = 0;
  let replies_received = 0;
  let awaiting_reply = 0;
  let send_errors = 0;

  for (const s of suppliers) {
    messages_sent += Number(s.messages_sent || 0);
    const rep = Number(s.replies_received || 0);
    replies_received += rep;
    const err = Number(s.errors_count || 0);
    send_errors += err;

    if (s.status === 'failed' || s.status === 'error') {
      if (err === 0) send_errors += 1;
    } else if (s.status === 'replied' || rep > 0) {
      // Cavab verib
    } else if (s.status === 'sent' || s.status === 'waiting_reply' || Number(s.messages_sent || 0) > 0) {
      awaiting_reply += 1;
    }
  }

  return {
    suppliers_found,
    messages_sent,
    replies_received,
    awaiting_reply,
    send_errors,
    suppliers,
    events
  };
}

function buildJobCardStats(jobId) {
  const s = computeJobStats(jobId);
  const total = Math.max(s.suppliers_found || 0, s.messages_sent || 0, 1);
  const done = (s.replies_received || 0) + (s.send_errors || 0);
  const progress = Math.min(100, Math.round((done / total) * 100));

  return {
    found: s.suppliers_found || 0,
    sent: s.messages_sent || 0,
    replied: s.replies_received || 0,
    waiting: s.awaiting_reply || 0,
    failed: s.send_errors || 0,
    progress
  };
}

/* ---------------- Protected API Routes ---------------- */
app.use('/api', requireAuth);

// n8n sorğunu başladanda dashboard-da job yaradır.
app.post('/api/jobs', (req, res) => {
  const jid = cleanText(req.body?.job_id || req.body?.id, '');
  if (!jid) return res.status(400).json({ ok: false, error: 'job_id tələb olunur' });
  const job = ensureJobExists(jid, req.body || {});
  job.file_name = cleanText(req.body?.file_name || req.body?.fileName, job.file_name);
  job.fileName = job.file_name;
  job.category = cleanText(req.body?.category, job.category || 'Avtomatik');
  job.region = cleanText(req.body?.region, job.region || 'Bakı');
  job.status = cleanText(req.body?.status, job.status || 'active');
  saveState();
  return res.json({ ok: true, job });
});

// n8n hər satıcıya göndərişdən əvvəl job-un dayandırılıb-dayandırılmadığını yoxlayır.
app.get('/api/jobs/status', (req, res) => {
  const jid = cleanText(req.query?.job_id, '');
  if (!jid) return res.status(400).json({ ok: false, error: 'job_id tələb olunur' });
  const job = findJob(jid);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı', active: false, status: 'missing' });
  return res.json({ ok: true, job_id: jid, status: job.status || 'active', active: (job.status || 'active') === 'active' });
});

app.get('/api/settings', (req, res) => {
  res.json({
    ok: true,
    session_minutes: Number(state.settings?.session_minutes) || 20
  });
});

app.post('/api/settings', (req, res) => {
  const minutes = parseInt(req.body?.session_minutes, 10);
  if (!minutes || minutes < 1 || minutes > 1440) {
    return res.status(400).json({ ok: false, error: 'Müddət 1..1440 aralığında olmalıdır' });
  }
  state.settings.session_minutes = minutes;
  saveState();
  res.json({ ok: true, session_minutes: minutes });
});

app.post('/api/ping', (req, res) => {
  res.json({ ok: true, ts: Date.now() });
});

app.get('/api/state', (req, res) => {
  const jobStats = {};
  const jobsWithStats = state.jobs.map((j) => {
    const jid = getJobId(j);
    jobStats[jid] = computeJobStats(jid);
    return {
      ...j,
      stats: buildJobCardStats(jid)
    };
  });

  for (const jid of Object.keys(state.jobEvents || {})) {
    if (!jobStats[jid]) jobStats[jid] = computeJobStats(jid);
  }

  res.json({
    ...state,
    jobs: jobsWithStats,
    jobStats
  });
});

app.get('/api/jobs/:jobId/detail', (req, res) => {
  const jobId = cleanText(req.params.jobId, '');
  if (!jobId) {
    return res.status(400).json({ ok: false, error: 'job_id tələb olunur' });
  }

  const job = findJob(jobId);
  if (!job) {
    return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  }

  const rawStats = computeJobStats(jobId);
  const cardStats = buildJobCardStats(jobId);

  return res.json({
    ok: true,
    job,
    stats: {
      ...cardStats,
      suppliers_found: rawStats.suppliers_found,
      messages_sent: rawStats.messages_sent,
      replies_received: rawStats.replies_received,
      awaiting_reply: rawStats.awaiting_reply,
      send_errors: rawStats.send_errors
    },
    suppliers: rawStats.suppliers,
    events: rawStats.events
  });
});

app.post('/api/jobs/:jobId/stop', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  job.status = 'stopped';
  addLog('stop', `${getJobId(job)} dayandırıldı.`);
  saveState();
  res.json({ ok: true, job });
});

app.post('/api/jobs/:jobId/resume', (req, res) => {
  const job = findJob(req.params.jobId);
  if (!job) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  job.status = 'active';
  addLog('info', `${getJobId(job)} yenidən aktiv edildi.`);
  saveState();
  res.json({ ok: true, job });
});

app.delete('/api/jobs/:jobId', (req, res) => {
  const jid = cleanText(req.params.jobId);
  const idx = state.jobs.findIndex((j) => getJobId(j) === jid);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });

  state.jobs.splice(idx, 1);
  state.quotes = state.quotes.filter((q) => cleanText(q.job_id) !== jid);
  delete state.jobSuppliers[jid];
  delete state.jobEvents[jid];
  addLog('stop', `${jid} bazadan silindi.`);
  saveState();
  res.json({ ok: true, deleted_job_id: jid });
});

app.post('/api/jobs/:jobId/events', (req, res) => {
  const jid = cleanText(req.params.jobId);
  if (!jid) return res.status(400).json({ ok: false, error: 'job_id tələb olunur' });
  ensureJobExists(jid, req.body);

  const type = cleanText(req.body?.type, 'info');
  const supplierName = cleanText(req.body?.supplier_name, 'Satıcı');
  const phone = cleanText(req.body?.phone, '');
  const message = cleanText(req.body?.message, '');

  // Tapılmış satıcıları bir-bir qeyd et; boş telefonla saxta 'Satıcı' yaratma.
  if (type === 'suppliers_found' && Array.isArray(req.body?.suppliers)) {
    let added = 0;
    for (const item of req.body.suppliers) {
      const itemPhone = cleanText(item?.phone, '');
      const itemName = cleanText(item?.supplier_name || item?.shop_name, 'Satıcı');
      if (!itemPhone) continue;
      if (!state.jobSuppliers[jid][itemPhone]) {
        state.jobSuppliers[jid][itemPhone] = {
          key: itemPhone, supplier_name: itemName, phone: itemPhone, category: cleanText(item?.category, ''),
          status: 'found', messages_sent: 0, replies_received: 0, errors_count: 0,
          first_seen_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_note: '', last_error: ''
        };
        added++;
      } else {
        const existing = state.jobSuppliers[jid][itemPhone];
        existing.supplier_name = itemName || existing.supplier_name;
        existing.category = cleanText(item?.category, existing.category || '');
        existing.updated_at = new Date().toISOString();
      }
    }
    state.jobEvents[jid].unshift({
      id: 'EVT-' + crypto.randomBytes(4).toString('hex'), time: nowTimeAz(), type,
      supplier_name: `${added} satıcı tapıldı`, phone: '', message: message || `${added} unikal satıcı qeyd edildi`
    });
    if (state.jobEvents[jid].length > 200) state.jobEvents[jid] = state.jobEvents[jid].slice(0, 200);
    saveState();
    return res.json({ ok: true, added, total: Object.keys(state.jobSuppliers[jid]).length });
  }

  const key = phone || supplierName || ('sup-' + crypto.randomBytes(3).toString('hex'));
  if (!state.jobSuppliers[jid][key]) {
    state.jobSuppliers[jid][key] = {
      key,
      supplier_name: supplierName,
      phone,
      category: cleanText(req.body?.category, ''),
      status: 'found',
      messages_sent: 0,
      replies_received: 0,
      errors_count: 0,
      first_seen_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_note: '',
      last_error: ''
    };
  }

  const sup = state.jobSuppliers[jid][key];
  sup.supplier_name = supplierName || sup.supplier_name;
  sup.phone = phone || sup.phone;
  if (req.body?.category) sup.category = cleanText(req.body.category);
  sup.updated_at = new Date().toISOString();

  if (type === 'message_sent' || type === 'sent') {
    sup.messages_sent = Number(sup.messages_sent || 0) + 1;
    sup.sent_at = sup.updated_at;
    if (sup.status !== 'replied') sup.status = 'waiting_reply';
    sup.last_note = message || 'Mesaj göndərildi';
  } else if (type === 'reply_received' || type === 'replied') {
    sup.replies_received = Number(sup.replies_received || 0) + 1;
    sup.replied_at = sup.updated_at;
    sup.status = 'replied';
    sup.last_note = message || 'Cavab daxil oldu';
  } else if (type === 'error' || type === 'failed') {
    sup.errors_count = Number(sup.errors_count || 0) + 1;
    sup.status = 'failed';
    sup.last_error = message || 'Göndərmə xətası';
  } else if (message) {
    sup.last_note = message;
  }

  state.jobEvents[jid].unshift({
    id: 'EVT-' + crypto.randomBytes(4).toString('hex'),
    time: nowTimeAz(),
    type,
    supplier_name: supplierName,
    phone,
    message
  });
  if (state.jobEvents[jid].length > 200) {
    state.jobEvents[jid] = state.jobEvents[jid].slice(0, 200);
  }

  saveState();
  res.json({ ok: true });
});

function appendSingleQuote(rawQuote) {
  const jid = cleanText(rawQuote?.job_id, 'JOB-MANUAL');
  const job = ensureJobExists(jid, rawQuote);
  const material = cleanText(rawQuote?.material);
  const supplierName = cleanText(rawQuote?.supplier_name);
  if (!material || !supplierName) return null;

  const phone = cleanText(rawQuote?.phone);
  const unit = cleanText(rawQuote?.unit, 'ədəd') || 'ədəd';
  const qty = parseNum(rawQuote?.qty, 1) || 1;
  const unitPrice = parseNum(rawQuote?.price ?? rawQuote?.unit_price, 0);
  const lineTotal = Number((qty * unitPrice).toFixed(2));
  const terms = cleanText(rawQuote?.terms || rawQuote?.payment, '—') || '—';
  const delivery = cleanText(rawQuote?.delivery, '—') || '—';

  const existingInJob = state.quotes.filter(
    (q) => cleanText(q.job_id) === jid && cleanText(q.supplier_name).toLowerCase() === supplierName.toLowerCase()
  );
  const itemNo = parseInt(rawQuote?.item_no, 10) || existingInJob.length + 1;

  const quote = {
    id: 'Q-' + crypto.randomBytes(5).toString('hex'),
    job_id: jid,
    category: cleanText(rawQuote?.category || job.category, 'Tikinti'),
    item_no: itemNo,
    material,
    unit,
    qty,
    supplier_name: supplierName,
    phone,
    unit_price: unitPrice,
    line_total: lineTotal,
    payment: terms,
    delivery,
    selected: Boolean(rawQuote?.selected),
    date: new Date().toISOString().slice(0, 10)
  };

  state.quotes.push(quote);
  return quote;
}

app.post('/api/quotes', (req, res) => {
  if (Array.isArray(req.body?.quotes)) {
    let added = 0;
    for (const item of req.body.quotes) {
      if (appendSingleQuote(item)) added += 1;
    }
    if (!added) {
      return res.status(400).json({ ok: false, error: 'Keçərli təklif sətri tapılmadı' });
    }
    addLog('quote', `${added} təklif sətri əlavə edildi.`);
    saveState();
    return res.json({ ok: true, count: added });
  }

  const created = appendSingleQuote(req.body);
  if (!created) {
    return res.status(400).json({ ok: false, error: 'Material və satıcı adı tələb olunur' });
  }
  addLog('quote', `${created.supplier_name} — ${created.material} (${created.line_total.toFixed(2)} ₼) əlavə edildi.`);
  saveState();
  return res.json({ ok: true, quote: created });
});

app.post('/api/quotes/:quoteId/select', (req, res) => {
  const qid = cleanText(req.params.quoteId);
  const q = state.quotes.find((item) => item.id === qid);
  if (!q) return res.status(404).json({ ok: false, error: 'Təklif tapılmadı' });
  q.selected = !q.selected;
  saveState();
  res.json({ ok: true, quote: q });
});

app.get('/api/suppliers/summary', (req, res) => {
  const map = new Map();

  for (const q of state.quotes) {
    const jid = cleanText(q.job_id, 'JOB-MANUAL');
    const supName = cleanText(q.supplier_name, 'Satıcı');
    const phone = cleanText(q.phone, '');
    const key = `${jid}::${supName.toLowerCase()}::${phone}`;

    if (!map.has(key)) {
      map.set(key, {
        key,
        job_id: jid,
        category: cleanText(q.category, 'Tikinti'),
        supplier_name: supName,
        phone,
        payment: cleanText(q.payment, '—'),
        delivery: cleanText(q.delivery, '—'),
        date: cleanText(q.date, new Date().toISOString().slice(0, 10)),
        discount_percent: 0,
        subtotal: 0,
        total: 0,
        min_unit_price: Infinity,
        items_count: 0,
        lines: []
      });
    }

    const g = map.get(key);
    const unitPrice = parseNum(q.unit_price, 0);
    const lineTotal = parseNum(q.line_total, parseNum(q.qty, 1) * unitPrice);

    g.lines.push({
      id: q.id,
      item_no: q.item_no,
      material: q.material,
      qty: q.qty,
      unit: q.unit,
      unit_price: unitPrice,
      line_total: lineTotal,
      selected: Boolean(q.selected)
    });

    g.items_count = g.lines.length;
    g.subtotal = Number((g.subtotal + lineTotal).toFixed(2));
    g.total = g.subtotal;
    if (unitPrice > 0 && unitPrice < g.min_unit_price) {
      g.min_unit_price = unitPrice;
    }
  }

  const suppliers = Array.from(map.values()).map((g) => ({
    ...g,
    min_unit_price: Number.isFinite(g.min_unit_price) ? g.min_unit_price : 0
  }));

  res.json({ ok: true, suppliers });
});

/* ---------------- SPA Fallback & Listen ---------------- */
app.get('*', requireAuth, (req, res) => {
  res.sendFile(HTML_FILE);
});

app.listen(PORT, () => {
  console.log(`SATINARMUD server running on port ${PORT}`);
});
