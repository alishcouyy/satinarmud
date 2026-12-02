app.get('/api/suppliers/summary', (req, res) => {
  const jobFilter = cleanText(req.query.job_id, '');
  const map = new Map();

  for (const q of state.quotes) {
    const jobId = q.job_id || q.jobId;
    if (jobFilter && jobId !== jobFilter) continue;

    const key = `${q.phone || q.supplier_name}|${jobId}`;
    if (!map.has(key)) {
      map.set(key, {
        supplier_name: q.supplier_name || q.supplier,
        phone: q.phone,
        job_id: jobId,
        items_count: 0,
        total: 0,
        min_unit_price: Infinity,
        max_unit_price: 0,
        payment: q.terms,
        delivery: q.delivery,
        date: q.date,
        quote_ids: []
      });
    }
    const s = map.get(key);
    s.items_count += 1;
    s.total += (q.price || 0) * (q.qty || 1);
    s.min_unit_price = Math.min(s.min_unit_price, q.price || 0);
    s.max_unit_price = Math.max(s.max_unit_price, q.price || 0);
    s.quote_ids.push(q.id);
  }

  const summary = [...map.values()].map((s) => ({
    ...s,
    total: Number(s.total.toFixed(2)),
    min_unit_price: s.min_unit_price === Infinity ? 0 : s.min_unit_price
  }));

  res.json({ ok: true, suppliers: summary });
});
