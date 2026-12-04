const selected = $('筛选代表').all().map((i) => i.json);
const responses = $input.all().map((i) => i.json);

const byPostId = new Map();
for (const resp of responses) {
  const data = resp && resp.data;
  if (data && data.postId) byPostId.set(String(data.postId), data);
}

const details = selected.map((job) => {
  const data = byPostId.get(String(job.postId)) || {};
  const desc = data.desc || data.topicDetail || data.introduction || '';
  const request = data.request || data.topicRequirement || '';
  return {
    postId: job.postId,
    title: job.title,
    project: job.project,
    cities: job.cities,
    desc,
    request,
    ok: !!(desc || request),
  };
});

return [{ json: { _source: 'details', details, ok: details.some((d) => d.ok) } }];
