const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json');

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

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
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '11';
  const d = parts.find((p) => p.type === 'day')?.value || '27';
  return `${y}-${m}-${d}`;
}

function cleanText(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  if (!s || s === '=' || s.startsWith('=') || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return fallback;
  }
  return s;
}

function parsePrice(val) {
  if (typeof val === 'number') return Number.isFinite(val) && val > 0 ? val : 0;
  const cleaned = cleanText(val, '');
  if (!cleaned) return 0;
  const num = parseFloat(cleaned.replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function parseQty(val) {
  if (typeof val === 'number') return Number.isFinite(val) && val > 0 ? val : 1;
  const cleaned = cleanText(val, '');
  if (!cleaned) return 1;
  const num = parseFloat(cleaned.replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(num) && num > 0 ? num : 1;
}

let state = {
  jobs: [],
  quotes: [],
  logs: []
};

function ensureDataDir() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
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
  state.logs.unshift({
    time: formatBakuTime(),
    type,
    message
  });
  if (state.logs.length > 200) {
    state.logs = state.logs.slice(0, 200);
  }
}

loadStateFromDisk();

app.get('/api/state', (req, res) => {
  res.json(state);
});

app.get('/api/jobs/status', (req, res) => {
  const requestedJobId = cleanText(req.query.job_id, '');
  let targetJob = null;

  if (requestedJobId) {
    targetJob = state.jobs.find((j) => (j.job_id || j.id) === requestedJobId) || null;
  } else {
    targetJob = state.jobs.find((j) => j.status === 'active') || state.jobs[0] || null;
  }

  if (!targetJob) {
    return res.json({ status: 'active', job_id: null });
  }

  return res.json({
    status: targetJob.status === 'stopped' ? 'stopped' : 'active',
    job_id: targetJob.job_id || targetJob.id,
    file_name: targetJob.file_name || targetJob.fileName || ''
  });
});

app.post('/api/jobs', (req, res) => {
  const body = req.body || {};
  const rawJobId = cleanText(body.job_id || body.id, '');
  const fileName = cleanText(body.file_name || body.fileName, 'materials.xlsx');
  const jobId = rawJobId || `JOB-${Date.now()}`;
  const category = cleanText(body.category, 'auto');
  const region = cleanText(body.region, 'Bakı');
  const status = body.status === 'stopped' ? 'stopped' : 'active';

  const existingIndex = state.jobs.findIndex((j) => (j.job_id || j.id) === jobId);
  const jobObj = {
    id: jobId,
    job_id: jobId,
    file_name: fileName,
    fileName,
    category,
    region,
    status,
    created_at: new Date().toISOString()
  };

  if (existingIndex >= 0) {
    state.jobs[existingIndex] = { ...state.jobs[existingIndex], ...jobObj };
  } else {
    state.jobs.unshift(jobObj);
    addLog('sent', `Yeni Excel işi yaradıldı: ${jobId} (${fileName})`);
  }

  saveStateToDisk();
  return res.json({ ok: true, job: jobObj });
});

app.post('/api/jobs/:jobId/stop', (req, res) => {
  const { jobId } = req.params;
  const job = state.jobs.find((j) => (j.job_id || j.id) === jobId);
  if (!job) {
    return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  }
  job.status = 'stopped';
  addLog('stop', `${jobId} (${job.file_name || job.fileName}) dayandırıldı. Yeni yazanlara "Çox sağ ol, ehtiyac olmadı." gedəcək.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.post('/api/jobs/:jobId/resume', (req, res) => {
  const { jobId } = req.params;
  const job = state.jobs.find((j) => (j.job_id || j.id) === jobId);
  if (!job) {
    return res.status(404).json({ ok: false, error: 'Job tapılmadı' });
  }
  job.status = 'active';
  addLog('sent', `${jobId} (${job.file_name || job.fileName}) yenidən aktiv edildi.`);
  saveStateToDisk();
  return res.json({ ok: true, job });
});

app.delete('/api/jobs/:jobId', (req, res) => {
  const { jobId } = req.params;
  const beforeCount = state.jobs.length;

  state.jobs = state.jobs.filter((j) => (j.job_id || j.id) !== jobId);
  state.quotes = state.quotes.filter((q) => (q.job_id || q.jobId) !== jobId);

  if (state.jobs.length === beforeCount) {
    return res.status(404).json({ ok: false, error: 'Job
