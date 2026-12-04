// 纯函数库：提醒到期计算（Asia/Shanghai 固定 +08:00，无夏令时）。

const SH_OFFSET_MS = 8 * 3600 * 1000;
const REMINDER_TTL_MS = 60 * 24 * 3600 * 1000;
const DEFAULT_CHANNELS = ['wechat', 'desktop'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localParts(ms) {
  const d = new Date(ms + SH_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}

function localDayKey(ms) {
  const p = localParts(ms);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

function localIso(ms) {
  const p = localParts(ms);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}T${pad2(p.hh)}:${pad2(p.mm)}:00+08:00`;
}

function localTimeToday(nowMs, hh, mm) {
  const p = localParts(nowMs);
  return Date.UTC(p.y, p.m - 1, p.d, hh, mm, 0, 0) - SH_OFFSET_MS;
}

function parseHm(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return { hh, mm };
}

function parseMs(value) {
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function isoWeekdayToJs(weekday) {
  const w = Number(weekday);
  if (w === 7) return 0;
  if (w >= 1 && w <= 6) return w;
  return null;
}

function normalizeChannels(channels) {
  const list = Array.isArray(channels) ? channels : [];
  const valid = list.filter((c) => c === 'wechat' || c === 'desktop');
  return valid.length ? Array.from(new Set(valid)) : DEFAULT_CHANNELS.slice();
}

function pruneSent(sent, nowMs, ttlMs = REMINDER_TTL_MS) {
  const out = {};
  for (const [key, value] of Object.entries(sent || {})) {
    const at = Date.parse(value);
    // 无法解析时间的历史值不清理，避免误删去重键
    if (!Number.isFinite(at) || nowMs - at < ttlMs) out[key] = value;
  }
  return out;
}

function buildReminderNotification(dueItems, nowMs) {
  if (!dueItems.length) return null;
  const title = dueItems.length === 1 ? `⏰ ${dueItems[0].title}` : `⏰ ${dueItems.length} 条提醒`;
  const lines = dueItems.map(
    (it) => `- ${it.title}${it.detail ? '：' + it.detail : ''}${it.isCatchUp ? '（补发）' : ''}`,
  );
  const markdown = `## ${title}\n\n${lines.join('\n')}\n\n> ${localIso(nowMs)}`;
  const shortText =
    lines.slice(0, 4).join('\n') + (dueItems.length > 4 ? `\n… 等 ${dueItems.length} 条` : '');
  const channels = Array.from(new Set(dueItems.flatMap((it) => it.channels)));
  return { title, markdown, shortText, channels };
}

function computeDueReminders({ reminders, sentReminders, lastCheckIso, catchUpHours, nowMs }) {
  const sent = pruneSent(sentReminders, nowMs);
  const catchUpMs = (Number(catchUpHours) || 0) * 3600 * 1000;
  const parsedLast = parseMs(lastCheckIso);
  const start = parsedLast === null ? nowMs - 10 * 60 * 1000 : parsedLast;
  const due = [];

  const consider = (r, occurrenceMs) => {
    if (occurrenceMs === null || occurrenceMs > nowMs) return;
    if (nowMs - occurrenceMs > catchUpMs) return;
    const fireKey = `${r.id}@${localIso(occurrenceMs)}`;
    if (sent[fireKey]) return;
    due.push({
      id: r.id,
      title: r.title || '(未命名提醒)',
      detail: r.detail || '',
      isCatchUp: occurrenceMs <= start,
      fireKey,
      occurrenceIso: localIso(occurrenceMs),
      channels: normalizeChannels(r.channels),
    });
  };

  for (const r of Array.isArray(reminders) ? reminders : []) {
    if (!r || r.enabled === false || !r.id || !r.title) continue;
    if (r.repeat === 'once') {
      consider(r, parseMs(r.due));
    } else if (r.repeat === 'daily') {
      const hm = parseHm(r.time);
      if (hm) consider(r, localTimeToday(nowMs, hm.hh, hm.mm));
    } else if (r.repeat === 'weekly') {
      const hm = parseHm(r.time);
      const jsDay = isoWeekdayToJs(r.weekday);
      if (!hm || jsDay === null) continue;
      const occurrence = localTimeToday(nowMs, hm.hh, hm.mm);
      if (localParts(occurrence).dow !== jsDay) continue;
      consider(r, occurrence);
    }
  }

  const nextSentReminders = { ...sent };
  for (const item of due) nextSentReminders[item.fireKey] = new Date(nowMs).toISOString();

  return {
    due,
    notification: buildReminderNotification(due, nowMs),
    nextSentReminders: pruneSent(nextSentReminders, nowMs),
  };
}

function computeTodayReminders(reminders, nowMs) {
  const out = [];
  for (const r of Array.isArray(reminders) ? reminders : []) {
    if (!r || r.enabled === false || !r.title) continue;
    let hit = false;
    if (r.repeat === 'once') {
      const dueMs = parseMs(r.due);
      hit = dueMs !== null && localDayKey(dueMs) === localDayKey(nowMs);
    } else if (r.repeat === 'daily') {
      hit = true;
    } else if (r.repeat === 'weekly') {
      const jsDay = isoWeekdayToJs(r.weekday);
      hit = jsDay !== null && localParts(nowMs).dow === jsDay;
    }
    if (hit) out.push({ id: r.id, title: r.title, detail: r.detail || '', repeat: r.repeat, time: r.time || '' });
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SH_OFFSET_MS,
    DEFAULT_CHANNELS,
    localDayKey,
    localIso,
    computeDueReminders,
    computeTodayReminders,
    buildReminderNotification,
    pruneSent,
  };
}
