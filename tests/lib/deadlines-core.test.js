const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeDaysLeft,
  computeDeadlineReminders,
  buildDailyDigest,
  buildUpcomingDeadlineLines,
} = require('../../lib/deadlines-core.js');
const T = (s) => Date.parse(s);

test('computeDaysLeft 按本地日期计算', () => {
  assert.equal(computeDaysLeft(T('2026-12-12T09:00:00+08:00'), T('2026-12-05T23:59:00+08:00')), 7);
  assert.equal(computeDaysLeft(T('2026-12-06T00:01:00+08:00'), T('2026-12-05T23:59:00+08:00')), 1);
  assert.equal(computeDaysLeft(T('2026-12-05T23:59:00+08:00'), T('2026-12-05T08:00:00+08:00')), 0);
});

test('T-7 触发', () => {
  const r = computeDeadlineReminders({
    deadlines: [{ id: 'e', title: '考试', category: '考试', due: '2026-12-12T09:00:00+08:00' }],
    sent: {},
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.equal(r.due.length, 1);
  assert.equal(r.due[0].daysLeft, 7);
  assert.equal(r.nextSent['e@7d'] !== undefined, true);
});

test('非提醒日（T-5）不触发', () => {
  const r = computeDeadlineReminders({
    deadlines: [{ id: 'e', title: '考试', due: '2026-12-10T09:00:00+08:00' }],
    sent: {},
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('同一阶段去重', () => {
  const r = computeDeadlineReminders({
    deadlines: [{ id: 'e', title: '考试', due: '2026-12-12T09:00:00+08:00' }],
    sent: { 'e@7d': '2026-12-05T08:05:00.000Z' },
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('过期跳过，通知文案含分类与剩余天数', () => {
  const r = computeDeadlineReminders({
    deadlines: [
      { id: 'old', title: '过期', due: '2026-12-04T09:00:00+08:00' },
      { id: 'hw', title: '交大作业', category: '作业', due: '2026-12-05T23:00:00+08:00' },
    ],
    sent: {},
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.deepEqual(r.due.map((d) => d.id), ['hw']);
  assert.match(r.notification.markdown, /作业/);
  assert.match(r.notification.markdown, /今天截止/);
});

test('buildDailyDigest 每日都产出内容并列出最近截止', () => {
  const r = buildDailyDigest({
    deadlines: [
      { id: 'e', title: '游泳考试', category: '考试', due: '2026-12-10T23:59:00+08:00' },
      { id: 'hw', title: '交大作业', due: '2026-12-16T23:59:00+08:00' },
      { id: 'old', title: '过期事项', due: '2026-12-01T09:00:00+08:00' },
      { id: 'off', title: '已禁用', due: '2026-12-09T09:00:00+08:00', enabled: false },
    ],
    nowMs: T('2026-12-06T08:05:00+08:00'),
  });
  assert.match(r.title, /学业早报/);
  assert.match(r.title, /2026-12-06/);
  assert.match(r.markdown, /游泳考试/);
  assert.match(r.markdown, /还剩 4 天/);
  assert.match(r.markdown, /交大作业/);
  assert.doesNotMatch(r.markdown, /过期事项/);
  assert.doesNotMatch(r.markdown, /已禁用/);
});

test('buildDailyDigest 无未到期事项也给出内容', () => {
  const r = buildDailyDigest({ deadlines: [], nowMs: T('2026-12-06T08:05:00+08:00') });
  assert.match(r.markdown, /暂无未到期的学业事项/);
});

test('buildUpcomingDeadlineLines 按时间排序', () => {
  const lines = buildUpcomingDeadlineLines(
    [
      { id: 'a', title: '后到', due: '2026-12-16T23:59:00+08:00' },
      { id: 'b', title: '先到', due: '2026-12-10T23:59:00+08:00' },
    ],
    T('2026-12-06T08:05:00+08:00'),
  );
  assert.match(lines[0], /先到/);
  assert.match(lines[1], /后到/);
});

test('buildUpcomingDeadlineLines 排除已提醒项', () => {
  const lines = buildUpcomingDeadlineLines(
    [{ id: 'b', title: '先到', due: '2026-12-10T23:59:00+08:00' }],
    T('2026-12-06T08:05:00+08:00'),
    { excludeIds: new Set(['b']) },
  );
  assert.equal(lines.length, 0);
});
