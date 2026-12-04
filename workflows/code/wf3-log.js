const pick = (name) => {
  try {
    return $(name).all().map((i) => i.json);
  } catch (e) {
    return [];
  }
};

let trigger = {};
try {
  trigger = $('被调用时执行').first().json;
} catch (e) {}

const log = {
  at: new Date().toISOString(),
  title: trigger.title || '',
  channels: trigger.channels || '',
  pushplus: pick('PushPlus 微信'),
  desktop: pick('桌面通知'),
};
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

return [{
  json: {
    logJson: JSON.stringify(log),
    logPath: '/data/logs/' + stamp + '.json',
  },
}];
