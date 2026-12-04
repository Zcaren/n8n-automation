const item = $input.first().json || {};
if (typeof item.data !== 'string' || !item.data) {
  return [{ json: { _source: 'nowcoder', schedules: [], ok: false } }];
}
try {
  const datas = extractNowcoderSchedules(item.data);
  return [{ json: { _source: 'nowcoder', schedules: normalizeNowcoderSchedules(datas), ok: true } }];
} catch (e) {
  return [{ json: { _source: 'nowcoder', schedules: [], ok: false, error: e.message } }];
}
