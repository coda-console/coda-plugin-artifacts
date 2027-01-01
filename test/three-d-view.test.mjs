import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { viewOf } from '../plugin/lib/three-d/desk.mjs';
import { words } from '../plugin/lib/three-d/draw/caption.mjs';
import { OPEN, VIEWS, clipKey, clipNow, directionOf, momentAt, momentNote, readArea, readMoment, readPoint, roundTime, thisMoment, writeArea, writeMoment, writePoint } from '../plugin/lib/three-d/view.mjs';
import { random } from './fixtures/three-d/make.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 3000);
const CLIPS = [{ name: 'Walking' }, { name: 'Take 001' }, { name: '' }, { name: 'Run' }, { name: 'Run' }, { name: '第2段' }];

test('视角的写法：菜单词、两个度数、带时刻', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  const left = readArea('左', CLIPS);
  near(left.yaw, -Math.PI / 2);
  assert.equal(writeArea(left), '左面');
  const both = readArea('35,20 [Take 001 1.3s]', CLIPS);
  near(both.yaw, (35 * Math.PI) / 180);
  near(both.pitch, (20 * Math.PI) / 180);
  assert.deepEqual([both.clip, both.time], ['Take 001', 1.3]);
  assert.equal(writeArea(both), '35,20 [Take 001 1.3s]');
  assert.deepEqual(readArea('[Walking 0s]', CLIPS), { clip: 'Walking', time: 0 });
  assert.equal(readArea('[Walking 1.3s] 顶上', CLIPS).pitch, 1.55);
  assert.deepEqual(readArea('', CLIPS), {});
  assert.equal(writeArea(OPEN), '刚打开时');
  assert.equal(VIEWS.length, 7);
  for (const bad of ['左上', '35', '35,120', '[Walking]', '[Walking 1.3s', '[跑 1s]', '1,2,3']) assert.ok(readArea(bad, CLIPS).problem, bad);
});

test('差一点到半圈的：四舍五入以后也写 180', () => {
  for (const yaw of [-179.96, -180, 180, 179.96, -540.04]) {
    const written = writeArea({ yaw: (yaw * Math.PI) / 180, pitch: 0.3 });
    assert.equal(written, '180,17.2', String(yaw));
    assert.equal(writeArea(readArea(written)), written);
  }
});

test('方向：0 度从 +Z 看，绕转正的往 +X，抬高正的在上面', () => {
  const round = (v) => v.map((x) => Math.round(x * 1000) / 1000 + 0);
  assert.deepEqual(round(directionOf(0, 0)), [0, 0, 1]);
  assert.deepEqual(round(directionOf(Math.PI / 2, 0)), [1, 0, 0]);
  assert.deepEqual(round(directionOf(0, Math.PI / 2)), [0, 1, 0]);
});

test('段名的叫法：没名字、重名、长得像「第2段」的用序号', () => {
  assert.deepEqual(CLIPS.map((_, i) => clipKey(CLIPS, i)), ['Walking', 'Take 001', '第3段', '第4段', '第5段', '第6段']);
});

