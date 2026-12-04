const inputItem = $('解析输入').first().json;
const items = $input.all().map((i) => i.json);
const tencentItem = items.find((i) => i._source === 'tencent') || { jobs: [], ok: false };
const nowcoderItem = items.find((i) => i._source === 'nowcoder') || { schedules: [], ok: false };
const detailsItem = items.find((i) => i._source === 'details') || { details: [] };
const nowMs = Date.now();

const diff = diffJobs({
  state: inputItem.state,
  tencentJobs: tencentItem.jobs || [],
  nowcoderSchedules: nowcoderItem.schedules || [],
  watchCompanies: (inputItem.config && inputItem.config.watchCompanies) || [],
  nowMs,
});

const todayReminders = computeTodayReminders(inputItem.reminders || [], nowMs);
const digest = buildDigest({
  tencentPreview: detailsItem.details || [],
  newTencentCount: diff.newTencent.length,
  nowcoderDiff: diff.newNowcoder,
  todayReminders,
  sourceStatus: {
    '腾讯校招': tencentItem.ok !== false,
    '牛客校招日程': nowcoderItem.ok !== false,
  },
  baseline: diff.baseline,
  nowMs,
});

return [{
  json: {
    notification: {
      title: digest.title,
      markdown: digest.markdown,
      shortText: digest.shortText,
      channels: ['wechat', 'desktop'],
    },
    nextStateJson: JSON.stringify(diff.nextState),
  },
}];
