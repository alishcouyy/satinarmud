const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json');
const { DASH_USER = 'admin', DASH_PASS = '', API_KEY = '' } = process.env;
let ttl = 20 * 60 * 1000;
const sessions = new Map();

/* ---------- Giriş ---------- */
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const tokenOf = (req) => (String(req.headers.cookie || '').match(/(?:^|;\s*)pa_session=([a-f0-9]+)/) || [])[1];
const validToken = (req) => {
  const t = tokenOf(req), s = t && sessions.get(t);
  if (!s || Date.now() > s) { sessions.delete(t); return null; }
  return t;
};
const cookie = (v, extra = '') => `pa_session=${v}; HttpOnly; Secure; SameSite=Strict; Path=/${extra}`;
const loginPage = (error = '') => `<!doctype html><html lang="az"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>SATINARMUD — Giriş</title>
<style>body{font-family:system-ui,sans-serif;background:#F6F8F7;display:grid;place-items:center;min-height:100vh;margin:0}
form{background:#fff;border:1px solid #E4E9E6;border-radius:20px;padding:32px;width:min(300px,80vw);display:grid;gap:12px}
h1{margin:0;font-size:22px;text-align:center;color:#0E8A59}input,button{font:inherit;padding:11px;border-radius:10px;border:1px solid #D0D5DD}
button{background:#16A36A;color:#fff;border:0;font-weight:700}p{color:#B42318;margin:0;font-size:13px}</style>
<form method="post" action="/login"><h1>SATINARMUD</h1>
<input name="username" placeholder="İstifadəçi adı" required autocomplete="username">
<input name="password" type="password" placeholder="Parol" required autocomplete="current-password">
${error ? `<p>${error}</p>` : ''}<button>Daxil ol</button></form></html>`;

