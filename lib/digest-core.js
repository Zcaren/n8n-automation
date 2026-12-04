// 纯函数库：组装每日简报 Markdown 与桌面摘要。

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtLocalDate(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function buildDigest({ tencentDiff, nowcoderDiff, todayReminders, sourceStatus, baseline, nowMs }) {
  const date = fmtLocalDate(nowMs);
  const title = `📋 求职简报 ${date}`;
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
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
  lines.push('## 🏢 腾讯校招新岗位');
  lines.push('');
  if (baseline) {
    lines.push('- 首次运行：已建立岗位基线，后续只推送新增');
  } else if (!tencentDiff || !tencentDiff.length) {
    lines.push('- 暂无新岗位');
  } else {
    for (const j of tencentDiff.slice(0, 20)) {
      lines.push(`- ${j.title}${j.project ? '｜' + j.project : ''}${j.cities ? '｜' + j.cities : ''}`);
    }
    if (tencentDiff.length > 20) lines.push(`- …… 还有 ${tencentDiff.length - 20} 条`);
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
      lines.push(
        `- ${s.name}：${fmtLocalDate(s.begin)} 开始网申${
          s.cities && s.cities.length ? '｜' + s.cities.slice(0, 6).join('/') : ''
        }`,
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
  const shortText = `今日提醒 ${(todayReminders || []).length} 条｜腾讯新岗位 ${
    baseline ? 0 : (tencentDiff || []).length
  } 个｜大厂新日程 ${baseline ? 0 : (nowcoderDiff || []).length} 条`;
  return { title, markdown, shortText };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildDigest, fmtLocalDate };
}
