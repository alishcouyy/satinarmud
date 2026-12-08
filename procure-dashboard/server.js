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

/* ---------------- Routes: state & jobs ---------------- */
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
