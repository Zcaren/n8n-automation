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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeTencentResponse,
    extractInitialState,
    extractNowcoderSchedules,
    normalizeNowcoderSchedules,
    filterWatchCompanies,
    pruneSentJobs,
    diffJobs,
    JOB_TTL_MS,
  };
}
