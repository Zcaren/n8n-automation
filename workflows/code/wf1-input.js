const raw = ($input.first().json.stdout || '')
  .split(String.fromCharCode(0xfeff))
  .join('');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  throw new Error('读取配置失败：' + e.message + '；原始内容前 200 字：' + raw.slice(0, 200));
}

return [{
  json: {
    _source: 'input',
    config: data.config || {},
    reminders: Array.isArray((data.todos || {}).reminders) ? data.todos.reminders : [],
    state: data.state || null,
  },
}];
