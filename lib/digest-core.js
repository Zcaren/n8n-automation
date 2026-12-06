// 纯函数库：组装每日简报 Markdown 与桌面摘要。

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtLocalDate(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function citiesText(cities) {
  return String(cities || '').trim().replace(/\s+/g, '/');
}

function buildDigest({
  tencentPreview,
  newTencentCount,
  nowcoderDiff,
  todayReminders,
  sourceStatus,
  baseline,
  nowMs,
  title,
  academicLines,
}) {
  const date = fmtLocalDate(nowMs);
  const finalTitle = title || `📋 求职简报 ${date}`;
  const lines = [];
  lines.push(`# ${finalTitle}`);
  lines.push('');

  if (Array.isArray(academicLines) && academicLines.length) {
    lines.push('## ⏳ 学业提醒');
    lines.push('');
    lines.push(...academicLines);
    lines.push('');
  }

  lines.push('## ⏰ 今日提醒');
  lines.push('');
  if (todayReminders && todayReminders.length) {
    for (const r of todayReminders) {
      lines.push(`- ${r.title}${r.detail ? '：' + r.detail : ''}${r.time ? '（' + r.time + '）' : ''}`);
    }
  } else {
    lines.push('- 今天没有待办提醒');
  }
  lines.push('');

  lines.push('## 🏢 腾讯岗位精选');
  lines.push('');
  if (newTencentCount > 0) lines.push(`- 今日新增 ${newTencentCount} 个岗位`);
  if (baseline) lines.push('- 首次运行：已建立岗位基线；下面是代表性岗位');
  if (!tencentPreview || !tencentPreview.length) {
    lines.push('- 暂无新岗位');
  } else {
    for (const j of tencentPreview) {
      lines.push(
        `**${j.title}**${j.project ? '｜' + j.project : ''}${citiesText(j.cities) ? '｜' + citiesText(j.cities) : ''}`,
      );
      const desc = clip(j.desc, 120);
      const req = clip(j.request, 180);
      if (desc) lines.push(`【岗位职责】${desc}`);
      if (req) lines.push(`【任职要求】${req}`);
      lines.push('');
    }
  }
  lines.push('');

  lines.push('## 🗓️ 关注大厂网申日程');
  lines.push('');
  if (baseline) {
    lines.push('- 首次运行：已建立日程基线');
  } else if (!nowcoderDiff || !nowcoderDiff.length) {
    lines.push('- 暂无新日程');
  } else {
    for (const s of nowcoderDiff.slice(0, 20)) {
      const begin = fmtLocalDate(s.begin);
      const end = s.end ? fmtLocalDate(s.end) : '';
      let status;
      if (s.begin > nowMs) status = `${begin} 开始网申`;
      else if (s.end && s.end > nowMs) status = `网申中，截止 ${end}`;
      else if (s.end) status = `已截止（${end}）`;
      else status = `${begin} 开始网申`;
      lines.push(
        `- ${s.name}：${status}${s.cities && s.cities.length ? '｜' + s.cities.slice(0, 6).join('/') : ''}`,
      );
    }
    if (nowcoderDiff.length > 20) lines.push(`- …… 还有 ${nowcoderDiff.length - 20} 条`);
  }
  lines.push('');

  lines.push('## 🔌 数据源状态');
  lines.push('');
  for (const [name, ok] of Object.entries(sourceStatus || {})) {
    lines.push(`- ${ok ? '✅' : '⚠️'} ${name}${ok ? '正常' : '暂不可用'}`);
  }

  const markdown = lines.join('\n');
  const shortText = `今日提醒 ${(todayReminders || []).length} 条｜腾讯新增 ${newTencentCount || 0} 个｜精选 ${
    (tencentPreview || []).length
  } 个｜大厂新日程 ${baseline ? 0 : (nowcoderDiff || []).length} 条`;
  return { title: finalTitle, markdown, shortText };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildDigest, fmtLocalDate, clip };
}