test('随机：点和时刻写出来读回是同一处，再写一字不差', () => {
  const r = random(7);
  const pieces = ['Walk', ' ', '  ', '[', ']', '#', '「', '」', '%', '%5D', '.', ',', 's', '1.3s', ' 2s', '>>', '\n', '\u2028', '第', '段', '2', '走路', '🚶'];
  for (let round = 0; round < ROUNDS; round += 1) {
    const clips = Array.from({ length: 1 + r.int(4) }, () => ({ name: Array.from({ length: r.int(5) }, () => r.pick(pieces)).join('') }));
    const at = r.int(clips.length);
    const time = r.chance(0.1) ? 0 : r.next() * 10 ** r.int(5);
    const written = writeMoment(clipKey(clips, at), time);
    assert.ok(written.startsWith('[') && written.endsWith(']') && written.indexOf(']') === written.length - 1 && !/[「\n\r\u2028]/.test(written), `方括号里混进了拆地址认的字：${JSON.stringify(written)}`);
    const read = readMoment(written.slice(1, -1), clips);
    assert.equal(read?.clip, clipKey(clips, at), written);
    assert.ok(Math.abs(read.time - time) <= 0.005 + 1e-9, written);
    assert.equal(writeMoment(read.clip, read.time), written);
    const spot = { yaw: (r.next() - 0.5) * 7, pitch: (r.next() - 0.5) * 3, clip: clipKey(clips, at), time };
    const area = writeArea(spot);
    assert.equal(writeArea(readArea(area, clips)), area, area);

    const point = Array.from({ length: 3 }, () => (r.chance(0.1) ? r.pick([0, -0, 1e-12, -1e21, 123456]) : (r.next() - 0.5) * 10 ** (r.int(14) - 7)));
    const text = writePoint(point);
    const back = readPoint(text.slice(1, -1));
    assert.ok(back, text);
    back.forEach((value, k) => assert.ok(Math.abs(value - point[k]) <= Math.abs(point[k]) * 5e-4, `${text} 读回差太多`));
    assert.equal(writePoint(back), text);
    assert.equal(readMoment(text.slice(1, -1), clips), null, '点不能被认成时刻');
    assert.equal(readPoint(written.slice(1, -1)), null, '时刻不能被认成点');
  }
});

test('时刻超出那一段动画：不收，说一共多长；照写进地址的精度比', () => {
  const clips = [{ name: 'Walking', long: 0.958333 }];
  assert.deepEqual(readArea('[Walking 1.3s]', clips), { problem: '「Walking」一共 0.96 秒，没有 1.3 秒' });
  assert.deepEqual(readArea('左 [Walking 0.97s]', clips), { problem: '「Walking」一共 0.96 秒，没有 0.97 秒' });
  // 页面停在末尾写出来的是 0.96，比实长多一点点，得收。
  for (const time of [0, 0.5, 0.95, 0.958333, 0.96]) assert.equal(readArea(`[Walking ${time}s]`, clips).problem, undefined, String(time));
});

test('批注记的那一刻换过了（段没了、短了）：后台画图、一行地址、页面问的是同一个函数', () => {
  const clips = [{ name: 'Idle', long: 2 }, { name: 'Walk', long: 1 }];
  const at = (place, list = clips) => momentAt({ clips: list }, place);
  assert.deepEqual(at({ clip: 'Walk', time: 0.5 }), { index: 1, clip: 'Walk', time: 0.5, changed: null });
  assert.deepEqual(at({ clip: 'Walk', time: 1.004 }), { index: 1, clip: 'Walk', time: 1, changed: null }, '停在末尾写出来的数不算短了');
  assert.deepEqual(at({ clip: 'Walk', time: 1.5 }), { index: 1, clip: 'Walk', time: 1, changed: 'short' });
  assert.deepEqual(at({ clip: 'Jump', time: 0.5 }), { index: 0, clip: 'Idle', time: 0, changed: 'gone' });
  assert.deepEqual(at({ clip: 'Jump', time: 0.5 }, []), { index: -1, time: 0, changed: 'gone' });
  assert.equal(at({}), null);
  assert.equal(at({ clip: 'Walk' }).time, 0);

  const documents = new Map([['model', { clips }]]);
  for (const [place, clip, time, changed] of [[{ clip: 'Jump', time: 0.5 }, 'Idle', 0, 'gone'], [{ clip: 'Walk', time: 1.5 }, 'Walk', 1, 'short'], [{ clip: 'Walk', time: 0.5 }, 'Walk', 0.5, undefined]]) {
    const view = viewOf(documents, { place });
    assert.deepEqual([view.clip, view.time, view.changed], [clip, time, changed]);
    const told = threeDPlaces.tell(place, documents);
    assert.deepEqual(told.blocks, [`${clip} ${time}s`]);
    const note = changed && momentNote(changed);
    assert.equal(told.note, note, '地址后面说的');
    assert.equal(words({ view }).split('　')[1], note, '图底下那条字说的');
  }
  assert.equal(momentNote('gone'), '当时那段动画找不到了');
  assert.equal(momentNote('short'), '当时那段动画变短了');
  const still = viewOf(new Map([['model', { clips: [] }]]), { place: { clip: 'Walk', time: 1 } });
  assert.equal(still.changed, 'gone');
  assert.equal(threeDPlaces.tell({ clip: 'Walk', time: 1 }, new Map([['model', { clips: [] }]])).note, '当时那段动画找不到了');
});

