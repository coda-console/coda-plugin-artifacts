// 一句话说着几处：加、减、换、没了、没写完的两份来回、没听到回音再交。
// 两种假格式：一处一个锚的（段落，最多三处），几样装进一个锚的（板，选中归它自己存）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { placeOf, sparePoints } = await load('editor-kit/src/collab/places');
const { pickingBar } = await load('editor-kit/src/collab/picks');
const { hostPicking } = await load('editor-kit/src/collab/picking');
const { hearShift } = await load('editor-kit/src/chrome/shift');
const { tellFirst } = await load('editor-kit/src/collab/told');

/** 模块那边：只按编号认「同一句又交了一次」，回答原来那条。 */
function moduleSide() {
  const threads = [];
  const world = { threads, deaf: false, refuse: false, hold: null };
  world.capability = {
    list: async () => [...threads],
    onChange: () => () => {},
    async create({ operation, text, ...input }) {
      await world.hold?.();
      if (world.refuse) throw new Error('断了');
      let made = threads.find((one) => one.operation === operation);
      if (!made) {
        made = { id: `t${threads.length + 1}`, ...input, places: input.places?.map((one) => ({ ...one, location: {} })), location: input.location ?? {}, operation, status: 'open', messages: [{ id: 'm', author: { kind: 'person', name: '我' }, text, at: '' }] };
        if (!made.places) delete made.places;
        threads.push(made);
      }
      if (world.deaf) throw new Error('没听到回音');
      return made;
    },
    sendToAgent: async (id) => threads.find((one) => one.id === id),
  };
  return world;
}

async function page(t, format, { world = moduleSide(), kept = null } = {}) {
  const said = [];
  const disk = { text: kept };
  const comments = createComments({
    canComment: () => true, canSendToAgent: () => true, notify: ({ title, description }) => said.push(description ? `${title}｜${description}` : title),
    opensCreated: () => false, draftStore: () => ({ read: () => disk.text, write: (text) => { disk.text = text; } }), ...format.adapter,
  });
  await comments.start(world.capability);
  t.after(() => comments.stop());
  const state = () => comments.store.getState();
  const words = (anchor) => comments.adapter.serialize(anchor);
  return {
    comments, state, world, said, disk, format, picks: comments.picks,
    /** 写着的那句话：几处、字。 */
    open: () => state().open && [state().open.places.map((one) => words(one.anchor)).join('+'), state().open.text],
    drafts: () => state().drafts.map((one) => [one.places.map((each) => words(each.anchor)).join('+'), one.text]),
    kept: () => JSON.parse(disk.text ?? '{"drafts":[]}').drafts.map(({ operation, ...one }) => one),
    type: (text) => state().writeWords(state().open.id, text),
    send: () => comments.create(state().open.anchor, state().open.text, { draft: state().open.id }),
    bar: () => {
      const bar = pickingBar(comments.picks, state().adding);
      return bar && [bar.said, ...bar.acts.map((one) => `${one.label}${one.disabled ? '（灰）' : ''}`), `[${bar.go.label}]${bar.go.disabled ? '（灰）' : ''}`].join(' ');
    },
    press: (label) => { const bar = pickingBar(comments.picks, state().adding); [...bar.acts, bar.go].find((one) => one.label === label).run(); },
  };
}

/** 一处一个锚：段落。`外>内` 是换大一圈以前以后；`@3` 是现在挪到了第几行；`into`：文件一改，这一处并到了哪一处。 */
function paragraphs() {
  const world = { gone: new Set(), at: new Map(), into: new Map(), selected: null, went: [] };
  const base = (anchor) => anchor.split('@')[0];
  const adapter = {
    parse: (anchor) => anchor, serialize: (anchor) => anchor, label: (anchor) => `「${base(anchor)}」`, wholeArtifact: () => '',
    same: (a, b) => base(a) === base(b), reveal: (anchor) => world.went.push(anchor),
    many: {
      most: 3, other: false,
      more: (places) => places.every((one) => one !== ''),
      takes: (place) => place !== '' && !place.startsWith('字:'),
      now: (place) => world.into.get(place) ?? (world.at.has(base(place)) ? `${base(place)}@${world.at.get(base(place))}` : place),
      gone: (place) => world.gone.has(base(place)),
      acts: (places) => [{ id: 'bigger', label: '大一圈', disabled: places.length === 0, run: () => { const last = world.page.picks.places().at(-1); world.page.picks.swap(last.id, `外${last.anchor}`); } }],
      settle: () => { if (world.selected) world.page.picks.add([world.selected]); world.selected = null; },
    },
  };
  return { world, adapter };
}
async function paper(t, options) {
  const format = paragraphs();
  const one = await page(t, format, options);
  format.world.page = one;
  return Object.assign(one, { paper: format.world });
}

