const cfg = $('解析配置').first().json || {};
const sourcesFile = cfg.sources || {};
const sources = Array.isArray(sourcesFile.sources)
  ? sourcesFile.sources
  : Array.isArray(sourcesFile)
    ? sourcesFile
    : [];
const state = cfg.state || {};
const previousLatest = cfg.latest && Array.isArray(cfg.latest.items) ? cfg.latest.items : [];
const inputs = $input.all();

const results = sources
  .map((s, i) => {
    if (!s || s.enabled === false) return null;
    let item = inputs[i] || {};
    if (item.pairedItem && typeof item.pairedItem.index === 'number') {
      const paired = inputs[item.pairedItem.index];
      if (paired) item = paired;
    }
    const j = item.json || {};
    if (j.error) {
      return {
        sourceId: s.id,
        sourceName: s.name || s.id,
        ok: false,
        error: String((j.error && (j.error.message || j.error)) || '抓取失败'),
        items: [],
      };
    }
    const html = typeof j.data === 'string' ? j.data : typeof j.body === 'string' ? j.body : '';
    return parseNoticesForSource(s, html);
  })
  .filter(Boolean);

const nowMs = Date.now();
const diff = diffNotices({
  sourceResults: results,
  seen: state.seen || {},
  previousLatest,
  nowMs,
});
const nextState = { version: 1, seen: diff.nextSeen };
const latestDoc = { version: 1, updatedAt: new Date(nowMs).toISOString(), items: diff.latestItems };
const notification = diff.newItems.length
  ? buildNoticeNotification(diff.newItems, nowMs, diff.warnings)
  : null;

return [{
  json: {
    newCount: diff.newItems.length,
    notification,
    warnings: diff.warnings,
    nextStateJson: JSON.stringify(nextState),
    latestJson: JSON.stringify(latestDoc),
  },
}];
