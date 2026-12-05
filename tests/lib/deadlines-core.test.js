const test = require('node:test');
const assert = require('node:assert/strict');
const { computeDaysLeft, computeDeadlineReminders } = require('../../lib/deadlines-core.js');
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
