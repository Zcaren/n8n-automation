const items = $input.all().map((i) => i.json);
let ok = false;
let sawError = false;
const seen = new Set();
const jobs = [];

for (const payload of items) {
  if (payload && payload.error) sawError = true;
  if (payload && payload.data && Array.isArray(payload.data.positionList)) ok = true;
  for (const job of normalizeTencentResponse(payload)) {
    if (!seen.has(job.postId)) {
      seen.add(job.postId);
      jobs.push(job);
    }
  }
}

return [{ json: { _source: 'tencent', jobs, ok: ok && !sawError } }];