/** 几样装进一个锚：板。锚带着算好的位置；拆开的只有它自己。 */
function boards() {
  const world = { ids: [], all: [] };
  const ids = (anchor) => anchor.anchor.slice(1).split(',');
  const of = (list) => ({ anchor: `#${list.join(',')}`, location: { ids: list }, label: list.length > 1 ? `${list[0]} 等 ${list.length} 个` : list[0] });
  const adapter = {
    parse: (anchor) => ({ anchor }), serialize: (anchor) => anchor.anchor, label: (anchor) => anchor.label ?? anchor.anchor, location: (anchor) => anchor.location ?? {},
    many: {
      most: 50, other: true,
      more: (places) => places.every((one) => one.anchor.startsWith('#')),
      takes: (place) => place.anchor.startsWith('#'),
      join: (places) => [of(places.flatMap(ids))],
      split: (stored) => (stored.anchor.startsWith('#') ? ids(stored).map((id) => ({ anchor: `#${id}` })) : [stored]),
      whole: (places) => (places.length === world.all.length ? { anchor: '一片', label: '这一片' } : undefined),
      full: () => '一次最多点名 50 样，去掉几样再说',
      hand: { read: () => world.ids.map((id) => ({ id, anchor: { anchor: `#${id}` } })), write: (places) => { world.ids = places.map((one) => ids(one.anchor)[0]); } },
    },
  };
  return { world, adapter, of };
}
async function board(t, options) {
  const format = boards();
  return Object.assign(await page(t, format, options), { table: format.world, of: format.of });
}

test('选着几处再说：三处交一条，头一处照旧是 anchor，别的在 places；只有一处时没有 places', async (t) => {
  const one = await paper(t);
  assert.equal(one.picks.pick(['甲', '乙', '丙']), 'added');
  assert.equal(one.picks.say(), true);
  assert.deepEqual([one.open(), one.state().chosen], [['甲+乙+丙', ''], []]);
  one.type('排齐');
  assert.deepEqual(one.kept(), [{ anchor: '甲', places: [{ anchor: '乙' }, { anchor: '丙' }], text: '排齐' }]);
  assert.equal(await one.send(), true);
  const [thread] = one.world.threads;
  assert.deepEqual([thread.anchor, thread.places.map((each) => each.anchor), thread.label], ['甲', ['乙', '丙'], '「甲」 等 3 处']);
  assert.deepEqual(one.comments.placesOf(thread).map((each) => each.anchor), ['甲', '乙', '丙']);
  assert.deepEqual([one.open(), one.drafts(), one.disk.text], [null, [], null], '说完两边都干净');
  one.picks.pick(['丁']);
  one.picks.say();
  one.type('只说它');
  assert.deepEqual(one.kept(), [{ anchor: '丁', text: '只说它' }]);
  await one.send();
  assert.equal('places' in one.world.threads[1], false);
  assert.equal(one.world.threads[1].label, '「丁」');
});

test('底下那一条：没有别的能做的是「取消」「说一句」，有的是「说一句」「完成」，从卡片进来的都只有「完成」', async (t) => {
  const one = await paper(t);
  assert.equal(one.bar(), null);
  one.picks.begin();
  assert.equal(one.bar(), '点一下加上，再点去掉 大一圈（灰） 取消 [说一句]（灰）');
  assert.equal(one.picks.say(), false);
  assert.equal(pickingBar(one.picks, true).short, '点一下加上，再点去掉');
  one.picks.toggle('甲');
  assert.equal(one.bar(), '已选 1 处，再点别处加上 大一圈 取消 [说一句]');
  assert.equal(pickingBar(one.picks, true).short, '已选 1 处', '放不下时换成它');
  one.picks.toggle('乙');
  assert.equal(one.bar(), '已选 2 处 大一圈 取消 [说一句]');
  one.press('大一圈');
  assert.deepEqual(one.picks.places().map((each) => each.anchor), ['甲', '外乙'], '大一圈管的是刚加上的那处');
  one.press('取消');
  assert.deepEqual([one.bar(), one.state().chosen, one.open()], [null, [], null]);
  one.picks.pick(['甲']);
  one.picks.begin();
  one.press('说一句');
  one.type('写到一半');
  one.picks.begin();
  assert.equal(one.bar(), '已选 1 处，再点别处加上 大一圈 [完成]');
  one.picks.toggle('乙');
  one.press('完成');
  assert.deepEqual([one.bar(), one.open()], [null, ['甲+乙', '写到一半']]);

  const two = await board(t);
  two.table.ids = ['a', 'b'];
  two.picks.begin();
  assert.equal(two.bar(), '已选 2 处 说一句 [完成]');
  two.press('完成');
  assert.deepEqual([two.bar(), two.table.ids], [null, ['a', 'b']], '几样还选着，能接着改颜色');
  two.picks.begin();
  two.press('说一句');
  assert.deepEqual(two.open(), ['#a+#b', '']);
  two.picks.begin();
  assert.equal(two.bar(), '已选 2 处 [完成]');
});

