const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeTencentResponse,
  extractInitialState,
  extractNowcoderSchedules,
  normalizeNowcoderSchedules,
  filterWatchCompanies,
  diffJobs,
  selectRepresentativeJobs,
  mapJobDetails,
} = require('../../lib/sources-core.js');

test('normalizeTencentResponse maps positionList', () => {
  const out = normalizeTencentResponse({
    data: {
      positionList: [
        { postId: '1', positionTitle: 'AI应用工程师', projectName: '实习生', workCities: '深圳 北京', bgs: 'CSIG' },
      ],
    },
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'AI应用工程师');
  assert.equal(out[0].postId, '1');
});

test('normalizeTencentResponse tolerates errors', () => {
  assert.deepEqual(normalizeTencentResponse({ error: { message: 'x' } }), []);
  assert.deepEqual(normalizeTencentResponse(null), []);
});

test('extractInitialState handles braces inside strings', () => {
  const html = '<script>window.__INITIAL_STATE__={"a":"x}y","b":{"c":1}};</script>';
  assert.deepEqual(extractInitialState(html), { a: 'x}y', b: { c: 1 } });
});

test('extractNowcoderSchedules finds nested scheduleData', () => {
  const state = {
    pageProps: {
      scheduleData: {
        datas: [
          { companyId: 1, name: '腾讯', wangshenBeginDate: 1000, wangshenEndDate: 2000, cityList: ['深圳'] },
        ],
      },
    },
  };
  const html = 'window.__INITIAL_STATE__=' + JSON.stringify(state) + ';';
  const datas = extractNowcoderSchedules(html);
  assert.equal(datas.length, 1);
  assert.equal(datas[0].name, '腾讯');
});

test('filterWatchCompanies matches fuzzy names', () => {
  const list = [{ name: '腾讯科技' }, { name: '小卖部' }];
  assert.equal(filterWatchCompanies(list, ['腾讯']).length, 1);
});

test('diffJobs baseline marks seen but reports nothing', () => {
  const r = diffJobs({
    state: null,
    tencentJobs: [{ postId: '1', title: 'A' }],
    nowcoderSchedules: [],
    watchCompanies: ['腾讯'],
    nowMs: Date.parse('2026-12-04T08:00:00+08:00'),
  });
  assert.equal(r.baseline, true);
  assert.equal(r.newTencent.length, 0);
  assert.equal(r.nextState.initialized, true);
  assert.ok(r.nextState.sentJobs.tencent['1']);
});

test('diffJobs reports only unseen jobs afterwards and prunes older than 60d', () => {
  const now = Date.parse('2026-12-04T08:00:00+08:00');
  const state = {
    initialized: true,
    sentJobs: {
      tencent: {
        '1': new Date(now).toISOString(),
        '99': new Date(now - 70 * 864e5).toISOString(),
      },
      nowcoder: {},
    },
  };
  const r = diffJobs({
    state,
    tencentJobs: [{ postId: '1', title: 'A' }, { postId: '2', title: 'B' }],
    nowcoderSchedules: [],
    watchCompanies: [],
    nowMs: now,
  });
  assert.deepEqual(r.newTencent.map((j) => j.postId), ['2']);
  assert.ok(!r.nextState.sentJobs.tencent['99']);
  assert.ok(r.nextState.sentJobs.tencent['2']);
});

test('selectRepresentativeJobs 优先核心岗位标题并去重', () => {
  const jobs = [
    { postId: '1', title: 'AI应用工程师', project: '实习' },
    { postId: '2', title: '后端开发工程师', project: '' },
    { postId: '3', title: 'Agent开发工程师', project: '' },
    { postId: '4', title: 'AI应用工程师', project: '另一个项目' },
    { postId: '5', title: '算法工程师', project: '' },
  ];
  const out = selectRepresentativeJobs(jobs, {
    maxTencentJobs: 3,
    preferKeywords: ['AI', 'Agent', '算法'],
    priorityTitles: ['AI应用工程师', 'Agent开发工程师'],
  });
  assert.deepEqual(out.map((j) => j.postId), ['1', '3', '5']);
});

test('mapJobDetails 按 postId 合并详情并兼容 topic 字段', () => {
  const out = mapJobDetails(
    [
      { postId: '1', title: 'AI应用工程师', project: '实习', cities: '深圳' },
      { postId: '2', title: 'Agent开发工程师', project: '', cities: '北京' },
    ],
    [
      { data: { postId: 1, desc: '岗位职责', request: '任职要求' } },
      { data: { postId: '2', topicDetail: '课题内容', topicRequirement: '课题要求' } },
    ],
  );
  assert.equal(out[0].desc, '岗位职责');
  assert.equal(out[0].request, '任职要求');
  assert.equal(out[0].ok, true);
  assert.equal(out[1].desc, '课题内容');
  assert.equal(out[1].request, '课题要求');
  assert.equal(out[1].ok, true);
});
