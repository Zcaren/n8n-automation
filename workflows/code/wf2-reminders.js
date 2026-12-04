const raw = ($input.first().json.stdout || '').replace(/\uFEFF/g, '');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  throw new Error('读取配置失败：' + e.message);
}

const config = data.config || {};
const reminders = Array.isArray((data.todos || {}).reminders) ? data.todos.reminders : [];
const state = data.state || {};
const nowMs = Date.now();

const res = computeDueReminders({
  reminders,
  sentReminders: state.sentReminders || {},
  lastCheckIso: state.lastReminderCheck || null,
  catchUpHours: config.catchUpHours || 24,
  nowMs,
});

const nextState = {
  version: 1,
  lastReminderCheck: new Date(nowMs).toISOString(),
  sentReminders: res.nextSentReminders,
};

return [{
  json: {
    dueCount: res.due.length,
    notification: res.notification,
    nextStateJson: JSON.stringify(nextState),
  },
}];