test('认同一句话要一处对一处：两处并到了一处的那份，不会被另外两处接着写；先后不同还是同一句', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('旧的');
  const { id } = one.state().open;
  one.paper.into.set('乙', '甲');
  // 列一动，几处就照现在的位置重写。
  one.picks.begin();
  one.picks.toggle('丙');
  one.picks.toggle('丙');
  one.picks.done();
  assert.deepEqual(one.open(), ['甲+甲', '旧的']);
  one.state().setDraft(null);
  one.paper.into.clear();
  one.picks.pick(['甲', '丁']);
  one.picks.say();
  assert.deepEqual([one.open(), one.state().open.id === id], [['甲+丁', ''], false]);
  one.type('新的');
  one.state().setDraft(null);
  one.picks.pick(['丁', '甲']);
  one.picks.say();
  assert.equal(one.open()[1], '新的', '先后不同也认得出');
  assert.deepEqual(one.drafts().map(([, text]) => text).sort(), ['新的', '旧的']);
});

test('加的时候已经没了的不算：不占数、不留在列里；原来那处没了再加，列和存的也是同一份', async (t) => {
  const one = await paper(t);
  const said = () => [one.open()[0], [one.state().open.draft ?? one.state().open.anchor, ...(one.state().open.others ?? [])].join('+')];
  one.paper.gone.add('乙').add('戊');
  assert.equal(one.picks.pick(['乙']), 'same');
  assert.deepEqual(one.state().chosen, []);
  assert.equal(one.picks.pick(['乙', '甲']), 'added');
  assert.equal(one.picks.say(), true);
  one.type('写着');
  one.picks.begin();
  assert.equal(one.picks.add(['乙', '戊']), 'same');
  assert.deepEqual(said(), ['甲', '甲']);
  assert.equal(one.picks.add(['乙', '丙', '戊', '丁']), 'added', '没了的不占那三处');
  assert.deepEqual([...said(), one.said], ['甲+丙+丁', '甲+丙+丁', []]);
  assert.equal(one.picks.swap(one.state().open.places[1].id, '乙'), 'same');
  assert.deepEqual(said(), ['甲+丙+丁', '甲+丙+丁']);
  // 说着的全没了：留着头一处，再加的顶上来。
  for (const name of ['甲', '丙', '丁']) one.paper.gone.add(name);
  one.picks.check();
  assert.equal(one.open()[0], '甲');
  one.paper.gone.delete('乙');
  assert.equal(one.picks.toggle('乙'), 'added');
  assert.deepEqual([...said(), one.open()[1]], ['乙', '乙', '写着']);
});

test('说着几处的小点：标记站着的那处不叠一颗，没了的不画，别的各一颗；标记站在哪一处照位置认，不照先后；只说一处的没有', () => {
  const at = { 甲: { x: 100, y: 0 }, 乙: { x: 240, y: 0 }, 丙: { x: 380, y: 0 }, 没了: null };
  const dots = (names, pin) => {
    const places = names.map(placeOf);
    return sparePoints(places, pin, (name) => at[name]).map(({ id, at: { x } }) => `${places.find((one) => one.id === id).anchor}${x}`).join();
  };
  assert.equal(dots(['甲', '乙', '丙'], { x: 100, y: 0 }), '乙240,丙380');
  assert.equal(dots(['没了', '乙', '丙'], { x: 240, y: 0 }), '丙380', '头一处没了，标记在下一处上');
  assert.equal(dots(['丙', '甲', '乙'], { x: 100, y: 0 }), '丙380,乙240', '列里的先后和存着的不一样');
  assert.equal(dots(['甲', '没了'], { x: 100, y: 0 }), '');
  assert.equal(dots(['甲'], { x: 60, y: 20 }), '', '标记挪开了一点，也只有它自己');
});

test('两处右上角重合：只少标记站着的那一颗，坐标一样的别处照样给', () => {
  const at = { 甲: { x: 100, y: 0 }, 乙: { x: 100, y: 0 }, 丙: { x: 240, y: 0 }, 丁: { x: 240, y: 0 } };
  const dots = (names, pin) => sparePoints(names.map((name) => ({ id: name, anchor: name })), pin, (name) => at[name]).map(({ id }) => id).join();
  assert.equal(dots(['甲', '乙'], at.甲), '乙', '标记站在头一处上，第二处另有一颗');
  assert.equal(dots(['丙', '甲', '乙'], at.甲), '丙,乙', '标记站着的是列里头一个坐标一样的');
  assert.equal(dots(['甲', '丙', '丁'], at.甲), '丙,丁', '别的两处之间重合，两颗都在');
});

test('记着点开的是哪一处：给了就记下，不给就清掉；从「全部批注」打开归回标记', async (t) => {
  const one = await paper(t);
  const thread = { id: 't9', anchor: '甲', places: [{ anchor: '乙' }], status: 'open', messages: [] };
  const [, second] = one.comments.placesOf(thread);
  const seen = () => [one.state().active, one.state().activeAt];
  one.state().setActive(thread.id, second.id);
  assert.deepEqual(seen(), ['t9', 't9:1']);
  one.state().setActive(thread.id);
  assert.deepEqual(seen(), ['t9', null]);
  one.state().setActive(thread.id, second.id);
  one.state().setActive(null);
  assert.deepEqual(seen(), [null, null]);
  one.state().setActive(thread.id, second.id);
  one.comments.show(thread);
  assert.deepEqual(seen(), ['t9', null]);
});

