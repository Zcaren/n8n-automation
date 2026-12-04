const item = $input.first().json || {};
const jobs = Array.isArray(item.jobs) ? item.jobs : [];
const config = ($('解析输入').first().json.config || {});
const digestCfg = config.digest || {};
const maxJobs = Number(digestCfg.maxTencentJobs) || 6;
const keywords = Array.isArray(digestCfg.preferKeywords) && digestCfg.preferKeywords.length
  ? digestCfg.preferKeywords
  : ['AI', 'Agent', '大模型', '算法', '应用', '全栈'];
const priorityTitles = Array.isArray(digestCfg.priorityTitles) && digestCfg.priorityTitles.length
  ? digestCfg.priorityTitles
  : ['AI应用工程师', 'Agent开发工程师', 'AI全栈工程师', 'AI算法工程'];

function score(job) {
  const t = String(job.title || '');
  let s = 0;
  priorityTitles.forEach((pt, idx) => {
    if (t === pt || t.includes(pt)) s += 200 - idx * 10;
  });
  keywords.forEach((k, idx) => {
    if (t.includes(k)) s += (keywords.length - idx) * 10;
  });
  if (t.includes('AI应用') || t.includes('Agent')) s += 50;
  if (t.includes('全栈')) s += 30;
  if (t.includes('算法')) s += 20;
  if (String(job.project || '').includes('实习')) s += 5;
  return s;
}

const seen = new Set();
const ranked = [];
for (const job of jobs) {
  const title = String(job.title || '').trim();
  if (!title || seen.has(title)) continue;
  seen.add(title);
  ranked.push({ ...job, score: score(job) });
}
ranked.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)));

return ranked.slice(0, maxJobs).map((job) => ({ json: job }));
