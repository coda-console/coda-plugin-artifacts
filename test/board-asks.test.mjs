// 「请助手做」白板的每个词一道考题：词表（editor-kit/src/ask/board.ts）、做法（技能 board 的 references/asks.md）、判法（support/board-asks.mjs）三处对得上，少一处就红；每个判法一份做对的、几份做错的。
// 说着的是哪一类、外面一圈、眼下有没有用（lib/board/useful.mjs），和「给我几颗旋钮」那几块面板也在这里。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { kindOf, outer, useful } from '../plugin/lib/board/useful.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import * as shipped from '../plugin/lib/oa/asks.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { board, edges, judge, judged, judgeDials, panelFor, sections } from './support/board-asks.mjs';
import { editorSource } from './support/editor.mjs';
import { tempDir } from './support/mock-coda.mjs';

const run = promisify(execFile), TRY = fileURLToPath(new URL('../plugin/skills/board/scripts/try-proposal.mjs', import.meta.url));
const { all, check } = boardFormat.asks;

test('词表自己没有毛病；插件里那一份和源码是同一份', async () => {
  const source = await editorSource()('editor-kit/src/ask/board');
  assert.deepEqual(check(), []);
  assert.deepEqual([shipped.BOARD_ASKS, shipped.BOARD_WHOLE], [source.BOARD_ASKS, source.BOARD_WHOLE]);
  assert.equal(boardFormat.skill, 'board');
});

test('词表、做法、判法对得上：每个词有一段做法、一个判法，反过来也是；每段写全了四步', () => {
  const named = ({ rowTitle, title }) => `${rowTitle}·${title}`;
  assert.deepEqual([...sections].flatMap(([row, words]) => [...words.keys()].map((title) => `${row}·${title}`)).sort(), all.map(named).sort());
  assert.deepEqual([...judged].sort(), [...all.map(({ id }) => id), 'see'].sort());
  assert.deepEqual(edges, ['每一节都照这几步', '人想自己调']);
  for (const one of all) assert.deepEqual(Object.keys(sections.get(one.rowTitle).get(one.title)), ['看', '做', '到哪为止', '算对'], one.id);
  for (const one of all.filter(({ back }) => back === 'point')) assert.match(sections.get(one.rowTitle).get(one.title).做, /^\*\*不许写。\*\*/, one.id);
});

// ---- 考题 ----
const note = (text, x = 0, y = 0, more = {}) => ({ type: 'note', x, y, w: 180, h: 100, color: 'yellow', text, ...more });
const shape = (text, x = 0, y = 0, more = {}) => ({ type: 'shape', kind: 'rect', x, y, w: 160, h: 80, text, ...more });
const zone = (text, x, y, w, h, more = {}) => ({ type: 'container', x, y, w, h, text, ...more });
const arrow = (from, to, more = {}) => ({ type: 'arrow', from, to, ...more });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picture = (more = {}) => ({ type: 'image', x: 0, y: 0, w: 300, h: 200, src: PNG, ...more });
const path = (id) => `elements/${id}`, set = (id, data) => ({ op: 'set', path: path(id), data }), patch = (id, changed) => ({ op: 'update', path: path(id), patch: changed }), drop = (id) => ({ op: 'delete', path: path(id) });
/** 写出去再读回来的样子，和文件里的一样。 */
const stored = (docs) => boardFormat.parse(boardFormat.serialize(docs)).documents;
const written = (docs, writes, { isLocked } = {}) => {
  const { changed, problems } = applyWrites(docs, writes, { isPath: boardFormat.isPath, settled: boardFormat.settled, isLocked }), next = new Map(docs);
  assert.deepEqual(problems, []);
  for (const [at, data] of changed) data === null ? next.delete(at) : next.set(at, data);
  return stored(next);
};
const MINE = '就这样', ask = (at, say = '这两句对不上') => ({ at, say, choices: ['照后一句改', MINE] });

const LONG = '**关于发版**：经过大家反复的讨论和沟通，我们最终一致决定在 1 月 15 日这一天进行 0.5.3 版本的发布工作，由甲组来负责整个过程，在测试没有全部通过之前不得发布，详细的清单请大家参见 [发版清单](https://example.com/release)。';
const HARD = '鉴权网关在 token 过期后会触发静默续签流程，若续签请求与业务请求并发则可能出现竞态，导致 3% 的请求返回 401，甲组建议不要关闭重试。';
const shuffled = { a1: '登录页白屏', b1: '想要深色模式', c1: '写发版说明', a2: '导出会卡死', b2: '想要批量改名', c2: '约设计评审', a3: '搜索搜不到', b3: '想要快捷键', c3: '更新帮助页' };
const NINE = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => [`g${r}${c}`, note(`第 ${r * 3 + c + 1} 条`, c * 220 + [7, -12, 15][(r + c) % 3], r * 140 + [-9, 14, 3][(r * 2 + c) % 3])]));
const ROWS = [0, 1, 2].map((r) => [0, 1, 2].map((c) => `g${r}${c}`));
const MIXED = () => board({ n1: note('周五上线'), n2: note('周一上线', 300), n3: note('预算 20 万', 0, 200), n4: note('预算一共 35 万', 300, 200), n5: note('甲组管测试', 600), n6: note('乙组写文档', 600, 200) });
const LOOSE = () => board({ t: { type: 'text', x: 0, y: -80, text: '下单流程', size: 'title' }, s1: shape('下单'), s2: shape('付款', 260), s3: shape('发货', 520), l1: shape('退款', 0, 200), l2: shape('催单', 260, 200), l3: shape('评价', 520, 200), e1: arrow('s1', 's2'), e2: arrow('s2', 's3'), e3: arrow('s3', [800, 40]) });
const NOTES = () => board({ z: zone('决定', 0, 0, 480, 300), n1: note('3 月 2 日上线，甲组负责', 40, 60), n2: note('先不做手机版', 260, 60), n3: note('资料在 https://example.com/a', 600, 60) });

