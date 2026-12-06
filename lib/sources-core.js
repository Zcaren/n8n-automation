// 纯函数库：腾讯/牛客数据解析与岗位去重。
// 该文件同时被 Node 测试和 n8n Code 节点使用（保持无外部依赖）。

function normalizeTencentResponse(payload) {
  const list = payload && payload.data && payload.data.positionList;
  if (!Array.isArray(list)) return [];
  return list
    .map((p) => ({
      postId: String(p.postId !== undefined && p.postId !== null ? p.postId : p.id || ''),
      title: p.positionTitle || '(未命名岗位)',
      project: p.projectName || '',
      cities: (p.workCities || '').trim(),
      bgs: (p.bgs || '').trim(),
    }))
    .filter((p) => p.postId);
}

function extractInitialState(html) {
  const marker = 'window.__INITIAL_STATE__=';
  const start = String(html || '').indexOf(marker);
  if (start === -1) throw new Error('INITIAL_STATE not found');
  let i = start + marker.length;
  while (i < html.length && html[i] !== '{') i++;
  const begin = i;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(begin, i + 1));
    }
  }
  throw new Error('INITIAL_STATE JSON unbalanced');
}

function extractNowcoderSchedules(html) {
  const state = extractInitialState(html);
  const stack = [state];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    if (cur.scheduleData && Array.isArray(cur.scheduleData.datas)) return cur.scheduleData.datas;
    for (const v of Object.values(cur)) {
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  throw new Error('scheduleData not found');
}

function normalizeNowcoderSchedules(datas) {
  return (datas || [])
    .map((d) => ({
      companyId: String(d.companyId !== undefined && d.companyId !== null ? d.companyId : ''),
      name: d.name || '',
      begin: Number(d.wangshenBeginDate) || 0,
      end: Number(d.wangshenEndDate) || 0,
      cities: Array.isArray(d.cityList) ? d.cityList : [],
    }))
    .filter((d) => d.companyId && d.begin);
}

function filterWatchCompanies(schedules, watchCompanies) {
  const keywords = (watchCompanies || []).filter(Boolean);
  return (schedules || []).filter((s) => keywords.some((k) => String(s.name || '').includes(k)));
}

const JOB_TTL_MS = 60 * 24 * 3600 * 1000;

function pruneSentJobs(sentJobs, nowMs, ttlMs = JOB_TTL_MS) {
  const out = {};
  for (const [key, value] of Object.entries(sentJobs || {})) {
    const at = Date.parse(value);
    // 无法解析时间的历史值不清理，避免误删去重键
    if (!Number.isFinite(at) || nowMs - at < ttlMs) out[key] = value;
  }
  return out;
}

function diffJobs({ state, tencentJobs, nowcoderSchedules, watchCompanies, nowMs }) {
  const initialized = !!(state && state.initialized === true);
  const sentTencent = pruneSentJobs(state && state.sentJobs && state.sentJobs.tencent, nowMs);
  const sentNowcoder = pruneSentJobs(state && state.sentJobs && state.sentJobs.nowcoder, nowMs);

  const newTencent = (tencentJobs || []).filter((j) => !sentTencent[j.postId]);
  const watched = filterWatchCompanies(nowcoderSchedules, watchCompanies);
  const newNowcoder = watched.filter((s) => !sentNowcoder[`${s.companyId}_${s.begin}`]);

  const iso = new Date(nowMs).toISOString();
  const nextTencent = { ...sentTencent };
  const nextNowcoder = { ...sentNowcoder };
  const baseline = !initialized;

  if (baseline) {
    for (const j of tencentJobs || []) nextTencent[j.postId] = iso;
    for (const s of watched) nextNowcoder[`${s.companyId}_${s.begin}`] = iso;
  } else {
    for (const j of newTencent) nextTencent[j.postId] = iso;
    for (const s of newNowcoder) nextNowcoder[`${s.companyId}_${s.begin}`] = iso;
  }

  return {
    baseline,
    newTencent: baseline ? [] : newTencent,
    newNowcoder: baseline ? [] : newNowcoder,
    nextState: { version: 1, initialized: true, sentJobs: { tencent: nextTencent, nowcoder: nextNowcoder } },
  };
}

// 从岗位列表中挑选最能代表当前招聘重点的岗位（标题优先 + 关键词加权）。
function selectRepresentativeJobs(jobs, digestConfig = {}, maxJobsOverride) {
  const cfg = digestConfig || {};
  const maxJobs = Number(maxJobsOverride || cfg.maxTencentJobs) || 6;
  const keywords =
    Array.isArray(cfg.preferKeywords) && cfg.preferKeywords.length
      ? cfg.preferKeywords
      : ['AI', 'Agent', '大模型', '算法', '应用', '全栈'];
  const priorityTitles =
    Array.isArray(cfg.priorityTitles) && cfg.priorityTitles.length
      ? cfg.priorityTitles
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
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const title = String(job.title || '').trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    ranked.push({ ...job, score: score(job) });
  }
  ranked.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)));
  return ranked.slice(0, maxJobs);
}

// 把岗位详情接口的返回按 postId 合并到已选岗位。
function mapJobDetails(selected, responses) {
  const byPostId = new Map();
  for (const resp of Array.isArray(responses) ? responses : []) {
    const data = resp && resp.data;
    if (data && data.postId !== undefined && data.postId !== null) byPostId.set(String(data.postId), data);
  }
  return (Array.isArray(selected) ? selected : []).map((job) => {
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
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeTencentResponse,
    extractInitialState,
    extractNowcoderSchedules,
    normalizeNowcoderSchedules,
    filterWatchCompanies,
    pruneSentJobs,
    diffJobs,
    selectRepresentativeJobs,
    mapJobDetails,
    JOB_TTL_MS,
  };
}
