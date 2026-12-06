// 纯函数库：学业截止日期的多级提醒计算（Asia/Shanghai 固定 +08:00，无夏令时）。

const DL_OFFSET_MS = 8 * 3600 * 1000;
const DL_SENT_TTL_MS = 180 * 24 * 3600 * 1000;
const DL_DEFAULT_REMIND_DAYS = [7, 3, 1, 0];
const DL_DEFAULT_CHANNELS = ['wechat', 'desktop'];

function dlPad2(n) {
  return String(n).padStart(2, '0');
}

function dlLocalParts(ms) {
  const d = new Date(ms + DL_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}

function dlFmtDateTime(ms) {
  const p = dlLocalParts(ms);
  return `${p.y}-${dlPad2(p.m)}-${dlPad2(p.d)} ${dlPad2(p.hh)}:${dlPad2(p.mm)}`;
}

function dlWeekday(ms) {
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return names[dlLocalParts(ms).dow];
}

function dlParseMs(value) {
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function dlLocalDayNumber(ms) {
  return Math.floor((ms + DL_OFFSET_MS) / 86400000);
}

function computeDaysLeft(dueMs, nowMs) {
  return dlLocalDayNumber(dueMs) - dlLocalDayNumber(nowMs);
}

function dlNormalizeChannels(channels) {
  const list = Array.isArray(channels) ? channels : [];
  const valid = list.filter((c) => c === 'wechat' || c === 'desktop');
  return valid.length ? Array.from(new Set(valid)) : DL_DEFAULT_CHANNELS.slice();
}

function pruneDeadlineSent(sent, nowMs, ttlMs = DL_SENT_TTL_MS) {
  const out = {};
  for (const [key, value] of Object.entries(sent || {})) {
    const at = Date.parse(value);
    // 无法解析时间的历史值不清理，避免误删去重键
    if (!Number.isFinite(at) || nowMs - at < ttlMs) out[key] = value;
  }
  return out;
}

function buildDeadlineNotification(items, nowMs) {
  if (!items.length) return null;
  const title =
    items.length === 1
      ? `⏳ 学业截止提醒：${items[0].title}`
      : `⏳ ${items.length} 项学业截止提醒`;
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  for (const it of items) {
    const when = it.daysLeft === 0 ? '今天截止' : `还剩 ${it.daysLeft} 天`;
    lines.push(`## 【${it.category || '其他'}】${it.title}`);
    lines.push(`- 截止：${dlFmtDateTime(it.dueMs)}（${dlWeekday(it.dueMs)}）｜${when}`);
    if (it.detail) lines.push(`- 备注：${it.detail}`);
    if (it.link) lines.push(`- 链接：${it.link}`);
    lines.push('');
  }
  lines.push(`> ${dlFmtDateTime(nowMs)}`);

  const shortText =
    items
      .map((it) => `${it.title}（${it.daysLeft === 0 ? '今天截止' : '还剩' + it.daysLeft + '天'}）`)
      .slice(0, 3)
      .join('；') + (items.length > 3 ? `；等 ${items.length} 项` : '');

  const channels = Array.from(new Set(items.flatMap((it) => it.channels)));
  return { title, markdown: lines.join('\n'), shortText, channels };
}

function computeDeadlineReminders({ deadlines, sent, nowMs }) {
  const prev = pruneDeadlineSent(sent, nowMs);
  const due = [];

  for (const d of Array.isArray(deadlines) ? deadlines : []) {
    if (!d || d.enabled === false || !d.id || !d.title) continue;
    const dueMs = dlParseMs(d.due);
    if (dueMs === null || dueMs < nowMs) continue;

    const daysLeft = computeDaysLeft(dueMs, nowMs);
    const remindDays =
      Array.isArray(d.remindDays) && d.remindDays.length
        ? d.remindDays.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
        : DL_DEFAULT_REMIND_DAYS;
    if (!remindDays.includes(daysLeft)) continue;

    const fireKey = `${d.id}@${daysLeft}d`;
    if (prev[fireKey]) continue;

    due.push({
      id: d.id,
      title: d.title,
      category: d.category || '其他',
      due: d.due,
      dueMs,
      daysLeft,
      detail: d.detail || '',
      link: d.link || '',
      channels: dlNormalizeChannels(d.channels),
      fireKey,
    });
  }

  due.sort((a, b) => a.daysLeft - b.daysLeft || a.dueMs - b.dueMs);

  const nextSent = { ...prev };
  for (const it of due) nextSent[it.fireKey] = new Date(nowMs).toISOString();

  return {
    due,
    nextSent: pruneDeadlineSent(nextSent, nowMs),
    notification: buildDeadlineNotification(due, nowMs),
  };
}

// 最近截止一览：按到期时间排序，跳过过期/禁用/无效项。
function buildUpcomingDeadlineLines(deadlines, nowMs, { limit = 5, excludeIds = new Set() } = {}) {
  return (Array.isArray(deadlines) ? deadlines : [])
    .filter((d) => d && d.enabled !== false && d.title && d.due)
    .filter((d) => !excludeIds.has(String(d.id || '')))
    .map((d) => {
      const dueMs = dlParseMs(d.due);
      if (dueMs === null || dueMs < nowMs) return null;
      return { title: d.title, dueMs, daysLeft: computeDaysLeft(dueMs, nowMs) };
    })
    .filter(Boolean)
    .sort((a, b) => a.dueMs - b.dueMs)
    .slice(0, limit)
    .map(
      (it) =>
        `- ${it.title}：${it.daysLeft === 0 ? '今天截止' : '还剩 ' + it.daysLeft + ' 天'}（${dlFmtDateTime(
          it.dueMs,
        )} ${dlWeekday(it.dueMs)}）`,
    );
}

// 每天 08:05 的云端早报：即使没有提醒阶段也有内容可发。
function buildDailyDigest({ deadlines, nowMs, limit = 5 }) {
  const title = `📅 学业早报 ${dlFmtDateTime(nowMs).slice(0, 10)}`;
  const lines = buildUpcomingDeadlineLines(deadlines, nowMs, { limit });
  const body = [`# ${title}`, '', '## ⏰ 最近截止', ''];
  if (lines.length) body.push(...lines);
  else body.push('- 暂无未到期的学业事项');
  body.push('', `> ${dlFmtDateTime(nowMs)} ${dlWeekday(nowMs)}`);
  return { title, markdown: body.join('\n') };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DL_DEFAULT_REMIND_DAYS,
    DL_DEFAULT_CHANNELS,
    computeDaysLeft,
    computeDeadlineReminders,
    buildDeadlineNotification,
    buildUpcomingDeadlineLines,
    buildDailyDigest,
    pruneDeadlineSent,
  };
}
