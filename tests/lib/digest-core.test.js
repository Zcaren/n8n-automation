const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDigest } = require('../../lib/digest-core.js');

const T = (s) => Date.parse(s);

test('buildDigest renders representative jobs with requirements', () => {
  const d = buildDigest({
    tencentPreview: [
      {
        title: 'AI应用工程师',
        project: '应届毕业生',
        cities: '深圳总部 北京 上海',
        desc: '负责AI应用产品的开发与交付，将大模型能力转化为面向用户的产品功能。',
        request: '熟练使用AI编程工具，了解RAG技术原理。',
      },
    ],
    newTencentCount: 1,
    nowcoderDiff: [{ name: '腾讯', begin: T('2027-03-01T00:00:00+08:00'), cities: ['深圳', '北京'] }],
    todayReminders: [{ title: '写小说', time: '20:00' }],
    sourceStatus: { '腾讯校招': true, '牛客校招日程': false },
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.title, /求职简报/);
  assert.match(d.markdown, /AI应用工程师/);
  assert.match(d.markdown, /岗位职责/);
  assert.match(d.markdown, /任职要求/);
  assert.match(d.markdown, /RAG技术/);
  assert.match(d.markdown, /今日新增 1 个岗位/);
  assert.match(d.markdown, /⚠️ 牛客校招日程/);
  assert.match(d.shortText, /精选 1 个/);
});

test('buildDigest baseline note still shows preview', () => {
  const d = buildDigest({
    tencentPreview: [{ title: 'Agent开发工程师', project: '应届毕业生', cities: '深圳', desc: '', request: '' }],
    newTencentCount: 0,
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: { '腾讯校招': true, '牛客校招日程': true },
    baseline: true,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.markdown, /首次运行/);
  assert.match(d.markdown, /Agent开发工程师/);
});

test('buildDigest handles empty content', () => {
  const d = buildDigest({
    tencentPreview: [],
    newTencentCount: 0,
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: {},
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.markdown, /今天没有待办提醒/);
  assert.match(d.markdown, /暂无新岗位/);
  assert.match(d.markdown, /暂无新日程/);
});

test('buildDigest truncates long requirement text', () => {
  const long = '要求'.repeat(500);
  const d = buildDigest({
    tencentPreview: [{ title: 'X', project: '', cities: '', desc: long, request: long }],
    newTencentCount: 0,
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: {},
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.ok(d.markdown.length < 3000);
  assert.match(d.markdown, /…/);
});

test('buildDigest 网申日程区分未开始/进行中/已截止', () => {
  const d = buildDigest({
    tencentPreview: [],
    newTencentCount: 0,
    nowcoderDiff: [
      { name: '快手', begin: T('2026-08-12T00:00:00+08:00'), end: T('2026-12-31T00:00:00+08:00'), cities: ['北京'] },
      { name: '腾讯', begin: T('2027-03-01T00:00:00+08:00'), end: T('2027-04-01T00:00:00+08:00'), cities: ['深圳'] },
      { name: '百度', begin: T('2026-06-01T00:00:00+08:00'), end: T('2026-07-01T00:00:00+08:00'), cities: [] },
    ],
    todayReminders: [],
    sourceStatus: {},
    baseline: false,
    nowMs: T('2026-12-06T08:05:00+08:00'),
  });
  assert.match(d.markdown, /快手：网申中，截止 2026-12-31/);
  assert.match(d.markdown, /腾讯：2027-03-01 开始网申/);
  assert.match(d.markdown, /百度：已截止（2026-07-01）/);
});

test('buildDigest 支持自定义标题与学业提醒段落', () => {
  const d = buildDigest({
    tencentPreview: [],
    newTencentCount: 0,
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: {},
    baseline: false,
    nowMs: T('2026-12-06T08:05:00+08:00'),
    title: '📋 每日早报 2026-12-06',
    academicLines: ['- **游泳考试**：还剩 4 天'],
  });
  assert.match(d.title, /每日早报/);
  assert.match(d.markdown, /## ⏳ 学业提醒/);
  assert.match(d.markdown, /游泳考试/);
  assert.ok(d.markdown.indexOf('学业提醒') < d.markdown.indexOf('今日提醒'));
});
