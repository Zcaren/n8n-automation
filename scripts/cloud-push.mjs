// GitHub Actions 云端推送：每天 08:05（Asia/Shanghai）由 GitHub 服务器运行。
// 发一条合并早报：学业提醒 + 腾讯岗位精选 + 大厂网申日程；不依赖本地电脑开机/联网。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  computeDeadlineReminders,
  computeDaysLeft,
  buildUpcomingDeadlineLines,
} = require('../lib/deadlines-core.js');
const { buildDigest } = require('../lib/digest-core.js');
const { computeTodayReminders } = require('../lib/reminders-core.js');
const {
  normalizeTencentResponse,
  extractNowcoderSchedules,
  normalizeNowcoderSchedules,
  filterWatchCompanies,
  selectRepresentativeJobs,
  mapJobDetails,
} = require('../lib/sources-core.js');

const PUSHPLUS_URL = 'https://www.pushplus.plus/send';
const TENCENT_SEARCH_URL = 'https://join.qq.com/api/v1/position/searchPosition';
const TENCENT_DETAIL_URL = 'https://join.qq.com/api/v1/jobDetails/getJobDetailsByPostId?postId=';
const NOWCODER_URL = 'https://www.nowcoder.com/jobs/school/schedule';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
const TIMEOUT_MS = 20000;

const FORCE_TEST = process.env.FORCE_TEST === '1' || process.env.FORCE_TEST === 'true';
const DRY_RUN = process.env.DRY_RUN === '1' || process.argv.includes('--dry-run');

function readJson(relative) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
}

function readDeadlines() {
  const doc = readJson('../data/deadlines.json');
  return Array.isArray(doc.deadlines) ? doc.deadlines : [];
}

function readConfig() {
  return readJson('../data/config.json');
}

function readReminders() {
  const doc = readJson('../data/todos.json');
  return Array.isArray(doc.reminders) ? doc.reminders : [];
}

