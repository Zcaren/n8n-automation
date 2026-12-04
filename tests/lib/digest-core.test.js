const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDigest } = require('../../lib/digest-core.js');

const T = (s) => Date.parse(s);

test('buildDigest includes sections and counts', () => {
  const d = buildDigest({
    tencentDiff: [{ title: 'AI应用工程师', project: '实习生', cities: '深圳' }],
    nowcoderDiff: [{ name: '腾讯', begin: T('2027-03-01T00:00:00+08:00'), cities: ['深圳', '北京'] }],
    todayReminders: [{ title: '写小说', time: '20:00' }],
    sourceStatus: { '腾讯校招': true, '牛客校招日程': false },
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.title, /求职简报/);
  assert.match(d.markdown, /AI应用工程师/);
  assert.match(d.markdown, /腾讯/);
  assert.match(d.markdown, /⚠️ 牛客校招日程/);
  assert.match(d.shortText, /腾讯新岗位 1/);
});

test('buildDigest baseline note suppresses job counts', () => {
  const d = buildDigest({
    tencentDiff: [],
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: { '腾讯校招': true, '牛客校招日程': true },
    baseline: true,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.markdown, /首次运行/);
  assert.match(d.shortText, /腾讯新岗位 0/);
});

test('buildDigest handles empty content', () => {
  const d = buildDigest({
    tencentDiff: [],
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: {},
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.markdown, /今天没有待办提醒/);
  assert.match(d.markdown, /暂无新岗位/);
  assert.match(d.markdown, /暂无新日程/);
});
