const raw = ($input.first().json.stdout || '').replace(/﻿/g, '');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  throw new Error('读取截止数据失败：' + e.message);
}

const file = data.deadlines || {};
const deadlines = Array.isArray(file.deadlines) ? file.deadlines : Array.isArray(file) ? file : [];
const state = data.state || {};
const nowMs = Date.now();

const res = computeDeadlineReminders({ deadlines, sent: state.sent || {}, nowMs });
const nextState = { version: 1, sent: res.nextSent };

return [{
  json: {
    dueCount: res.due.length,
    notification: res.notification,
    nextStateJson: JSON.stringify(nextState),
  },
}];
