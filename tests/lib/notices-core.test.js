const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMcmNotices, diffNotices, buildNoticeNotification } = require('../../lib/notices-core.js');

const HTML = `
<a href="/html_cn/node/aaa.html">关于2026年竞赛第一次通知</a> (26-03-24) &nbsp;&nbsp;
<a href="/html_cn/node/bbb.html">2026年竞赛第二次通知</a> (26-09-15) &nbsp;&nbsp;
<a href="/html_cn/node/aaa.html">重复链接</a> (26-03-24) &nbsp;&nbsp;
`;

test('parseMcmNotices 解析标题/链接/日期并去重', () => {
  const items = parseMcmNotices(HTML, 'https://www.mcm.edu.cn/html_cn/block/x.html');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '关于2026年竞赛第一次通知');
  assert.equal(items[0].url, 'https://www.mcm.edu.cn/html_cn/node/aaa.html');
  assert.equal(items[0].date, '2026-03-24');
});

test('首次运行只建基线不推送；第二次出现新链接才推送', () => {
  const first = diffNotices({
    sourceResults: [{ sourceId: 'mcm', sourceName: '数学建模', ok: true, items: parseMcmNotices(HTML, 'https://www.mcm.edu.cn/') }],
    seen: {},
    previousLatest: [],
    nowMs: Date.parse('2026-12-05T08:10:00+08:00'),
  });
  assert.equal(first.newItems.length, 0);
  assert.equal(first.latestItems.length, 2);

  const second = diffNotices({
    sourceResults: [{
      sourceId: 'mcm',
      sourceName: '数学建模',
      ok: true,
      items: parseMcmNotices(HTML + '<a href="/html_cn/node/ccc.html">新通知</a> (26-12-04) &nbsp;', 'https://www.mcm.edu.cn/'),
    }],
    seen: first.nextSeen,
    previousLatest: first.latestItems,
    nowMs: Date.parse('2026-12-05T08:10:00+08:00'),
  });
  assert.equal(second.newItems.length, 1);
  assert.equal(second.newItems[0].title, '新通知');
});

test('源失败时保留旧看板数据并记录告警', () => {
  const prev = [{ sourceId: 'mcm', sourceName: '数学建模', title: '旧通知', url: 'https://x', date: '2026-11-01' }];
  const r = diffNotices({
    sourceResults: [{ sourceId: 'mcm', sourceName: '数学建模', ok: false, error: 'timeout', items: [] }],
    seen: { 'mcm:https://x': '2026-11-02T00:00:00.000Z' },
    previousLatest: prev,
    nowMs: Date.parse('2026-12-05T08:10:00+08:00'),
  });
  assert.equal(r.latestItems.length, 1);
  assert.match(r.warnings[0], /timeout/);
});

test('通知文案包含标题与链接', () => {
  const n = buildNoticeNotification(
    [{ sourceName: '数学建模', title: '新通知', url: 'https://x', date: '2026-12-04' }],
    Date.parse('2026-12-05T08:10:00+08:00'),
  );
  assert.match(n.title, /通知/);
  assert.match(n.markdown, /https:\/\/x/);
});