test('点「说一句」「完成」以前，眼前还没加上的先加上', async (t) => {
  const one = await paper(t);
  one.picks.begin();
  one.picks.toggle('甲');
  one.paper.selected = '乙';
  one.press('说一句');
  assert.deepEqual(one.open(), ['甲+乙', '']);
  one.picks.begin();
  one.paper.selected = '丙';
  one.press('完成');
  assert.deepEqual(one.open(), ['甲+乙+丙', '']);
});

test('最多三处：一片加不下就整片都不加，说一声；那句话至少留一处', async (t) => {
  const one = await paper(t);
  assert.equal(one.picks.pick(['一', '二', '三', '四']), 'full');
  assert.deepEqual([one.said.splice(0), one.state().chosen], [['框到 4 处，一次最多 3 处'], []]);
  one.picks.pick(['甲', '乙']);
  assert.equal(one.picks.add(['乙', '丙', '丁']), 'full');
  assert.deepEqual([one.said.splice(0), one.picks.places().map((each) => each.anchor)], [['又框到 2 处，加上就超了，一次最多 3 处'], ['甲', '乙']]);
  assert.equal(one.picks.add(['乙', '丙']), 'added');
  one.picks.say();
  one.picks.begin();
  assert.equal(one.picks.toggle('丁'), 'full');
  assert.deepEqual([one.said.splice(0), one.open()[0]], [['一次最多 3 处，去掉一处再加'], '甲+乙+丙']);
  assert.deepEqual([one.picks.toggle('甲'), one.picks.toggle('乙'), one.picks.toggle('丙')], ['dropped', 'dropped', 'least']);
  assert.deepEqual([one.said.splice(0), one.open()[0]], [['至少留一处'], '丙']);
  assert.equal(one.picks.toggle('字:几个字'), 'refused');
  // 整份的那句话不能再指。
  one.comments.composeWhole();
  assert.equal(one.picks.begin(), false);
});

test('去掉头一处、再加回来：一直是同一份，编号、别的几处的编号、写的字都没换', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('这几处');
  const { id, places } = one.state().open;
  assert.equal(one.picks.drop(places[0].id), 'dropped', '卡片上点那一行的叉，不用先进加减');
  assert.deepEqual([one.open(), one.kept()], [['乙', '这几处'], [{ anchor: '乙', text: '这几处' }]]);
  one.picks.begin();
  one.picks.toggle('甲');
  one.picks.done();
  assert.deepEqual([one.state().open.id, one.open(), one.drafts().length], [id, ['乙+甲', '这几处'], 1]);
  assert.equal(one.state().open.places[0].id, places[1].id);
  assert.notEqual(one.state().open.places[1].id, places[0].id, '再加回来是新的一处');
});

test('两份没写完的话来回换，落到同一处也各是各的：不拼、不换打头的，交了哪份清哪份', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('第一份');
  const first = one.state().open.id;
  one.state().setDraft('甲');
  one.type('第二份');
  const second = one.state().open.id;
  assert.notEqual(first, second, '只点头一处，不是接着写说着两处的那份');
  one.state().openDraft(first);
  one.picks.drop(one.state().open.places[1].id);
  assert.deepEqual([one.open(), one.drafts().sort()], [['甲', '第一份'], [['甲', '第一份'], ['甲', '第二份']]]);
  one.type('第一份改了');
  one.state().openDraft(second);
  assert.deepEqual(one.open(), ['甲', '第二份']);
  one.type('第二份改了');
  one.state().openDraft(first);
  await one.send();
  assert.deepEqual([one.world.threads.map((each) => each.messages[0].text), one.drafts()], [['第一份改了'], [['甲', '第二份改了']]]);
  // 画面上又点了同样的几处（先后不论）：接着写原来那份。
  one.picks.pick(['丙', '丁']);
  one.picks.say();
  one.type('丙丁');
  const third = one.state().open.id;
  one.state().setDraft(null);
  one.picks.pick(['丁', '丙']);
  one.picks.say();
  assert.deepEqual([one.state().open.id, one.open()], [third, ['丙+丁', '丙丁']]);
});

test('交出去没听到回音，又加一处，字没动，再交：新加的那处在（那时起另算一条）', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲']);
  one.picks.say();
  one.type('这里不对');
  one.world.deaf = true;
  assert.equal(await one.send(), false);
  one.world.deaf = false;
  one.picks.begin();
  one.picks.toggle('乙');
  one.picks.done();
  assert.equal(await one.send(), true);
  const about = one.world.threads.map((each) => [each.anchor, ...(each.places ?? []).map((place) => place.anchor)]);
  assert.deepEqual(about, [['甲'], ['甲', '乙']]);
  assert.deepEqual(one.drafts(), []);
});