test('换文件时完全相同的三段按组内次序认，旧表缺动作时照名字和长度认', () => {
  const table = (...clips) => new Map([['model', { clips, box: { center: [0, 0, 0], size: [1, 1, 1] } }]]);
  const walk = { name: 'Walk', long: 1, curves: 'walk', moves: [] };
  const idle = { name: 'Idle', long: 1, curves: 'idle', moves: [] };
  const before = table(walk, walk, idle, walk), after = table(idle, walk, walk, walk);
  assert.deepEqual([0, 1, 3].map((i) => clipNow(before, after, `第${i + 1}段`)), ['第2段', '第3段', '第4段']);
  const longer = { name: 'Walk', long: 2, curves: 'longer', moves: [] };
  assert.equal(clipNow(table({ name: 'Walk', long: 1 }, longer), table(longer, walk), '第1段'), '第2段');
});

test('停在哪一刻：取此刻、存进批注再打开、写成地址读回来，开头、中间、末尾都还是那一处', () => {
  for (const real of [0.004, 0.0049999, 0.006, 0.0417, 1.2967, 0.0041234567, 1.00500001, 2 / 3]) {
    const long = Number(real.toPrecision(6)), clips = [{ name: 'Blink', long }], model = { src: 'x', clips };
    for (const [what, time] of [['开头', 0], ['中间', real / 2], ['末尾', real]]) {
      const why = `${real} 秒的段，${what}`, moment = thisMoment(clips, 0, time);
      const said = readArea(writeArea(moment), clips);
      assert.deepEqual(said, moment, why);
      for (const from of [moment, said]) {
        const at = momentAt(model, from);
        assert.equal(at.changed, null, why);
        if (what === '中间') assert.ok(at.time > 0 && at.time < long && Math.abs(at.time - time) <= 0.005, why);
        else assert.equal(at.time, what === '开头' ? 0 : long, why);
      }
    }
  }
  assert.deepEqual(thisMoment([], 0, 0), {});
  assert.deepEqual(momentAt({ clips: [{ name: 'Pose', long: 0 }] }, thisMoment([{ name: 'Pose', long: 0 }], 0, 0)), { index: 0, clip: 'Pose', time: 0, changed: null });
  // 写成两位小数的旧数一字不差；舍入过的再舍一遍不变。
  for (let n = 0; n < 2000; n += 1) assert.equal(roundTime(n / 100), n / 100);
  const r = random(7);
  for (let n = 0; n < 5000; n += 1) {
    const time = roundTime(r.next() * 10 ** -r.int(6));
    assert.equal(roundTime(time), time);
  }
  // 从前存下的两位小数：停在末尾的照样停在末尾，超了的照样说短了。
  for (const [long, time, at, changed] of [[0.958333, 0.96, 0.958333, null], [0.0417, 0.04, 0.0417, null], [0.006, 0.01, 0.006, null], [1.2967, 1.3, 1.2967, null], [1.2967, 1.29, 1.29, null], [0.004, 0, 0, null], [1, 1.5, 1, 'short']]) {
    assert.deepEqual(momentAt({ clips: [{ name: 'Walk', long }] }, { clip: 'Walk', time }), { index: 0, clip: 'Walk', time: at, changed }, `${time} / ${long}`);
  }
});