function fmtLocal(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getUTCDay()];
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(
    d.getUTCMinutes(),
  )} ${wd}`;
}

async function fetchJson(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchText(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fetchTencentJobs() {
  try {
    const payload = await fetchJson(TENCENT_SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        Referer: 'https://join.qq.com/post.html',
      },
      body: JSON.stringify({ pageIndex: 1, pageSize: 1000, keyword: '' }),
    });
    return { jobs: normalizeTencentResponse(payload), ok: true };
  } catch (err) {
    console.error('腾讯岗位抓取失败：' + (err && err.message ? err.message : err));
    return { jobs: [], ok: false };
  }
}

async function fetchNowcoderSchedules() {
  try {
    const html = await fetchText(NOWCODER_URL, {
      headers: { 'User-Agent': UA, Referer: NOWCODER_URL },
    });
    const datas = extractNowcoderSchedules(html);
    return { schedules: normalizeNowcoderSchedules(datas), ok: true };
  } catch (err) {
    console.error('牛客日程抓取失败：' + (err && err.message ? err.message : err));
    return { schedules: [], ok: false };
  }
}

async function fetchJobDetails(selected) {
  const results = await Promise.all(
    (Array.isArray(selected) ? selected : []).map(async (job) => {
      try {
        return await fetchJson(TENCENT_DETAIL_URL + encodeURIComponent(String(job.postId)), {
          headers: { 'User-Agent': UA, Referer: 'https://join.qq.com/post.html' },
        });
      } catch (err) {
        console.error(`岗位详情抓取失败 ${job.postId}：` + (err && err.message ? err.message : err));
        return null;
      }
    }),
  );
  return results.filter(Boolean);
}

function buildAcademicLines(deadlines, nowMs) {
  const res = computeDeadlineReminders({ deadlines, sent: {}, nowMs });
  const lines = [];
  if (res.due.length) {
    lines.push('**今天需要关注的截止：**');
    for (const it of res.due) {
      lines.push(
        `- **${it.title}**：${
          it.daysLeft === 0 ? '今天截止' : '还剩 ' + it.daysLeft + ' 天'
        }（${fmtLocal(it.dueMs)}）`,
      );
      if (it.detail) lines.push(`  - ${it.detail}`);
    }
    const others = buildUpcomingDeadlineLines(deadlines, nowMs, {
      excludeIds: new Set(res.due.map((it) => String(it.id))),
    });
    if (others.length) lines.push('', '**其他最近截止：**', ...others);
  } else {
    lines.push('**最近截止：**');
    const upcoming = buildUpcomingDeadlineLines(deadlines, nowMs);
    if (upcoming.length) lines.push(...upcoming);
    else lines.push('- 暂无未到期的学业事项');
  }
  return lines;
}

function prepareNowcoder(schedules, watchCompanies, nowMs) {
  const weekAgo = nowMs - 7 * 24 * 3600 * 1000;
  return filterWatchCompanies(schedules, watchCompanies)
    .filter((s) => (s.end || 0) >= nowMs || (s.begin || 0) >= weekAgo)
    .sort((a, b) => a.begin - b.begin)
    .slice(0, 12);
}

async function sendPushPlus(title, content) {
  const token = process.env.PUSHPLUS_TOKEN;
  if (!token) throw new Error('缺少 PUSHPLUS_TOKEN（应在 GitHub Secrets 中配置）');
  const res = await fetch(PUSHPLUS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, title, content, template: 'markdown' }),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { code: -1, raw: text };
  }
  if (!res.ok || data.code !== 200) {
    throw new Error(`PushPlus 发送失败: HTTP ${res.status} ${text}`);
  }
  return data;
}

async function main() {
  const nowMs = Date.now();
  const deadlines = readDeadlines();
  const config = readConfig();
  const reminders = readReminders();
  let notification;

  if (FORCE_TEST) {
    const items = deadlines
      .filter((d) => d && d.enabled !== false && d.title && d.due)
      .map((d) => {
        const dueMs = Date.parse(d.due);
        if (!Number.isFinite(dueMs)) return null;
        return { title: d.title, daysLeft: computeDaysLeft(dueMs, nowMs) };
      })
      .filter(Boolean)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    const lines = items.map((it) => `- ${it.title}：${it.daysLeft >= 0 ? '还剩 ' + it.daysLeft + ' 天' : '已过期'}`);
    notification = {
      title: '☁️ 云端推送测试',
      markdown: `# ☁️ 云端推送测试\n\n- 时间：${fmtLocal(nowMs)}\n\n${
        lines.join('\n') || '- 暂无截止事项'
      }\n\n> 收到这条说明 GitHub Actions → PushPlus 链路正常，08:05 的早报以后由云端发送。`,
    };
  } else {
    const [tencent, nowcoder] = await Promise.all([fetchTencentJobs(), fetchNowcoderSchedules()]);
    const selected = selectRepresentativeJobs(tencent.jobs, config.digest || {});
    const detailResponses = await fetchJobDetails(selected);
    const details = mapJobDetails(selected, detailResponses);

    const digest = buildDigest({
      tencentPreview: details,
      newTencentCount: 0,
      nowcoderDiff: prepareNowcoder(nowcoder.schedules, config.watchCompanies || [], nowMs),
      todayReminders: computeTodayReminders(reminders, nowMs),
      sourceStatus: {
        '腾讯校招': tencent.ok,
        '牛客校招日程': nowcoder.ok,
      },
      baseline: false,
      nowMs,
      title: `📋 每日早报 ${fmtLocal(nowMs).slice(0, 10)}`,
      academicLines: buildAcademicLines(deadlines, nowMs),
    });
    notification = { title: digest.title, markdown: digest.markdown };
  }

  if (DRY_RUN) {
    console.log(notification.title);
    console.log(notification.markdown);
    return;
  }

  const ret = await sendPushPlus(notification.title, notification.markdown);
  console.log(`已发送: ${notification.title}`);
  console.log(`PushPlus: ${ret.msg || 'success'}`);
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
