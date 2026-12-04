const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeDueReminders,
  computeTodayReminders,
} = require('../../lib/reminders-core.js');

const T = (s) => Date.parse(s);

test('once reminder fires within window', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: '交作业', repeat: 'once', due: '2026-12-04T12:30:00+08:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T12:20:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:30:30+08:00'),
  });
  assert.equal(r.due.length, 1);
  assert.equal(r.due[0].id, 'a');
});

test('daily reminder fires at its time', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'w', title: '喝水', repeat: 'daily', time: '15:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T14:50:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T15:00:05+08:00'),
  });
  assert.equal(r.due.length, 1);
});

test('weekly reminder fires only on its weekday', () => {
  const ok = computeDueReminders({
    reminders: [{ id: 'n', title: '写小说', repeat: 'weekly', weekday: 3, time: '20:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-02T19:50:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-02T20:00:10+08:00'),
  });
  assert.equal(ok.due.length, 1);

  const wrongDay = computeDueReminders({
    reminders: [{ id: 'n', title: '写小说', repeat: 'weekly', weekday: 3, time: '20:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T19:50:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T20:00:10+08:00'),
  });
  assert.equal(wrongDay.due.length, 0);
});

test('dedupe by fire key', () => {
  const key = 'a@2026-12-04T12:30:00+08:00';
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: 'x', repeat: 'once', due: '2026-12-04T12:30:00+08:00' }],
    sentReminders: { [key]: 'sent' },
    lastCheckIso: '2026-12-04T12:20:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:31:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('catch-up within 24h marks isCatchUp', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: 'x', repeat: 'once', due: '2026-12-03T20:00:00+08:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T12:00:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:30:00+08:00'),
  });
  assert.equal(r.due.length, 1);
  assert.equal(r.due[0].isCatchUp, true);
});

test('beyond catch-up window is skipped', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: 'x', repeat: 'once', due: '2026-12-02T20:00:00+08:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T12:00:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:30:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('computeTodayReminders includes daily and matching weekly', () => {
  const now = T('2026-12-02T09:00:00+08:00'); // Wednesday
  const out = computeTodayReminders(
    [
      { id: 'd', title: '每日', repeat: 'daily', time: '15:00' },
      { id: 'w', title: '每周', repeat: 'weekly', weekday: 3, time: '20:00' },
      { id: 'w2', title: '别的日子', repeat: 'weekly', weekday: 1, time: '20:00' },
      { id: 'o', title: '一次性今天', repeat: 'once', due: '2026-12-02T18:00:00+08:00' },
    ],
    now,
  );
  assert.deepEqual(out.map((r) => r.id).sort(), ['d', 'o', 'w']);
});