app.get('/login', (req, res) => (validToken(req) ? res.redirect('/') : res.type('html').send(loginPage())));
app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
  const { username = '', password = '' } = req.body || {};
  if (!(DASH_PASS && safeEqual(username, DASH_USER) && safeEqual(password, DASH_PASS))) {
    return res.status(401).type('html').send(loginPage('Yanlış istifadəçi adı və ya parol'));
  }
  const t = crypto.randomBytes(32).toString('hex');
  sessions.set(t, Date.now() + ttl);
  res.setHeader('Set-Cookie', cookie(t));
  res.redirect('/');
});
app.post('/logout', (req, res) => {
  sessions.delete(tokenOf(req));
  res.setHeader('Set-Cookie', cookie('', '; Max-Age=0'));
  res.redirect('/login');
});
app.use((req, res, next) => {
  if (!DASH_PASS) return next();
  const key = req.headers['x-api-key'];
  if (API_KEY && key && safeEqual(key, API_KEY)) return next();
  const t = validToken(req);
  if (t) {
    if (req.headers['x-poll'] !== '1') sessions.set(t, Date.now() + ttl);
    return next();
  }
  if (req.path.startsWith('/api/')) return res.status(401).json({ ok: false, error: 'Sessiya bitib' });
  res.redirect('/login');
});
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- Köməkçilər və yaddaş ---------- */
const clean = (v, d = '') => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return !s || ['=', 'null', 'undefined'].includes(s.toLowerCase()) ? d : s;
};
const num = (v, d = 0) => {
  const n = typeof v === 'number' ? v : parseFloat(clean(v).replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : d;
};
const digits = (v) => clean(v).replace(/\D/g, '');
const uid = (p) => `${p}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
const baku = (opts, locale = 'az-AZ') => new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Baku', ...opts }).format(new Date());
const timeNow = () => baku({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const category = (c) => {
  const s = clean(c).toLowerCase();
  if (/elektr|electr|kabel/.test(s)) return 'Elektrik';
  if (/santex|boru|plumb/.test(s)) return 'Santexnika';
  if (/tikint|const/.test(s)) return 'Tikinti';
  return clean(c, 'Tikinti');
};

let state = { jobs: [], quotes: [], logs: [], deleted: [] };
if (fs.existsSync(DATA_FILE)) {
  // Fayl zədəlidirsə server dayanır ki, üstünə boş məlumat yazılmasın
  state = { ...state, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
}
function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(`${DATA_FILE}.tmp`, JSON.stringify(state));
  fs.renameSync(`${DATA_FILE}.tmp`, DATA_FILE);
}
const log = (type, message) => { state.logs = [{ time: timeNow(), type, message }, ...state.logs].slice(0, 200); };
const idOf = (j) => j.job_id || j.id;
const jobOf = (q) => q.job_id || q.jobId;
const findJob = (id) => state.jobs.find((j) => idOf(j) === id);
function ensureJob(id, extra = {}) {
  let job = findJob(id);
  if (!job) {
    const file = extra.file_name || 'materials.xlsx';
    job = { id, job_id: id, file_name: file, fileName: file, category: extra.category || 'auto',
      region: extra.region || 'Bakı', status: 'active', created_at: new Date().toISOString() };
    state.jobs.unshift(job);
  }
  job.suppliers = job.suppliers || [];
  job.events = job.events || [];
  return job;
}
function upsertSupplier(job, phone, name, cat) {
  let s = job.suppliers.find((x) => x.phone === phone && (!cat || !x.category || x.category === cat));
  if (!s) {
    s = { phone, supplier_name: name || 'Satıcı', category: cat, status: 'found', discovered_at: new Date().toISOString(),
      sent_at: null, replied_at: null, message_count: 0, last_message: '', error: '' };
    job.suppliers.push(s);
  } else {
    if (name && name !== 'Satıcı') s.supplier_name = name;
    if (cat && !s.category) s.category = cat;
  }
  return s;
}
function stats(job) {
  // Eyni nömrə iki kateqoriyada olsa da bir satıcı sayılır
  const by = new Map();
  for (const s of job.suppliers || []) by.set(s.phone, [...(by.get(s.phone) || []), s]);
  const rows = [...by.values()];
  const count = (...st) => rows.filter((r) => r.some((s) => st.includes(s.status))).length;
  const found = rows.length, replied = count('replied'), sent = count('sent', 'replied');
  const only = (x) => rows.filter((r) => r.every((s) => s.status === x)).length;
  const failed = only('failed'), skipped = only('skipped');
  return { found, sent, replied, waiting: Math.max(0, sent - replied), failed, skipped,
    progress: found ? Math.min(100, Math.round(((replied + failed + skipped) / found) * 100)) : 0 };
}

/* ---------- Ayarlar ---------- */
app.post('/api/ping', (req, res) => res.json({ ok: true }));
app.get('/api/settings', (req, res) => res.json({ session_minutes: ttl / 60000 }));
app.post('/api/settings', (req, res) => {
  const m = parseInt(req.body?.session_minutes, 10);
  if (!m || m < 1 || m > 1440) return res.status(400).json({ ok: false, error: 'Müddət 1–1440 dəqiqə olmalıdır' });
  ttl = m * 60000;
  res.json({ ok: true, session_minutes: m });
});

/* ---------- Joblar ---------- */
app.get('/api/state', (req, res) => res.json({ ...state, jobs: state.jobs.map((j) => ({ ...j, stats: stats(j) })) }));
app.get('/api/jobs/status', (req, res) => {
  const id = clean(req.query.job_id);
  const job = id ? findJob(id) : state.jobs.find((j) => j.status === 'active') || state.jobs[0];
  if (!job) return res.json({ status: 'active', job_id: null, exists: false });
  res.json({ status: ['stopped', 'search_stopped'].includes(job.status) ? job.status : 'active',
    job_id: idOf(job), file_name: job.file_name || '', exists: true });
});
app.post('/api/jobs', (req, res) => {
  const b = req.body || {};
  const id = clean(b.job_id || b.id, `JOB-${Date.now()}`);
  const isNew = !findJob(id);
  const file = clean(b.file_name || b.fileName, 'materials.xlsx');
  const job = ensureJob(id);
  Object.assign(job, { file_name: file, fileName: file, category: clean(b.category, 'auto'), region: clean(b.region, 'Bakı'),
    status: ['stopped', 'search_stopped'].includes(b.status) ? b.status : 'active' });
  state.deleted = state.deleted.filter((x) => x !== id);
  if (isNew) log('sent', `Yeni Excel işi yaradıldı: ${id} (${file})`);
  save();
  res.json({ ok: true, job });
});
const withJob = (fn) => (req, res) => {
  const job = findJob(req.params.jobId);
  return job ? fn(ensureJob(idOf(job)), req, res) : res.status(404).json({ ok: false, error: 'Job tapılmadı' });
};
app.get('/api/jobs/:jobId/detail', withJob((job, req, res) => res.json({
  ok: true, job: { ...job, stats: stats(job) }, stats: stats(job), suppliers: job.suppliers,
  quotes: state.quotes.filter((q) => jobOf(q) === idOf(job)), events: job.events.slice(-100).reverse()
})));

app.post('/api/jobs/:jobId/events', (req, res) => {
  const id = req.params.jobId;
  if (!/^JOB-\d/.test(id) || state.deleted.includes(id)) return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  const list = Array.isArray(req.body?.events) ? req.body.events : [req.body || {}];
  const types = ['supplier_found', 'message_sent', 'reply_received', 'send_failed', 'supplier_skipped'];
  const valid = list.filter((e) => types.includes(e.type) && digits(e.phone));
  if (!valid.length) return res.status(400).json({ ok: false, error: 'Düzgün event və telefon yoxdur' });
  const job = ensureJob(id); // məlumat itibsə, cavab yenə də sayılsın
  const now = new Date().toISOString();
  for (const e of valid) {
    const phone = digits(e.phone);
    const s = upsertSupplier(job, phone, clean(e.supplier_name || e.name), clean(e.category));
    const message = clean(e.message || e.text || e.error || e.reason);
    if (e.type === 'message_sent') {
      if (s.status !== 'replied') s.status = 'sent';
      Object.assign(s, { sent_at: now, message_count: (s.message_count || 0) + 1, error: '' });
    } else if (e.type === 'reply_received') {
      Object.assign(s, { status: 'replied', replied_at: now, last_message: message });
    } else if (e.type !== 'supplier_found' && s.status !== 'replied') {
      Object.assign(s, { status: e.type === 'send_failed' ? 'failed' : 'skipped', error: message });
    }
    job.events.push({ id: uid('E'), type: e.type, phone, supplier_name: s.supplier_name, category: s.category,
      message, time: timeNow(), created_at: now });
  }
  job.events = job.events.slice(-1000);
  save();
  res.json({ ok: true, accepted: valid.length, stats: stats(job), suppliers: job.suppliers });
});

for (const [action, status, text] of [
  ['stop-search', 'search_stopped', 'axtarış dayandırıldı, cavablar qəbul olunur'],
  ['stop', 'stopped', 'dayandırıldı'],
  ['resume', 'active', 'yenidən aktiv edildi']
]) {
  app.post(`/api/jobs/:jobId/${action}`, withJob((job, req, res) => {
    job.status = status;
    log(action === 'stop' ? 'stop' : 'info', `${idOf(job)} ${text}.`);
    save();
    res.json({ ok: true, job });
  }));
}
app.delete('/api/jobs/:jobId', withJob((job, req, res) => {
  const id = idOf(job);
  state.jobs = state.jobs.filter((j) => idOf(j) !== id);
  state.quotes = state.quotes.filter((q) => jobOf(q) !== id);
  state.deleted = [...state.deleted, id].slice(-500);
  log('info', `${id} silindi.`);
  save();
  res.json({ ok: true, deleted_job_id: id, state });
}));

/* ---------- Təkliflər ---------- */
app.post('/api/quotes', (req, res) => {
  const b = req.body || {};
  const list = Array.isArray(b.quotes) ? b.quotes : Array.isArray(b) ? b : [b];
  const saved = [];
  for (const it of list) {
    const material = clean(it.material);
    if (!material) continue;
    const id = clean(it.job_id || it.jobId || b.job_id) || idOf(state.jobs.find((j) => j.status === 'active') || state.jobs[0] || {}) || 'JOB-MANUAL';
    if (state.deleted.includes(id)) continue;
    const job = ensureJob(id);
    const name = clean(it.supplier_name || it.supplier, 'Satıcı');
    const phone = clean(it.phone);
    const source = clean(it.source, 'supplier');
    const mine = state.quotes.filter((q) => jobOf(q) === id && (q.phone || q.supplier_name) === (phone || name));
    const itemNo = num(it.item_no ?? it.itemNo, 0);
    const old = mine.find((q) => q.material.toLowerCase() === material.toLowerCase() && q.source === source && (!itemNo || q.item_no === itemNo));
    const data = {
      job_id: id, jobId: id, item_no: itemNo || old?.item_no || mine.length + 1, source,
      category: category(it.category || job.category), material, unit: clean(it.unit, 'ədəd'),
      qty: num(it.qty ?? it.quantity, 1) || 1, supplier_name: name, supplier: name, phone,
      // endirimdən əvvəlki qiymət saxlanılır, endirim yalnız yekunda tətbiq olunur
      price: Math.max(0, num(it.original_price ?? it.price ?? it.unit_price ?? it.unitPrice)),
      terms: clean(it.terms || it.payment, '—'), delivery: clean(it.delivery, '—'),
      date: clean(it.date, baku({}, 'en-CA')),
      discount_total_percent: Math.min(100, Math.max(0, num(it.discount_total_percent ?? it.discount)))
    };
    if (old) Object.assign(old, data);
    else state.quotes.push({ id: uid('Q'), ...data, selected: false, created_at: new Date().toISOString() });
    saved.push(old || state.quotes[state.quotes.length - 1]);
    if (source === 'supplier' && digits(phone)) {
      const s = upsertSupplier(job, digits(phone), name, '');
      if (s.status !== 'replied') Object.assign(s, { status: 'replied', replied_at: new Date().toISOString() });
    }
  }
  if (!saved.length) return res.status(400).json({ ok: false, error: 'Keçərli təklif gəlmədi' });
  log('quote', `${saved.length} sətir təklif qeydə alındı (${saved[0].supplier_name}, ${saved[0].job_id}).`);
  save();
  res.json({ ok: true, count: saved.length, quote: saved[0], quotes: saved });
});
app.post('/api/quotes/:quoteId/select', (req, res) => {
  const t = state.quotes.find((q) => q.id === req.params.quoteId);
  if (!t) return res.status(404).json({ ok: false, error: 'Təklif tapılmadı' });
  const next = !t.selected;
  for (const q of state.quotes) {
    if (jobOf(q) === jobOf(t) && q.material.toLowerCase() === t.material.toLowerCase()) q.selected = false;
  }
  t.selected = next;
  log('info', next ? `Qalib: ${t.material} → ${t.supplier_name}` : `Qalib seçimi ləğv edildi: ${t.material}`);
  save();
  res.json({ ok: true, quote: t });
});
app.get('/api/suppliers/summary', (req, res) => {
  const filter = clean(req.query.job_id);
  const map = new Map();
  for (const q of state.quotes) {
    if (q.source === 'request' || (filter && jobOf(q) !== filter)) continue;
    const key = `${q.phone || q.supplier_name}|${jobOf(q)}`;
    const s = map.get(key) || { key, supplier_name: q.supplier_name, phone: q.phone || '', job_id: jobOf(q),
      category: q.category, date: q.date, items_count: 0, subtotal: 0, net: 0, min_unit_price: q.price, lines: [] };
    const line = Number((q.price * q.qty).toFixed(2));
    Object.assign(s, { payment: q.terms, delivery: q.delivery, items_count: s.items_count + 1, subtotal: s.subtotal + line,
      net: s.net + line * (1 - (q.discount_total_percent || 0) / 100), min_unit_price: Math.min(s.min_unit_price, q.price) });
    s.lines.push({ id: q.id, item_no: q.item_no, material: q.material, unit: q.unit, qty: q.qty,
      unit_price: q.price, line_total: line, selected: Boolean(q.selected) });
    map.set(key, s);
  }
  const suppliers = [...map.values()].map(({ net, ...s }) => ({ ...s,
    subtotal: Number(s.subtotal.toFixed(2)), total: Number(net.toFixed(2)),
    discount_percent: s.subtotal ? Number(((1 - net / s.subtotal) * 100).toFixed(1)) : 0,
    lines: s.lines.sort((a, b) => a.item_no - b.item_no) }));
  res.json({ ok: true, suppliers });
});
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, () => console.log(`PROCURE AI server running on port ${PORT}`));
