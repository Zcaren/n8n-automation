// 纯函数库：竞赛/校园通知的解析、去重与文案（v1 支持数学建模官网）。

const NT_SEEN_TTL_MS = 180 * 24 * 3600 * 1000;

function ntPad2(n) {
  return String(n).padStart(2, '0');
}

function ntFmtDateTime(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${ntPad2(d.getUTCMonth() + 1)}-${ntPad2(d.getUTCDate())} ${ntPad2(
    d.getUTCHours(),
  )}:${ntPad2(d.getUTCMinutes())}`;
}

function ntDecodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return '';
      }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 16));
      } catch {
        return '';
      }
    })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function ntClean(s) {
  const noTags = String(s || '').replace(/<[^>]*>/g, ' ');
  return ntDecodeEntities(noTags).replace(/\s+/g, ' ').trim();
}

function ntAbsoluteUrl(href, baseUrl) {
  const h = String(href || '');
  if (/^https?:\/\//i.test(h)) return h;
  // n8n Code 节点的沙箱里没有 URL 全局对象，这里手工拼接
  const m = /^(https?:\/\/[^/]+)/i.exec(String(baseUrl || ''));
  const origin = m ? m[1] : 'https://www.mcm.edu.cn';
  return origin + (h.startsWith('/') ? h : '/' + h);
}

function parseMcmNotices(html, baseUrl) {
  const out = [];
  const seen = new Set();
  const re =
    /<a[^>]+href=["']([^"']*\/html_cn\/node\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>(?:&nbsp;|\s|&#160;)*\((\d{2})-(\d{2})-(\d{2})\)/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const url = ntAbsoluteUrl(m[1], baseUrl);
    if (!url || seen.has(url)) continue;
    const title = ntClean(m[2]);
    if (!title) continue;
    seen.add(url);
    out.push({ title, url, date: `20${m[3]}-${m[4]}-${m[5]}` });
  }
  return out;
}

function parseNoticesForSource(source, html) {
  if (!source || !source.id) {
    return { sourceId: '', sourceName: '', ok: false, error: '无效源配置', items: [] };
  }
  const name = source.name || source.id;
  try {
    let items = [];
    if (source.id === 'mcm') items = parseMcmNotices(html, source.url || '');
    else throw new Error('暂无该源解析器: ' + source.id);
    return { sourceId: source.id, sourceName: name, ok: true, error: '', items };
  } catch (e) {
    return {
      sourceId: source.id,
      sourceName: name,
      ok: false,
      error: String((e && e.message) || e),
      items: [],
    };
  }
}

function diffNotices({ sourceResults, seen, previousLatest, nowMs, maxLatest = 50 }) {
  const prevSeen = {};
  for (const [key, value] of Object.entries(seen || {})) {
    const at = Date.parse(value);
    if (!Number.isFinite(at) || nowMs - at < NT_SEEN_TTL_MS) prevSeen[key] = value;
  }
  const firstRun = Object.keys(prevSeen).length === 0;
  const nextSeen = { ...prevSeen };
  const newItems = [];
  const warnings = [];
  const latest = new Map();

  for (const r of Array.isArray(sourceResults) ? sourceResults : []) {
    if (!r) continue;
    if (!r.ok) {
      warnings.push(`${r.sourceName || r.sourceId || '未知源'}：${r.error || '抓取失败'}`);
      for (const it of (previousLatest || []).filter((x) => x && x.sourceId === r.sourceId)) {
        latest.set(`${it.sourceId}:${it.url}`, it);
      }
      continue;
    }
    for (const it of r.items || []) {
      const key = `${r.sourceId}:${it.url}`;
      latest.set(key, {
        sourceId: r.sourceId,
        sourceName: r.sourceName,
        title: it.title,
        url: it.url,
        date: it.date,
      });
      if (!nextSeen[key]) {
        nextSeen[key] = new Date(nowMs).toISOString();
        // 首次运行只建立基线，不把历史通知当作新通知推送
        if (!firstRun) {
          newItems.push({
            sourceId: r.sourceId,
            sourceName: r.sourceName,
            title: it.title,
            url: it.url,
            date: it.date,
          });
        }
      }
    }
  }

  const latestItems = Array.from(latest.values())
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, maxLatest);

  return { newItems, nextSeen, latestItems, warnings, firstRun };
}

function buildNoticeNotification(items, nowMs, warnings) {
  if (!items || !items.length) return null;
  const first = items[0];
  const title =
    items.length === 1
      ? `📢 竞赛通知：${first.title.slice(0, 30)}${first.title.length > 30 ? '…' : ''}`
      : `📢 ${items.length} 条竞赛通知`;
  const lines = [`# ${title}`, ''];
  for (const it of items) {
    lines.push(`- **${it.title}**`);
    lines.push(`  ${it.sourceName || ''}｜${it.date || ''}`);
    if (it.url) lines.push(`  ${it.url}`);
    lines.push('');
  }
  if (warnings && warnings.length) lines.push(`> ⚠️ ${warnings.join('；')}`);
  lines.push(`> ${ntFmtDateTime(nowMs)}`);

  const shortText =
    items
      .slice(0, 3)
      .map((it) => it.title)
      .join('；') + (items.length > 3 ? `；等 ${items.length} 条` : '');

  return { title, markdown: lines.join('\n'), shortText, channels: ['wechat', 'desktop'] };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseMcmNotices,
    parseNoticesForSource,
    diffNotices,
    buildNoticeNotification,
  };
}
