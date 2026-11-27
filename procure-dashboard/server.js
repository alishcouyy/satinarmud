const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Data load error:', err);
  }
  return {
    jobs: [],
    quotes: [],
    logs: []
  };
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function addLog(data, type, message, jobId = null) {
  data.logs.unshift({
    id: 'LOG-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    time: new Date().toLocaleTimeString('az-AZ', { hour12: false }),
    type,
    message,
    job_id: jobId
  });
  if (data.logs.length > 200) data.logs.length = 200;
}

// Bütün vəziyyəti gətir
app.get('/api/state', (req, res) => {
  const data = loadData();
  res.json(data);
});

// Yeni Excel işi yarat və ya yenilə
app.post('/api/jobs', (req, res) => {
  const data = loadData();
  const body = req.body || {};
  const jobId = String(body.job_id || 'JOB-' + Date.now());

  const existingIndex = data.jobs.findIndex((j) => j.job_id === jobId);
  const jobObj = {
    job_id: jobId,
    file_name: body.file_name || 'materials.xlsx',
    category: body.category || 'all',
    region: body.region || 'Bakı',
    status: body.status || 'active',
    suppliers_found: Number(body.suppliers_found || 0),
    messages_sent: Number(body.messages_sent || 0),
    created_at: existingIndex >= 0 ? data.jobs[existingIndex].created_at : new Date().toISOString()
  };

  if (existingIndex >= 0) {
    data.jobs[existingIndex] = { ...data.jobs[existingIndex], ...jobObj };
  } else {
    data.jobs.unshift(jobObj);
  }

  addLog(data, 'job', `Yeni iş qeydə alındı: ${jobObj.file_name} (${jobObj.region} / ${jobObj.category})`, jobId);
  saveData(data);
  res.json({ ok: true, job: jobObj });
});

// İşin statusunu yoxla (n8n satıcı mesajı gələndə çağıracaq)
app.get('/api/jobs/status', (req, res) => {
  const data = loadData();
  const jobId = req.query.job_id;

  let job = null;
  if (jobId) {
    job = data.jobs.find((j) => j.job_id === String(jobId));
  } else {
    // job_id verilməzsə ən son işi yoxla
    job = data.jobs[0] || null;
  }

  res.json({
    ok: true,
    job_id: job ? job.job_id : null,
    status: job ? job.status : 'active'
  });
});

// İşi dayandır
app.post('/api/jobs/:id/stop', (req, res) => {
  const data = loadData();
  const job = data.jobs.find((j) => j.job_id === req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'Job not found' });

  job.status = 'stopped';
  addLog(
    data,
    'stop',
    `Proses dayandırıldı: ${job.file_name}. Yeni sorğular dayandırıldı, yazan satıcılara "Çox sağ ol, ehtiyac olmadı" cavabı veriləcək.`,
    job.job_id
  );
  saveData(data);
  res.json({ ok: true, job });
});

// İşi bərpa et
app.post('/api/jobs/:id/resume', (req, res) => {
  const data = loadData();
  const job = data.jobs.find((j) => j.job_id === req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'Job not found' });

  job.status = 'active';
  addLog(data, 'resume', `Proses bərpa edildi: ${job.file_name}.`, job.job_id);
  saveData(data);
  res.json({ ok: true, job });
});

// Sayğacları yenilə (tapılan satıcı / göndərilən mesaj)
app.post('/api/jobs/:id/stats', (req, res) => {
  const data = loadData();
  const job = data.jobs.find((j) => j.job_id === req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'Job not found' });

  if (typeof req.body?.suppliers_found === 'number') {
    job.suppliers_found = req.body.suppliers_found;
  }
  if (req.body?.increment_sent) {
    job.messages_sent = Number(job.messages_sent || 0) + Number(req.body.increment_sent);
  }
  saveData(data);
  res.json({ ok: true, job });
});

// Yeni satıcı təklifi əlavə et
app.post('/api/quotes', (req, res) => {
  const data = loadData();
  const b = req.body || {};
  const numericPrice = parseFloat(String(b.price ?? '').replace(',', '.').replace(/[^\d.]/g, ''));

  const quote = {
    id: 'Q-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
    job_id: b.job_id || (data.jobs[0]?.job_id ?? 'JOB-DEFAULT'),
    material: String(b.material || '').trim(),
    supplier_name: String(b.supplier_name || 'Satıcı').trim(),
    phone: String(b.phone || '').trim(),
    price: Number.isFinite(numericPrice) ? numericPrice : null,
    price_raw: String(b.price ?? ''),
    terms: String(b.terms || '').trim(),
    delivery: String(b.delivery || '').trim(),
    selected: false,
    created_at: new Date().toISOString()
  };

  data.quotes.push(quote);
  addLog(
    data,
    'quote',
    `Yeni təklif: ${quote.supplier_name} — ${quote.material} (${quote.price ?? quote.price_raw} AZN, ${quote.terms || 'şərt qeyd olunmayıb'})`,
    quote.job_id
  );
  saveData(data);
  res.json({ ok: true, quote });
});

// Təklifi qalib kimi seç / seçimi ləğv et
app.post('/api/quotes/:id/select', (req, res) => {
  const data = loadData();
  const target = data.quotes.find((q) => q.id === req.params.id);
  if (!target) return res.status(404).json({ ok: false, error: 'Quote not found' });

  const nextState = !target.selected;
  // Eyni material və eyni iş üzrə digər təkliflərin seçimini sıfırla
  data.quotes.forEach((q) => {
    if (q.job_id === target.job_id && q.material === target.material) {
      q.selected = false;
    }
  });
  target.selected = nextState;

  addLog(
    data,
    'select',
    nextState
      ? `Qalib təklif seçildi: ${target.material} -> ${target.supplier_name} (${target.price} AZN)`
      : `Qalib seçimi ləğv edildi: ${target.material} -> ${target.supplier_name}`,
    target.job_id
  );

  saveData(data);
  res.json({ ok: true, quote: target });
});

// Test məlumatlarını təmizləmək istəsən
app.post('/api/reset', (req, res) => {
  const empty = { jobs: [], quotes: [], logs: [] };
  saveData(empty);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`PROCURE Dashboard running on port ${PORT}`);
});