test('没听到回音以后什么都没改、或只是有一处自己没了、挪了：再交还是那一条', async (t) => {
  for (const between of ['nothing', 'gone', 'moved', 'reload', 'back']) {
    const one = await paper(t);
    one.picks.pick(['甲', '乙', '丙']);
    one.picks.say();
    one.type('这里不对');
    one.world.deaf = true;
    await one.send();
    one.world.deaf = false;
    let now = one;
    if (between === 'gone') { one.paper.gone.add('乙'); one.picks.check(); assert.deepEqual([one.open()[0], one.said.at(-1)], ['甲+丙', '有 1 处已经没了']); }
    if (between === 'moved') one.paper.at.set('甲', 9);
    if (between === 'back') { one.state().setDraft('丁'); one.state().openDraft(one.state().drafts[0].id); }
    if (between === 'reload') {
      now = await paper(t, { world: one.world, kept: one.disk.text });
      now.state().openDraft(now.state().drafts[0].id);
      assert.deepEqual(now.open(), ['甲+乙+丙', '这里不对']);
    }
    assert.equal(await now.send(), true, between);
    assert.deepEqual([now.world.threads.length, now.drafts()], [1, []], between);
  }
});

test('人改了字、加、去、把一处换大一圈，都不再用旧编号', async (t) => {
  const changes = {
    words: (one) => one.type('换个说法'),
    add: (one) => { one.picks.begin(); one.picks.toggle('丁'); one.picks.done(); },
    drop: (one) => one.picks.drop(one.state().open.places[0].id),
    swap: (one) => one.picks.swap(one.state().open.places[1].id, '外乙'),
  };
  for (const [name, change] of Object.entries(changes)) {
    const one = await paper(t);
    one.picks.pick(['甲', '乙']);
    one.picks.say();
    one.type('这里不对');
    one.world.refuse = true;
    await one.send();
    const { operation } = one.state().open;
    assert.ok(operation, name);
    change(one);
    assert.equal(one.state().open.operation, undefined, name);
    assert.equal(one.state().drafts[0], one.state().open, '开着的和留着的是同一份');
  }
});

test('正在交的时候又加了一处：交成的是原来那几处，改过的那份还在', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲']);
  one.picks.say();
  one.type('这里不对');
  let go;
  one.world.hold = () => new Promise((done) => { go = done; });
  const going = one.send();
  one.picks.begin();
  one.picks.toggle('乙');
  go();
  assert.equal(await going, true);
  assert.deepEqual([one.world.threads.map((each) => each.places), one.open(), one.drafts()], [[undefined], ['甲+乙', '这里不对'], [['甲+乙', '这里不对']]]);
  assert.equal(one.bar(), '已选 2 处 大一圈 [完成]', '还在加减，没被打断');
});

test('正在交的时候有一处自己没了：话没人改过，交成了就清掉', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('这里不对');
  let go;
  one.world.hold = () => new Promise((done) => { go = done; });
  const going = one.send();
  one.paper.gone.add('甲');
  one.picks.check();
  go();
  assert.equal(await going, true);
  assert.deepEqual([one.world.threads.length, one.open(), one.drafts()], [1, null, []]);
});

test('有一处没了：从列里去掉，说一声；搁着的那份另说；全没了也留着头一处', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('搁着');
  one.state().setDraft(null);
  one.picks.pick(['乙', '丙']);
  one.paper.gone.add('乙');
  one.picks.check();
  assert.deepEqual([one.said.splice(0), one.picks.places().map((each) => each.anchor), one.drafts()], [['有 1 处已经没了｜没写完的那句话，有 1 处已经没了'], ['丙'], [['甲', '搁着']]]);
  one.picks.check();
  assert.deepEqual(one.said, [], '说过的不再说');
  one.picks.pick(['丁', '戊']);
  one.picks.say();
  one.type('都没了');
  one.paper.gone.add('丁').add('戊');
  one.picks.check();
  assert.deepEqual([one.said, one.open()], [['有 1 处已经没了'], ['丁', '都没了']]);
});

test('存的、交的都是现在的位置；文件改了叫一声就重存，页面里的编号不变', async (t) => {
  const one = await paper(t);
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('挪了');
  const ids = one.state().open.places.map((each) => each.id);
  one.paper.at.set('乙', 7);
  one.comments.keepDrafts();
  assert.deepEqual(one.kept(), [{ anchor: '甲', places: [{ anchor: '乙@7' }], text: '挪了' }]);
  one.world.refuse = true;
  await one.send();
  assert.deepEqual([one.state().open.places.map((each) => each.id), one.open()[0]], [ids, '甲+乙@7']);
  one.world.refuse = false;
  await one.send();
  assert.deepEqual(one.world.threads[0].places.map((each) => each.anchor), ['乙@7']);
});

