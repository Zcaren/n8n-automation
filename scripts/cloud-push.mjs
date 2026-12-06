// GitHub Actions 云端推送：每天 08:05（Asia/Shanghai）由 GitHub 服务器运行。
// 只负责发微信（PushPlus），不依赖本地电脑开机/联网。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  computeDeadlineReminders,
  computeDaysLeft,
  buildDailyDigest,
  buildUpcomingDeadlineLines,
} = require('../lib/deadlines-core.js');

const PUSHPLUS_URL = 'https://www.pushplus.plus/send';
const FORCE_TEST = process.env.FORCE_TEST === '1' || process.env.FORCE_TEST === 'true';
const DRY_RUN = process.env.DRY_RUN === '1' || process.argv.includes('--dry-run');

function readDeadlines() {
  const doc = JSON.parse(readFileSync(new URL('../data/deadlines.json', import.meta.url), 'utf8'));
  return Array.isArray(doc.deadlines) ? doc.deadlines : [];
}

function fmtLocal(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getUTCDay()];
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(
    d.getUTCMinutes(),
  )} ${wd}`;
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
      }\n\n> 收到这条说明 GitHub Actions → PushPlus 链路正常，08:05 的提醒以后由云端发送。`,
    };
  } else {
    const res = computeDeadlineReminders({ deadlines, sent: {}, nowMs });
    if (res.due.length) {
      notification = res.notification;
      // 提醒日顺便附上其他最近截止，避免信息断层。
      const others = buildUpcomingDeadlineLines(deadlines, nowMs, {
        excludeIds: new Set(res.due.map((it) => String(it.id))),
      });
      if (others.length) {
        notification.markdown += `\n## 📅 其他最近截止\n\n${others.join('\n')}\n`;
      }
    } else {
      // 非提醒日也发一封「学业早报」，保证每天 08:05 都有消息。
      notification = buildDailyDigest({ deadlines, nowMs });
    }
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