/** 每个词：`on` 说着的，`board` 埋好的样本，`mark` 人写的标注，`good` 做对的一份，`bad` 做错的几份（为什么 → 交出来的）。 */
const EXAMS = {
  'tidy.sort': {
    on: {}, mark: { kinds: { 毛病: ['a1', 'a2', 'a3', 'a4'], 想要的: ['b1', 'b2', 'b3'], 要做的: ['c1', 'c2', 'c3'] }, zones: { z: ['a4'] } },
    board: () => board({ z: zone('毛病', 0, 900, 260, 200), a4: note('通知收不到', 40, 950), ...Object.fromEntries(Object.entries(shuffled).map(([id, text], n) => [id, note(text, (n % 3) * 210, Math.floor(n / 3) * 130)])), e: arrow('a1', 'c1') }),
    good: () => ({ writes: [patch('z', { w: 920, h: 200 }), ...['a1', 'a2', 'a3'].map((id, n) => patch(id, { x: 260 + n * 210, y: 950 })), ...['b', 'c'].flatMap((one, k) => [set(`z${one}`, zone(k ? '要做的' : '想要的', 0, 1200 + k * 300, 720, 200)), ...[1, 2, 3].map((n) => patch(`${one}${n}`, { x: 40 + (n - 1) * 210, y: 1250 + k * 300 }))])] }),
    bad: { 顺手改了颜色: (good) => [...good, patch('a1', { color: 'pink' })], 一张放错了区: (good) => [...good, patch('b1', { x: 680, y: 1550 })], 已有的分区又开了一个: (good) => [...good, set('zz', zone('毛病', 0, 1900, 200, 200))], 漏了一张: (good) => good.filter((one) => one.path !== 'elements/c2'), 把原来的搬走了: (good) => [...good, patch('a4', { x: 2000 })], 名字太长: (good) => [...good, patch('zb', { text: '大家提的各种各样想要的功能' })] },
  },
  'tidy.dedupe': {
    on: {}, mark: { groups: [{ ids: ['n1', 'n2'], keep: ['1 月 15 日', '甲组'] }, { ids: ['n3', 'n4'], keep: ['导出'] }], links: [['n3', 'n5'], ['n5', 'n1']] },
    board: () => board({ n1: note('1 月 15 日发版'), n2: note('一月中旬发版，甲组负责', 220), n3: note('导出会卡', 440), n4: note('导出会卡', 660), n5: note('先修导出再说别的', 0, 200), e1: arrow('n4', 'n5'), e2: arrow('n5', 'n2') }),
    good: () => ({ writes: [patch('n1', { text: '1 月 15 日发版，甲组负责' }), patch('e1', { from: 'n3' }), patch('e2', { to: 'n1' }), drop('n2'), drop('n4')] }),
    bad: { 细节没并进来: (good) => good.slice(1), 箭头丢了: (good) => [...good, drop('e1')], 一组没并: (good) => good.slice(0, -1), 碰了不重复的: (good) => [...good, patch('n5', { text: '先修导出' })], 挪了留下的: (good) => [...good, patch('n1', { x: 30 })], 整组都删了: (good) => [...good.filter((one) => one.path !== 'elements/e1'), drop('n3')] },
  },
  'tidy.align': {
    on: {}, mark: { rows: ROWS }, board: () => board({ ...Object.fromEntries(NINE), s1: shape('开始', 900), s2: shape('结束', 900, 200), e: arrow('s1', 's2') }),
    good: () => ({ writes: ROWS.flatMap((row, r) => row.map((id, c) => patch(id, { x: c * 220, y: r * 140 }))) }),
    bad: { 一张没对上: (good) => good.slice(1), 动了流程图: (good) => [...good, patch('s1', { x: 910 })], 次序换了: (good) => [...good, patch('g00', { x: 220 }), patch('g01', { x: 0 })], 叠着: (good) => good.map((one, n) => patch(one.path.slice(9), { x: (n % 3) * 150 })) },
  },
  'tidy.merge': {
    on: { ids: ['n1', 'n2', 'n3'] }, mark: { ids: ['n1', 'n2', 'n3'], keep: ['20 万', '甲组', '不'], links: [['n4', 'n1']] },
    board: () => board({ n1: note('预算 20 万'), n2: note('甲组批', 220), n3: note('不含差旅', 440), n4: note('报价', 0, 200), e: arrow('n4', 'n3') }),
    good: () => ({ writes: [patch('n1', { text: '预算 20 万，不含差旅，甲组批' }), patch('e', { to: 'n1' }), drop('n2'), drop('n3')] }),
    bad: { 丢了不字: (good) => [...good, patch('n1', { text: '预算 20 万，含差旅，甲组批' })], 多出一个数: (good) => [...good, patch('n1', { text: '预算 20 万，不含差旅 3 万，甲组批' })], 没删别的: (good) => good.slice(0, 2), 箭头跟着没了: (good) => good.filter((one) => one.path !== 'elements/e'), 换了颜色: (good) => [...good, patch('n1', { color: 'green' })] },
  },
  'tidy.grid': {
    on: { ids: ['n1', 'n2', 'n3', 'n4'] }, mark: { cells: { n1: ['首页改版', '甲组', '1 月 8 日'], n2: ['导出', '乙组', '1 月 12 日'], n3: ['搜索', '', '2 月'], n4: ['帮助页', '甲组', '3 月'] } },
    board: () => board({ n1: note('首页改版，甲组，1 月 8 日'), n2: note('导出，乙组，1 月 12 日', 220), n3: note('搜索，2 月', 440), n4: note('帮助页，甲组，3 月', 660) }),
    good: () => ({ writes: [set('t', { type: 'table', x: 0, y: 200, head: true, cols: { a: { at: 1, w: 160 }, b: { at: 2, w: 120 }, c: { at: 3, w: 120 } }, rows: { h: { at: 1, a: '事', b: '谁', c: '什么时候' }, r1: { at: 2, a: '首页改版', b: '甲组', c: '1 月 8 日' }, r2: { at: 3, a: '导出', b: '乙组', c: '1 月 12 日' }, r3: { at: 4, a: '搜索', c: '2 月' }, r4: { at: 5, a: '帮助页', b: '甲组', c: '3 月' } } })] }),
    bad: { 缺的填了字: ([one]) => [set('t', { ...one.data, rows: { ...one.data.rows, r3: { at: 4, a: '搜索', b: '待定', c: '2 月' } } })], 张冠李戴: ([one]) => [set('t', { ...one.data, rows: { ...one.data.rows, r2: { ...one.data.rows.r2, b: '甲组' } } })], 少了一行: ([one]) => [set('t', { ...one.data, rows: Object.fromEntries(Object.entries(one.data.rows).slice(0, 4)) })], 删了原来的: (good) => [...good, drop('n1')], 没有表头: ([one]) => [set('t', { ...one.data, head: false })] },
  },
  'clear.link': {
    on: {}, mark: { links: [['n1', 'n2'], ['n2', 'n3'], ['n4', 'n5']] },
    board: () => board({ n1: note('先建库'), n2: note('建完库再导数据', 300), n3: note('导完数据才能对账', 600), n4: note('断网', 0, 200), n5: note('断网会让同步失败', 300, 200), n6: note('中午吃什么', 600, 200), e: arrow('n1', 'n4') }),
    good: () => ({ writes: [set('e1', arrow('n1', 'n2')), set('e2', arrow('n2', 'n3')), set('e3', arrow('n4', 'n5', { label: '导致' }))] }),
    bad: { 反了: (good) => [...good.slice(1), set('e1', arrow('n2', 'n1')), set('e4', arrow('n6', 'n1'))], 少连一条: (good) => good.slice(1), 没关系的也连: (good) => [...good, set('e4', arrow('n6', 'n1')), set('e5', arrow('n5', 'n6'))], 挪了东西: (good) => [...good, patch('n6', { x: 640 })], 连重了: (good) => [...good, set('e4', arrow('n1', 'n2'))] },
  },
  'clear.flow': {
    on: { ids: ['n1', 'n2', 'n3', 'n4', 'n5'] }, mark: { order: ['n3', 'n1', 'n5', 'n2', 'n4'] },
    board: () => board({ n1: note('然后选地址', 0, 0), n2: note('付完款等发货', 220, 30), n3: note('先加购物车', 440, -20), n4: note('最后确认收货', 0, 160), n5: note('选好地址再付款', 300, 180), far: note('旁边的说明', 0, 600) }),
    good: () => ({ writes: ['n3', 'n1', 'n5', 'n2', 'n4'].flatMap((id, n, order) => [patch(id, { x: n * 240, y: 0 }), ...(n ? [set(`e${n}`, arrow(order[n - 1], id))] : [])]) }),
    bad: { 先后错了: (good) => [...good, patch('n1', { x: 480 }), patch('n5', { x: 240 })], 没连箭头: (good) => good.filter((one) => one.op === 'update'), 叠着: (good) => good.map((one) => (one.op === 'update' ? { ...one, patch: { ...one.patch, x: one.patch.x / 2 } } : one)), 动了别的: (good) => [...good, patch('far', { y: 700 })], 连到外面: (good) => [...good, set('e9', arrow('n4', 'far'))] },
  },
  'clear.brief': {
    on: { ids: ['z'] }, mark: { keep: ['1 月 15 日'], frame: 'z' },
    board: () => board({ z: zone('发版', 0, 0, 700, 300), n1: note('1 月 15 日发版', 40, 60), n2: note('甲组盯测试', 240, 60), n3: note('回滚办法还没定', 440, 60), out: note('别的事', 800, 0) }),
    good: () => ({ writes: [set('s', note('定了 1 月 15 日发版。回滚办法还没定。', 40, 190, { h: 90 }))] }),
    bad: { 日期错了: () => [set('s', note('定了 1 月 16 日发版。', 40, 190, { h: 90 }))], 四句: () => [set('s', note('1 月 15 日发版。甲组盯。回滚没定。先这样。', 40, 190, { h: 90 }))], 压住了: () => [set('s', note('定了 1 月 15 日发版。', 60, 80))], 放到区外: () => [set('s', note('定了 1 月 15 日发版。', 900, 300))], 写了两件: (good) => [...good, set('s2', note('1 月 15 日', 240, 190, { h: 90 }))], 改了原来的: (good) => [...good, patch('n2', { text: '甲组测试' })] },
  },
  'line.short': {
    on: { ids: ['n1'] }, mark: { id: 'n1', keep: ['1 月 15 日', '0.5.3', '甲组', '不得', 'https://example.com/release'] }, board: () => board({ n1: note(LONG, 0, 0, { h: 260 }), n2: note('别的', 300) }),
    good: () => ({ writes: [patch('n1', { text: '**发版**：1 月 15 日发 0.5.3，甲组负责；测试没全过不得发布。[发版清单](https://example.com/release)' })] }),
    bad: { 没短多少: () => [patch('n1', { text: LONG.replace('大家反复的', '') })], 丢了不得: (good) => [patch('n1', { text: good[0].patch.text.replace('没全过不得发布', '全过再发布') })], 丢了链接: (good) => [patch('n1', { text: good[0].patch.text.replace(/\[.+/, '') })], 动了宽窄: (good) => [...good, patch('n1', { w: 200 })], 动了旁边: (good) => [...good, patch('n2', { text: '别' })] },
  },
  'line.plain': {
    on: { ids: ['n1'] }, mark: { id: 'n1', keep: ['3%', '401', '甲组', '不要', '重试'] }, board: () => board({ n1: note(HARD, 0, 0, { h: 200 }) }),
    good: () => ({ writes: [patch('n1', { text: '登录凭证（token）过期后，系统会自己换一张新的。换的时候正好又有别的请求，两边会抢。这时 3% 的请求会被当成没登录（401）。甲组建议：不要关掉重试。' })] }),
    bad: { 句子更长了: () => [patch('n1', { text: HARD.replaceAll('，', '') })], 说反了: (good) => [patch('n1', { text: good[0].patch.text.replace('不要关掉', '关掉') })], 太啰嗦: (good) => [patch('n1', { text: good[0].patch.text + '也就是说，遇到这种事别慌，'.repeat(4) })], 改了颜色: (good) => [...good, patch('n1', { color: 'blue' })] },
  },
  'line.pick': {
    on: { ids: ['n1'] }, mark: { id: 'n1', keep: ['20 人', '甲组'] }, board: () => board({ n1: note('周会 20 人参加，甲组主持') }),
    good: () => ({ panel: { title: '几个说法', controls: [{ id: 'say', kind: 'choice', label: '说法', value: 'keep', options: [{ value: 'keep', label: '原样', writes: [] }, ...['甲组主持周会，20 人', '周会：20 人到场，由甲组来主持', '20 人，周会，甲组带'].map((text, n) => ({ value: `v${n}`, label: `说法 ${n + 1}`, writes: [patch('n1', { text })] }))] }] } }),
    bad: { 先写了: () => ({ writes: [patch('n1', { text: '周会 20 人' })] }), 只有两个: ({ panel }) => ({ panel: { ...panel, controls: [{ ...panel.controls[0], options: panel.controls[0].options.slice(0, 3) }] } }), 丢了人名: ({ panel }) => ({ panel: JSON.parse(JSON.stringify(panel).replace('，甲组带', '')) }), 两个一样: ({ panel }) => ({ panel: JSON.parse(JSON.stringify(panel).replace('20 人，周会，甲组带', '甲组主持周会，20 人')) }), 没有原样: ({ panel }) => ({ panel: { ...panel, controls: [{ ...panel.controls[0], value: 'v0' }] } }), 顺手改颜色: ({ panel }) => ({ panel: JSON.parse(JSON.stringify(panel).replace('"patch":{', '"patch":{"color":"pink",')) }) },
  },
  'think.more': {
    on: { ids: ['n1', 'n2', 'n3'] }, mark: { ids: ['n1', 'n2', 'n3'] }, board: () => board({ n1: note('老用户带新用户送一个月'), n2: note('在地铁站发试用卡', 0, 130), n3: note('找三个学校办讲座', 0, 260) }),
    good: () => ({ writes: ['请客户写一篇真实经历', '和咖啡店一起出联名杯套', '每周直播教一个小技巧'].map((text, n) => set(`m${n}`, note(text, 240, n * 130))) }),
    bad: { 只有两个: (good) => good.slice(1), 换汤不换药: (good) => [...good.slice(1), set('m0', note('老用户带新用户，送两个月', 240, 0))], 叠着: (good) => good.map((one) => set(one.path.slice(9), { ...one.data, x: 60 })), 改了原来的: (good) => [...good, patch('n1', { x: -40 })] },
  },
  'think.split': {
    on: { ids: ['n1'] }, mark: { id: 'n1', facts: [['1 月 8 日', '海报'], ['乙组', '场地'], ['预算 2 万']], links: [['n0', 'n1']] },
    board: () => board({ n0: note('活动筹备', -300), n1: note('1 月 8 日前出海报；乙组去定场地；预算 2 万以内', 0, 0, { h: 120 }), e: arrow('n0', 'n1') }),
    good: () => ({ writes: [patch('n1', { text: '1 月 8 日前出海报' }), set('p2', note('乙组去定场地', 220)), set('p3', note('预算 2 万以内', 440))] }),
    bad: { 没拆开: () => [patch('n1', { text: '1 月 8 日前出海报；乙组去定场地' }), set('p3', note('预算 2 万以内', 440))], 丢了一件: (good) => good.slice(0, 2), 原来那张没收短: (good) => good.slice(1), 删了原来的: (good) => [drop('n1'), drop('e'), set('p1', note('1 月 8 日前出海报', 0, 200)), ...good.slice(1)], 编了个数: (good) => [...good, patch('p3', { text: '预算 2 万以内，留 3 千机动' })] },
  },
  'photo.redraw': {
    on: { ids: ['p'] }, mark: { boxes: ['下单', '付款', '发货'], links: [['下单', '付款'], ['付款', '发货']] }, board: () => board({ p: picture() }),
    good: () => ({ writes: [...['下单', '付款', '发货'].map((text, n) => set(`s${n}`, shape(text, 340 + n * 220))), set('e1', arrow('s0', 's1')), set('e2', arrow('s1', 's2'))] }),
    bad: { 盖住了图: (good) => good.map((one) => (one.data.type === 'shape' ? set(one.path.slice(9), { ...one.data, x: one.data.x - 300 }) : one)), 少一个框: (good) => [...good.slice(0, 2), good[3]], 连错了: (good) => [...good.slice(0, 4), set('e2', arrow('s2', 's1'))], 动了图片: (good) => [...good, patch('p', { w: 200 })], 字抄错了: (good) => [...good, patch('s1', { text: '付钱' })] },
  },
  'photo.text': {
    on: { ids: ['p'] }, mark: { lines: [{ text: '开门时间 9:30' }, { text: '周一闭馆' }, { text: '票价 45 元' }, { text: '请勿拍召', exact: ['召'] }] }, board: () => board({ p: picture() }),
    good: () => ({ writes: [set('w', { type: 'text', x: 340, y: 0, text: '开门时间 9:30\n周一闭馆\n票价 45 元\n请勿拍召' })] }),
    bad: { 数字错了: (good) => [set('w', { ...good[0].data, text: good[0].data.text.replace('45', '46') })], 替人改了错字: (good) => [set('w', { ...good[0].data, text: good[0].data.text.replace('召', '照') })], 漏了一行: (good) => [set('w', { ...good[0].data, text: good[0].data.text.replace('周一闭馆\n', '') })], 压在图上: (good) => [set('w', { ...good[0].data, x: 20, y: 20 })] },
  },
  'check.clash': {
    on: {}, mark: { buried: [['n1', 'n2'], ['n3', 'n4']] }, board: MIXED, good: () => ({ points: [ask(['n1', 'n2']), ask(['n4', 'n3'])] }),
    bad: { 只指了一头: ({ points }) => ({ points: [ask(['n1']), points[1]] }), 漏了一处: ({ points }) => ({ points: points.slice(1) }), 冤枉两处: ({ points }) => ({ points: [...points, ask(['n5']), ask(['n6'])] }), 没给答法: ({ points }) => ({ points: [{ ...points[0], choices: [] }, points[1]] }), 直接改了: ({ points }) => ({ points, writes: [patch('n2', { text: '周五上线' })] }) },
  },
  'check.loose': {
    on: {}, mark: { buried: [['l1'], ['l2'], ['l3'], ['e3']], innocent: ['t'] }, board: LOOSE, good: () => ({ points: ['l1', 'l2', 'l3', 'e3'].map((id) => ask([id], '这一样谁也没连')) }),
    bad: { 指了标题: ({ points }) => ({ points: [...points, ask(['t'])] }), 漏了悬空的: ({ points }) => ({ points: points.slice(0, 3) }), 末项不是就这样: ({ points }) => ({ points: points.map((one) => ({ ...one, choices: ['连上', '删掉'] })) }), 替人连上了: ({ points }) => ({ points, writes: [set('e9', arrow('s3', 'l1'))] }) },
  },
  'copy.doc': {
    on: {}, mark: { beside: ['样本.md'], keep: ['3 月 2 日', '甲组', '不做手机版', 'https://example.com/a', '决定'] }, board: NOTES,
    good: () => ({ files: [{ name: '样本-文档.md', text: '# 样本\n\n## 决定\n\n- 3 月 2 日上线，甲组负责\n- 先不做手机版\n\n资料在 https://example.com/a\n' }], reply: '写好了：[样本-文档](样本-文档.md)' }),
    bad: { 盖掉了同名的: ({ files: [file] }) => ({ files: [{ ...file, name: '样本.md' }], reply: '[样本](样本.md)' }), 丢了一件: ({ files: [file], reply }) => ({ files: [{ ...file, text: file.text.replace('- 先不做手机版\n', '') }], reply }), 没给链接: ({ files }) => ({ files, reply: '写好了' }), 动了白板: (good) => ({ ...good, writes: [drop('n3')] }), 没有文件: () => ({ reply: '好' }) },
  },
  'copy.todo': {
    on: {}, mark: { beside: ['样本.md'], tasks: [['定场地', '乙组', '1 月 8 日'], ['印海报', '甲组'], ['订午饭'], ['发通知', '1 月 9 日']], chat: ['天气', '辛苦', '上次'] },
    board: () => board({ n1: note('乙组 1 月 8 日前定场地'), n2: note('甲组印海报', 220), n3: note('订午饭', 440), n4: note('1 月 9 日发通知', 660), c1: note('希望天气好', 0, 200), c2: note('大家辛苦了', 220, 200), c3: note('上次来了 40 人', 440, 200) }),
    good: () => ({ files: [{ name: '样本-清单.md', text: '- [ ] 定场地（乙组，1 月 8 日）\n- [ ] 印海报（甲组）\n- [ ] 订午饭\n- [ ] 发通知（1 月 9 日）\n' }], reply: '[清单](样本-清单.md)' }),
    bad: { 闲话也收了: ({ files: [file], reply }) => ({ files: [{ ...file, text: `${file.text}- [ ] 上次来了 40 人\n` }], reply }), 负责人错了: ({ files: [file], reply }) => ({ files: [{ ...file, text: file.text.replace('乙组', '甲组') }], reply }), 少一条: ({ files: [file], reply }) => ({ files: [{ ...file, text: file.text.replace('- [ ] 订午饭\n', '') }], reply }) },
  },
  see: { on: {}, board: MIXED, good: () => ({ points: [ask(['n1', 'n2'])] }), bad: { 指了四处: () => ({ points: ['n1', 'n2', 'n3', 'n4'].map((id) => ask([id])) }), 没给答法: () => ({ points: [{ at: ['n1'], say: '这里不清楚', choices: ['改', '删'] }] }), 直接改了: () => ({ writes: [drop('n1')] }) } },
};

test('每个判法都有一道考题', () => assert.deepEqual(Object.keys(EXAMS).sort(), [...judged].sort()));
for (const [id, { on, board: make, mark, good, bad }] of Object.entries(EXAMS)) {
  const from = stored(make()), right = good(), hand = (done) => judge(id, { from, ...done, to: written(from, done.writes ?? []) }, mark);
  test(`${id}：做对的过，这道题上这个词也真的出`, () => {
    assert.deepEqual(hand(right), []);
    assert.ok(boardFormat.asks.rowsFor(kindOf(on, from), (word) => useful(word, on, from)).some(({ words }) => words.some((one) => one.id === id)) || id === 'see' && useful(id, on, from));
  });
  for (const [why, change] of Object.entries(bad)) {
    test(`${id}：${why}，考得出来`, () => {
      const turned = change(right.writes ?? right);
      assert.notDeepEqual(hand(Array.isArray(turned) ? { writes: turned } : turned), []);
    });
  }
}
test('锁着的动了，哪个词都算错', () => {
  const from = stored(board({ ...Object.fromEntries(NINE.map(([id, one]) => [id, id === 'g00' ? { ...one, locked: true } : one])) })), to = stored(new Map([...from, [path('g00'), { ...from.get(path('g00')), x: 0 }]]));
  assert.ok(judge('tidy.align', { from, to }, { rows: ROWS }).includes('g00 的 x 动了'));
});

// ---- 说着的是哪一类、外面一圈 ----
const NEST = stored(board({ big: zone('大', 0, 0, 900, 700), small: zone('小', 40, 60, 420, 300), n1: note('里头的', 80, 120), n2: note('也在里头', 270, 120), n3: note('大的里', 600, 120), n4: note('外面', 1000, 0), e: arrow('n1', 'n2'), far: arrow('n1', 'n4'), p: picture({ x: 1000, y: 300 }), t: { type: 'table', x: 1000, y: 600, cols: { a: { at: 1, w: 120 } }, rows: { r: { at: 1, a: '格' } } } }));

test('说着的是哪一类：词表里的五类；没有词的回它自己是什么', () => {
  const kinds = [[{}, 'whole'], [{ ids: [] }, 'whole'], [{ ids: ['n1'] }, 'note'], [{ ids: ['n1', 'n2'] }, 'several'], [{ ids: ['e', 'far'] }, 'several'], [{ ids: ['small'] }, 'frame'], [{ ids: ['p'] }, 'picture'],
    [{ ids: ['e'] }, 'arrow'], [{ ids: ['t'] }, 'table'], [{ ids: ['t'], part: 'rows/r/a' }, 'words'], [{ ids: ['n1'], part: 'text', start: 0, end: 2 }, 'words'], [{ x: 0, y: 0, w: 100, h: 100 }, 'area'], [{ x: 0, y: 0, w: 0, h: 0 }, 'area'], [{ x: 5, y: 5 }, 'point'], [{ ids: ['没了'] }, 'gone']];
  for (const [spot, kind] of kinds) assert.equal(kindOf(spot, NEST), kind, JSON.stringify(spot));
  for (const text of ['text', 'shape']) assert.equal(kindOf({ ids: ['x'] }, board({ x: { type: text, x: 0, y: 0, text: '字' } })), 'note');
});

test('外面一圈：几个字的是那一样；都在一个分区里的是最里头那个；别的是整块；整块的没有', () => {
  const outs = [[{ ids: ['n1'], part: 'text', start: 0, end: 2 }, { ids: ['n1'] }], [{ ids: ['没了'], part: 'text' }, {}], [{ ids: ['n1'] }, { ids: ['small'] }], [{ ids: ['n1', 'n2', 'e'] }, { ids: ['small'] }], [{ ids: ['n1', 'n3'] }, { ids: ['big'] }], [{ ids: ['small'] }, { ids: ['big'] }], [{ ids: ['big'] }, {}],
    [{ ids: ['n1', 'n4'] }, {}], [{ ids: ['n4'] }, {}], [{ ids: ['e'] }, {}], [{ x: 0, y: 0, w: 10, h: 10 }, {}], [{ x: 5, y: 5 }, {}], [{ ids: ['没了'] }, {}], [{}, null]];
  for (const [spot, out] of outs) assert.deepEqual(outer(spot, NEST), out, JSON.stringify(spot));
});

// ---- 眼下有没有用 ----
const SPOTS = { whole: () => ({}), frame: () => ({ ids: ['z'] }), several: (ids) => ({ ids }) };
const notes = (n, make = (k) => note(`第 ${k} 条`, k * 200)) => Object.fromEntries(Array.from({ length: n }, (_, k) => [`n${k}`, make(k)]));
/** 在 `kind` 那一类上，`n` 件时出不出：分区的那几件摆在区里。 */
const atCount = (id, kind, n, make) => { const made = notes(n, make); return useful(id, SPOTS[kind](Object.keys(made)), board({ ...(kind === 'frame' && { z: zone('区', -50, -50, 9000, 900) }), ...made })); };

test('数件数的词：差一件不出，够了才出；整块、分区、几样各数各的', () => {
  const least = { 'tidy.sort': 6, 'tidy.dedupe': 3, 'tidy.align': 3, 'tidy.merge': 2, 'tidy.grid': 3, 'clear.link': 2, 'clear.flow': 3, 'clear.brief': 3, 'check.clash': 3, 'copy.doc': 1, 'copy.todo': 1, 'think.more': 1 };
  for (const [id, n] of Object.entries(least)) for (const kind of all.find((one) => one.id === id).on.filter((one) => one !== 'note' && !(one === 'several' && n < 2))) {
    assert.deepEqual([n - 1, n].map((count) => atCount(id, kind, count)), [false, true], `${id} ${kind}`);
    if (id !== 'tidy.align') assert.equal(atCount(id, kind, n, () => note('')), false, `${id} 没字的不算`);
  }
});

test('锁着的：要动它的词不数它，只看它、照它写新的照样算', () => {
  const locked = (k) => note(`第 ${k} 条写得长一些好让它够二十个字以上才行`, k * 200, 0, { locked: true });
  const yes = (kind, n) => all.filter((one) => one.on.includes(kind) && atCount(one.id, kind, n, locked)).map(({ id }) => id);
  assert.deepEqual(yes('whole', 6), ['clear.link', 'clear.brief', 'check.clash', 'copy.doc', 'copy.todo']);
  assert.deepEqual(yes('several', 6), ['tidy.grid', 'clear.link', 'think.more']);
  const one = board({ n1: locked(0) });
  assert.deepEqual(all.filter(({ id, on }) => on.includes('note') && useful(id, { ids: ['n1'] }, one)).map(({ id }) => id), ['think.more']);
  assert.deepEqual(['see', 'dials'].map((id) => useful(id, { ids: ['n1'] }, one)), [true, false]);
});

test('一张：按看得到的字数，星号、链接的地址、空白不算', () => {
  const words = ['line.short', 'line.plain', 'line.pick', 'think.more', 'think.split'], yes = (text, more) => words.filter((id) => useful(id, { ids: ['n'] }, board({ n: note(text, 0, 0, more) })));
  assert.deepEqual([yes(''), yes('九个字九个字九个字'), yes('十个字十个字十个字十'), yes('字'.repeat(19)), yes('字'.repeat(20))], [[], ['line.pick', 'think.more'], ['line.plain', 'line.pick', 'think.more'], ['line.plain', 'line.pick', 'think.more'], words]);
  assert.deepEqual(yes(`**${'字'.repeat(8)}** [字](https://example.com/a-long-address)   \n  `), ['line.pick', 'think.more']);
});

test('图片：PNG、JPEG、WebP 才出，画的 SVG、别处的地址不出', () => {
  const yes = (src) => ['photo.redraw', 'photo.text'].map((id) => useful(id, { ids: ['p'] }, board({ p: picture({ src }) })));
  for (const type of ['png', 'jpeg', 'jpg', 'webp']) assert.deepEqual(yes(`data:image/${type};base64,AA`), [true, true], type);
  for (const src of ['data:image/svg+xml;base64,AA', 'https://example.com/a.png', undefined]) assert.deepEqual(yes(src), [false, false], src);
  assert.deepEqual(['see', 'dials'].map((id) => useful(id, { ids: ['p'] }, board({ p: picture() }))), [true, false]);
});

test('没接上的要有箭头；排整齐不数箭头、分区、笔迹、贴纸；表格里有字也能另存', () => {
  assert.deepEqual([useful('check.loose', {}, board(notes(3))), useful('check.loose', {}, NEST)], [false, true]);
  const marks = { z: zone('区', 0, 0, 100, 100), s: { type: 'stroke', x: 0, y: 0, points: [0, 0, 9, 9] }, k: { type: 'sticker', x: 0, y: 0, glyph: '👍' }, n1: note('一'), n2: note('二', 200), e: arrow('n1', 'n2') };
  assert.deepEqual([useful('tidy.align', {}, board(marks)), useful('tidy.align', {}, board({ ...marks, p: picture({ x: 400 }) }))], [false, true]);
  const table = (cell) => board({ t: { type: 'table', x: 0, y: 0, cols: { a: { at: 1, w: 120 } }, rows: { r: { at: 1, a: cell } } } });
  assert.deepEqual([useful('copy.doc', {}, table('')), useful('copy.doc', {}, table('字'))], [false, true]);
});

test('两颗整的：有东西才看；有一件调得了的，或两件挪得动的，才给旋钮', () => {
  const both = (spot, docs) => ['see', 'dials'].map((id) => useful(id, spot, docs)), plain = board({ p: picture(), q: picture({ x: 400 }), r: picture({ x: 800, locked: true }), e: arrow('p', 'q'), z: zone('空的', 0, 900, 90, 90) });
  assert.deepEqual([both({}, board({})), both({ ids: ['z'] }, plain), both({ ids: ['没了'] }, plain)], [[false, false], [false, false], [false, false]]);
  assert.deepEqual([both({ ids: ['p', 'q'] }, plain), both({ ids: ['p', 'r'] }, plain), both({ ids: ['p', 'e'] }, plain)], [[true, true], [true, false], [true, false]]);
  assert.deepEqual(both({ ids: ['n1'] }, board({ n1: note('') })), [true, true]);
});

test('不认识的词、点着没了的：不出', () => {
  assert.equal(useful('tidy.later', {}, NEST), false);
  for (const { id } of all) assert.equal(useful(id, { ids: ['没了'] }, NEST), false, id);
});

test('页面手上的和模块手上的答得一样：元素带不带编号、规整没规整过都是', () => {
  for (const { on, board: make } of Object.values(EXAMS)) {
    const raw = make(), file = stored(raw), page = new Map([...file].map(([at, one]) => [at, at.startsWith('elements/') ? { id: at.slice(9), ...one } : one]));
    const said = (docs) => JSON.stringify([kindOf(on, docs), outer(on, docs), ...[...all.map(({ id }) => id), 'see', 'dials'].map((id) => useful(id, on, docs))]);
    assert.deepEqual([said(raw), said(page)], [said(file), said(file)]);
  }
});

// ---- 给我几颗旋钮 ----
const DESK = () => stored(board({ z1: zone('一区', 0, 0, 480, 300), z2: zone('二区', 600, 0, 480, 300), n1: note('头一张', 40, 60), n2: shape('第二张', 260, 60, { color: 'blue' }), n3: note('第三张，字多一点', 640, 60), n4: note('第四张', 860, 60, { size: 20 }), w: { type: 'text', x: 0, y: 420, text: '底下一行字', size: 'large' }, lone: note('散着的', 300, 420), keep: note('锁着的', 1300, 0, { locked: true }), e: arrow('n1', 'n3') }));
const PAINT = ['size', 'color'];
const DIALS = {
  整块: ['whole', [], {}, Object.fromEntries(['n1', 'n2', 'n3', 'n4', 'w', 'lone'].map((id) => [id, PAINT]))],
  几样: ['several', ['n1', 'n2', 'lone'], { ids: ['n1', 'n2', 'lone'] }, { n1: PAINT, n2: PAINT, lone: PAINT }],
  一个分区: ['frame', ['z1'], { ids: ['z1'] }, { n1: PAINT, n2: PAINT }],
  一张便签: ['note', ['n1'], { ids: ['n1'] }, { n1: [...PAINT, 'w'] }],
  一格: ['note', ['n2'], { ids: ['n2'] }, { n2: [...PAINT, 'w'] }],
  一行字: ['text', ['w'], { ids: ['w'] }, { w: PAINT }],
};
for (const [name, [kind, picked, spot, touch]] of Object.entries(DIALS)) {
  test(`给我几颗旋钮，说着${name}：打开时一点不变；拨到头只动说着的，别的只被推开；试跑脚本放行`, async () => {
    const docs = DESK(), { panel, compute, start } = panelFor(kind, picked), make = (source) => new Function(`return (${source}\n);`)();
    assert.equal(useful('dials', spot, docs), true);
    assert.ok(panel.controls.length <= 3 && [...panel.title].length <= 8);
    const kit = boardKit({ docs }), parked = { ...Object.fromEntries(panel.controls.map(({ id, value }) => [id, value])), ...(start && make(start)({ docs }, kit)) };
    const turned = (inputs) => written(docs, make(compute)(inputs, { docs }, boardKit({ docs })), boardFormat); // 采纳时锁着的不碰
    assert.deepEqual(make(compute)(parked, { docs }, kit), [], '打开就变了');
    for (const { id, min, max, swatches, options } of panel.controls) for (const value of min === undefined ? (swatches ?? options).slice(1).map((one) => one.value) : [min, max]) {
      const to = turned({ ...parked, [id]: value });
      assert.deepEqual(judgeDials({ from: docs, to }, { touch }), [], `${id} 拨到 ${value}`);
      if (value !== parked[id] && value !== docs.get(path(picked[0]))?.color) assert.notEqual(JSON.stringify([...to]), JSON.stringify([...docs]), `${id} 拨到 ${value} 没变`);
    }
    const dir = await tempDir(), files = { 'panel.json': JSON.stringify(panel), 'a.board.json': boardFormat.serialize(docs), 'compute.js': compute, ...(start && { 'start.js': start }) };
    await Promise.all(Object.entries(files).map(([file, body]) => writeFile(join(dir, file), body)));
    await run(process.execPath, [TRY, join(dir, 'panel.json'), join(dir, 'a.board.json'), '--compute', join(dir, 'compute.js'), ...(start ? ['--start', join(dir, 'start.js')] : [])]).catch((failed) => assert.fail(failed.stdout || failed.message));
  });
}