test('问一处现在的写法时说清是存还是交：存给下次打开的可以写成另一样，交的不受影响', async (t) => {
  const one = await paper(t);
  const { many } = one.picks;
  const asked = many.now;
  many.now = (place, keeping) => (keeping ? `${place}（存）` : asked.call(many, place));
  one.picks.pick(['甲', '乙']);
  one.picks.say();
  one.type('写了一半');
  assert.deepEqual(one.kept(), [{ anchor: '甲（存）', places: [{ anchor: '乙（存）' }], text: '写了一半' }]);
  assert.deepEqual(one.open(), ['甲+乙', '写了一半']);
  await one.send();
  assert.deepEqual([one.world.threads[0].anchor, one.world.threads[0].places.map((each) => each.anchor)], ['甲', ['乙']]);
});

test('旧版留下的一处一句读得回来，能接着再指；留下的几处读回来先后不变', async (t) => {
  const old = '{"drafts":[{"anchor":"甲","text":"旧版写的","operation":"c-1-2"},{"anchor":"乙","places":[{"anchor":"丙"},{"anchor":null},7,{"anchor":"丁"}],"text":"新版写的"}],"replies":{},"edits":{}}';
  const one = await paper(t, { kept: old });
  assert.deepEqual(one.drafts(), [['甲', '旧版写的'], ['乙+丙+丁', '新版写的']]);
  one.state().setDraft('甲');
  assert.equal(one.state().open.operation, 'c-1-2');
  one.picks.begin();
  one.picks.toggle('乙');
  one.picks.done();
  assert.deepEqual(one.kept(), [{ anchor: '甲', places: [{ anchor: '乙' }], text: '旧版写的' }, { anchor: '乙', places: [{ anchor: '丙' }, { anchor: '丁' }], text: '新版写的' }]);
});

test('几样装进一个锚的：留的、交的和旧版一个样，没有 places；拆得开、去得掉，剩一样就是它自己', async (t) => {
  const one = await board(t);
  const group = one.of(['a', 'b', 'c']);
  one.state().setDraft(group);
  assert.equal(one.state().draft, group, '交来的那个对象原样用');
  one.type('排齐');
  assert.deepEqual(one.kept(), [{ anchor: group, text: '排齐' }]);
  assert.equal(one.state().open.places.length, 3);
  one.picks.drop(one.state().open.places[0].id);
  assert.deepEqual(one.kept(), [{ anchor: one.of(['b', 'c']), text: '排齐' }]);
  one.state().setDraft(null);
  one.state().setDraft(one.of(['c', 'b']));
  assert.deepEqual(one.open(), ['#b+#c', '排齐'], '先后不同也是那几样');
  one.picks.begin();
  one.picks.toggle({ anchor: '#d' });
  one.picks.done();
  await one.send();
  const [thread] = one.world.threads;
  assert.deepEqual([thread.anchor, 'places' in thread, thread.label, thread.location], ['#b,c,d', false, 'b 等 3 个', { ids: ['b', 'c', 'd'] }]);
  assert.deepEqual(one.comments.placesOf(thread).map((each) => each.anchor.anchor), ['#b', '#c', '#d']);
  // 不能再指的（一片地方）：一处，不出「再指一处」。
  one.state().setDraft({ anchor: '一片' });
  assert.deepEqual([one.state().open.places.length, one.picks.begin()], [1, false]);
});

test('板上选着的不限多少，说一句时才看：整片都在按这一片说，夹着没选的不开卡片、说一声', async (t) => {
  const one = await board(t);
  one.table.all = Array.from({ length: 60 }, (_, n) => `e${n}`);
  assert.equal(one.picks.pick(one.table.all.map((id) => ({ anchor: `#${id}` }))), 'added');
  assert.equal(one.picks.say(), true);
  assert.deepEqual(one.open(), ['一片', '']);
  one.state().setDraft(null);
  one.table.ids = one.table.all.slice(0, 51);
  assert.equal(one.picks.say(), false);
  assert.deepEqual([one.open(), one.said, one.table.ids.length], [null, ['一次最多点名 50 样，去掉几样再说'], 51]);
  one.table.ids = one.table.all.slice(0, 50);
  assert.equal(one.picks.say(), true);
  one.picks.begin();
  assert.equal(one.picks.toggle({ anchor: '#e55' }), 'full', '写着的那句话，加的时候就看');
});

test('别的一句开了、收了，加减就停；图片那样一处一句的，没有加减这回事', async (t) => {
  const one = await paper(t);
  one.picks.begin();
  one.state().setActive(null);
  assert.equal(one.state().adding, true, '收批注卡片不算');
  one.picks.toggle('甲');
  one.picks.say();
  one.picks.begin();
  one.type('加减着也能写进去');
  assert.equal(one.state().adding, true);
  one.state().setDraft('乙');
  assert.equal(one.state().adding, false);
  one.picks.begin();
  one.state().setDraft(null);
  assert.equal(one.state().adding, false);
  const { adapter: { many, ...plain } } = paragraphs();
  const single = createComments({ canComment: () => true, canSendToAgent: () => true, ...plain });
  assert.equal(single.picks, null);
  assert.deepEqual(single.placesOf({ id: 't', anchor: '甲', places: [{ anchor: '乙' }] }).map((each) => each.anchor), ['甲']);
});

/** 一扇只会派事件的窗。 */
function pane(t) {
  const win = Object.assign(new EventTarget(), { document: { activeElement: null } });
  // Node 的 removeEventListener 不认光写一个 true 的捕获，页面认。
  win.removeEventListener = (type, listener, capture) => EventTarget.prototype.removeEventListener.call(win, type, listener, { capture });
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
  t.after(() => (had ? Object.defineProperty(globalThis, 'window', had) : Reflect.deleteProperty(globalThis, 'window')));
  win.fire = (type, props) => {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    win.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return win;
}

test('底下那一条跟着换；Esc 一下只退一层：开着层先归外框，没在加减不吃', async (t) => {
  const win = pane(t);
  const one = await paper(t);
  const chrome = { bars: [], layer: null, picking(bar) { this.bars.push(bar && bar.said); }, state: { get: () => ({ layer: chrome.layer }) } };
  const hosted = hostPicking(chrome, one.comments);
  assert.equal(win.fire('keydown', { key: 'Escape' }), false);
  one.picks.begin();
  one.picks.toggle('甲');
  one.state().setListOpen(false);
  assert.deepEqual(chrome.bars.splice(0), ['点一下加上，再点去掉', '已选 1 处，再点别处加上'], '没变的不重画');
  chrome.layer = 'name';
  assert.equal(win.fire('keydown', { key: 'Escape' }), false);
  assert.equal(one.state().adding, true);
  chrome.layer = null;
  assert.equal(win.fire('keydown', { key: 'Escape' }), true);
  assert.deepEqual([chrome.bars.splice(0), one.state().chosen], [[null], []], '没有别的能做的，Esc 就是取消');
  one.state().setDraft('甲');
  one.type('写着');
  one.picks.begin();
  one.picks.toggle('乙');
  win.fire('keydown', { key: 'Escape' });
  assert.deepEqual([one.state().adding, one.open()], [false, ['甲+乙', '写着']], '从卡片进来的，Esc 回到卡片');
  one.picks.begin();
  hosted.stop();
  assert.equal(chrome.bars.at(-1), null);
  assert.equal(win.fire('keydown', { key: 'Escape' }), false);
});

test('底下那几颗点的时候照现在的几处办：换大一圈以后数和字都没变，再点还能再大一圈', async (t) => {
  pane(t);
  const format = paragraphs();
  // 格式就用交给它的那一列，不自己再问一遍。
  format.adapter.many.acts = (places) => [{ id: 'bigger', label: '大一圈', run: () => one.picks.swap(places.at(-1).id, `外${places.at(-1).anchor}`) }];
  const one = await page(t, format);
  let bar = null;
  const hosted = hostPicking({ picking: (next) => { bar = next; }, state: { get: () => ({ layer: null }) } }, one.comments);
  one.picks.pick(['甲', '乙']);
  one.picks.begin();
  bar.acts[0].run();
  bar.acts[0].run();
  assert.deepEqual(one.picks.places().map((each) => each.anchor), ['甲', '外外乙']);
  hosted.stop();
});

test('按着 ⇧：松开、换窗就回来；拖着的时候不变；正在打字的不算，鼠标动了也不算', (t) => {
  const win = pane(t);
  const heard = [];
  const ear = hearShift(win, (on) => heard.push(on));
  const mouse = (type, shiftKey, buttons = 0) => win.fire(type, { shiftKey, buttons, pointerType: 'mouse' });
  win.fire('keydown', { shiftKey: true });
  win.fire('keyup', { shiftKey: false });
  assert.deepEqual(heard.splice(0), [true, false]);
  mouse('pointermove', true);
  mouse('pointerdown', true, 1);
  win.fire('keyup', { shiftKey: false });
  assert.deepEqual(heard.splice(0), [true]);
  mouse('pointerup', false);
  assert.deepEqual(heard.splice(0), [false]);
  const field = { closest: () => ({}) };
  win.document.activeElement = { closest: () => null, shadowRoot: { activeElement: field } };
  win.fire('keydown', { shiftKey: true });
  mouse('pointermove', true);
  assert.deepEqual(heard, [], '框在影子树里也认得出');
  win.document.activeElement = null;
  mouse('pointermove', true);
  ear.stop();
  win.fire('keydown', { shiftKey: true });
  assert.deepEqual(heard, [true, false]);
});

test('头两次才说的：记在 localStorage 里，那里还在就接着数，没了（Coda 里关一次页面）从头数；读写不了也只说两次', (t) => {
  const store = new Map();
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }, configurable: true });
  t.after(() => (had ? Object.defineProperty(globalThis, 'localStorage', had) : Reflect.deleteProperty(globalThis, 'localStorage')));
  let said = 0;
  const tell = (key) => tellFirst(key, () => { said += 1; });
  store.set('ca-told:a', '1');
  assert.deepEqual([tell('a'), tell('a'), said], [true, false, 1]);
  globalThis.localStorage.setItem = () => { throw new Error('满了'); };
  assert.deepEqual([tell('b'), tell('b'), tell('b'), said], [true, true, false, 3]);
});

/** 随机走，另记一份人看到的（几处、字）：每一步比开着的、搁着的，交成的就是人最后看到的。 */
test('随机：写几份、加减换、有的没了、断了再交、重开，存下的就是人最后看到的，字一个不丢', async (t) => {
  const NAMES = ['甲', '乙', '丙', '丁', '戊'];
  const first = Number(process.env.MANY_SEED ?? 1);
  const rounds = Number(process.env.MANY_ROUNDS ?? 300);
  for (let seed = first; seed < first + rounds; seed += 1) {
    const { next, pick } = random(seed);
    let one = await paper(t);
    const people = []; // { id, places, text }
    let mine = null;
    const trail = [];
    const why = () => `种子 ${seed}：${trail.join('，')}`;
    const settle = () => { if (mine && mine.text === '') people.splice(people.indexOf(mine), 1); mine = null; };
    const key = (one) => `${one.places.join('+')}|${one.text}`;
    for (let step = 0; step < 24; step += 1) {
      const does = pick(['open', 'type', 'type', 'toggle', 'toggle', 'toggle', 'drop', 'close', 'other', 'gone', 'send', 'deaf', 'deaf', 'reload']);
      trail.push(does);
      if (does === 'open') {
        const places = NAMES.filter(() => next() < 0.4).slice(0, 3);
        if (places.length === 0) continue;
        const same = people.find((each) => each !== mine && each.places.length === places.length && each.places.every((name) => places.includes(name)));
        const own = mine && mine.places.length === places.length && mine.places.every((name) => places.includes(name)) ? mine : null;
        // 几份落在同几处时接着写哪一份，由页面定；下面照编号对。
        one.picks.pick(places);
        one.picks.say();
        if (!own) settle();
        mine = people.find((each) => each.id === one.state().open.id) ?? null;
        if (own) assert.equal(mine, own, why());
        else if (same) assert.ok(mine, why());
        else { assert.equal(mine, null, why()); mine = { id: one.state().open.id, places, text: '' }; people.push(mine); }
      } else if (does === 'type' && mine) {
        const text = pick(['改成红的', '太大了', '往左', '']);
        if (text !== mine.text) mine.sent = false;
        mine.text = text;
        one.type(text);
      } else if (does === 'toggle' && mine) {
        const name = pick(NAMES);
        one.picks.begin();
        one.picks.toggle(name);
        one.picks.done();
        const places = mine.places.includes(name) ? mine.places.filter((each) => each !== name) : [...mine.places, name];
        if (places.length > 0 && places.length <= 3) Object.assign(mine, { places, sent: false });
      } else if (does === 'drop' && mine && mine.places.length > 1) {
        one.picks.drop(one.state().open.places[0].id);
        Object.assign(mine, { places: mine.places.slice(1), sent: false });
      } else if (does === 'close') {
        one.state().setDraft(null);
        settle();
      } else if (does === 'other') {
        const others = people.filter((each) => each !== mine && each.text !== '');
        if (others.length === 0) continue;
        const other = pick(others);
        one.state().openDraft(other.id);
        settle();
        mine = other;
      } else if (does === 'gone') {
        const name = pick(NAMES);
        one.paper.gone.add(name);
        one.picks.check();
        one.paper.gone.delete(name);
        for (const each of people) if (each.places.length > 1) each.places = each.places.filter((other) => other !== name);
      } else if ((does === 'send' || does === 'deaf') && mine && mine.text) {
        one.world.deaf = does === 'deaf';
        const before = one.world.threads.length;
        assert.equal(await one.send(), does === 'send', why());
        // 上回没听到回音、那以后人没改过的，是原来那一条；不然就是新的一条，说的正是人看到的。
        const made = one.world.threads.slice(before).map((each) => `${[each.anchor, ...(each.places ?? []).map((place) => place.anchor)].join('+')}|${each.messages[0].text}`);
        assert.deepEqual(made, mine.sent ? [] : [key(mine)], why());
        mine.sent = true;
        if (does === 'send') {
          people.splice(people.indexOf(mine), 1);
          mine = null;
        }
        one.world.deaf = false;
      } else if (does === 'reload') {
        settle();
        const old = one;
        one = await paper(t, { world: old.world, kept: old.disk.text });
        const list = one.state().drafts;
        assert.equal(list.length, people.length, why());
        const left = [...people];
        for (const each of list) {
          const at = left.findIndex((other) => key(other) === `${each.places.map((place) => place.anchor).join('+')}|${each.text}`);
          assert.ok(at >= 0, why());
          left.splice(at, 1)[0].id = each.id;
        }
      }
      const shown = one.state().open && `${one.open()[0]}|${one.open()[1]}`;
      assert.equal(shown, mine && key(mine), why());
      assert.deepEqual(one.drafts().map((each) => each.join('|')).sort(), people.filter((each) => each.text !== '').map(key).sort(), why());
    }
  }
});
