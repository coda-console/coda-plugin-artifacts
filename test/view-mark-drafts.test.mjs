// 回画面上助手那句话写的话，只归开头时的那一处、那个对象；记号挂在草稿那一条上。处理掉的问题，旧卡片点了答法要换成现在的样子。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const { createComments } = await editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' })('editor-kit/src/collab/comments');

const identity = (anchor) => anchor;
/** 浏览器里存着的那一份。 */
const memory = () => {
  let kept = null;
  return { read: () => kept, write: (text) => { kept = text; } };
};

/** 一页：`saved` 是交给模块的新批注，`threads` 是模块那边有的。重开一页用同一份 `world`。 */
async function page(t, world, more = {}) {
  const events = new EventTarget();
  const lay = () => Object.defineProperty(globalThis, 'document', { value: events, configurable: true });
  lay();
  const told = [];
  const comments = createComments({
    parse: identity, serialize: identity, label: identity,
    canComment: () => true, canSendToAgent: () => true,
    notify: (toast) => told.push(toast),
    draftStore: () => world.disk,
  });
  await comments.start({
    list: async () => structuredClone(world.threads),
    onChange: () => () => {},
    create: async (input) => {
      if (world.fail) {
        const code = world.fail;
        world.fail = false;
        world.lost.push(input);
        throw Object.assign(new Error('没写成'), { code });
      }
      world.saved.push(input);
      const thread = { id: `t${world.saved.length}`, ...input, status: 'open', messages: [] };
      world.threads.push(thread);
      return structuredClone(thread);
    },
    ...more,
  });
  t.after(() => {
    lay();
    comments.stop();
    Reflect.deleteProperty(globalThis, 'document');
  });
  const click = (mark, anchor) => events.dispatchEvent(new CustomEvent('ca-reply-mark', { detail: { mark, spot: { anchor, location: {} } } }));
  const state = () => comments.store.getState();
  /** 开着的那个框里现在是什么字。 */
  const shown = () => state().drafts[comments.wordsIndex(state(), state().draft)]?.text ?? '';
  return { comments, click, state, shown, told };
}

const world = () => ({ disk: memory(), saved: [], lost: [], threads: [], fail: false });
const markOf = (session, say = `${session} 的话`) => ({ id: `w-${session}`, session, say });

test('同一处写给 A 的话，点开 B 的那句是空的，发出去的不会改投给 B', async (t) => {
  const at = world();
  const one = await page(t, at);
  one.click(markOf('A'), '同一个段落');
  one.state().writeDraft(one.state().draft, '给 A 的话');
  one.click(markOf('B'), '同一个段落');
  assert.equal(one.shown(), '');
  one.state().writeDraft(one.state().draft, '给 B 的话');
  one.state().setDraft('同一个段落');
  assert.equal(one.shown(), '', '平常写批注开的是平常那句');
  one.click(markOf('A'), '同一个段落');
  assert.equal(one.shown(), '给 A 的话');
  await one.comments.create(one.state().draft, one.shown());
  one.click(markOf('B'), '同一个段落');
  await one.comments.create(one.state().draft, one.shown());
  assert.deepEqual(at.saved.map(({ text, mark }) => [text, mark?.session]), [['给 A 的话', 'A'], ['给 B 的话', 'B']]);
});

test('记号跟着草稿存下：重开一页还在；存着的记号读不通就当平常的，字不丢', async (t) => {
  const at = world();
  const first = await page(t, at);
  first.click(markOf('A'), '一段');
  first.state().writeDraft(first.state().draft, '给 A 的话');
  first.comments.stop();
  const again = await page(t, at);
  again.state().resumeDraft('一段');
  assert.deepEqual(again.comments.markOf(again.state(), '一段'), markOf('A'));
  assert.equal(again.shown(), '给 A 的话');
  again.comments.stop();
  at.disk.write(JSON.stringify({ drafts: [{ anchor: '一段', text: '旧的字', mark: { id: 7 } }, { anchor: '二段', text: '更旧的字' }] }));
  const last = await page(t, at);
  for (const [anchor, text] of [['一段', '旧的字'], ['二段', '更旧的字']]) {
    last.state().resumeDraft(anchor);
    assert.equal(last.shown(), text);
    assert.equal(last.comments.markOf(last.state(), anchor), null);
  }
});

test('随便开、打字、关、换、发（有发不出去的、发着就换了的）、重开，助手又换了一句：每一句都发给它开头时的对象，一个字不丢、不并到别处', async (t) => {
  const PLACES = ['甲段', '乙段'];
  const AGENTS = ['A', 'B'];
  for (let seed = 1; seed <= 150; seed += 1) {
    const { int, pick } = random(seed);
    const at = world();
    let one = await page(t, at);
    /** 每一处留着的：[{ who, words, operation }]，写得最晚的那句在前。`who` 是 null（平常的）或一条记号；发过没成的有编号。 */
    const model = new Map(PLACES.map((place) => [place, []]));
    /** 哪个助手在哪一处的那句话换过几次：发出去一次就换一句，它自己也会换。 */
    const turn = new Map();
    const say = (agent, place) => markOf(agent, `${agent}@${place}#${turn.get(`${agent}@${place}`) ?? 0}`);
    let open = null;
    const same = (a, b) => (a?.say ?? null) === (b?.say ?? null) && (a?.session ?? null) === (b?.session ?? null);
    const held = () => model.get(open.place).find((kept) => same(kept.who, open.who));
    const trail = [];
    const why = () => `seed ${seed}: ${trail.join(' ')}`;
    let typed = 0;
    let sent = 0;
    const next = (agent, place) => turn.set(`${agent}@${place}`, (turn.get(`${agent}@${place}`) ?? 0) + 1);
    /** 发开着的这一句。`during`：发着的时候人又做了什么。 */
    const send = async (during) => {
      const kept = held();
      if (!kept) return;
      const from = open;
      /** 'unavailable'：没送到，编号留着下回再用；'conflict'：编号记过别的内容，下回另起。 */
      const failing = int(4) === 0 ? pick(['unavailable', 'conflict']) : false;
      at.fail = failing;
      const going = one.comments.create(one.state().draft, one.shown());
      // 话发出去了、还没回音：人可以换到别的对象上。
      during?.();
      const moved = open !== from;
      assert.equal(await going, !failing, why());
      const got = (failing ? at.lost : at.saved).at(-1);
      assert.deepEqual([got.anchor, got.text, got.mark?.session, got.mark?.say], [from.place, kept.words, from.who?.session, from.who?.say], why());
      if (kept.operation) assert.equal(got.operation, kept.operation, why());
      if (failing) {
        kept.operation = failing === 'conflict' ? undefined : got.operation;
        return;
      }
      sent += 1;
      assert.equal(at.saved.length, sent, why());
      assert.equal(new Set(at.saved.map((input) => input.operation)).size, sent, why());
      model.set(from.place, model.get(from.place).filter((other) => !same(other.who, from.who)));
      // 有了批注的是那一句话，它是原处说的（字可能已经跟着框挪到别处）。
      if (from.who) next(from.who.session, from.who.say.split(/[@#]/)[1]);
      // 没换地方、没换对象的，框收起来。
      if (!moved || (open && open.place === from.place && same(open.who, from.who))) open = null;
    };
    const steps = {
      click() {
        const [agent, place] = [pick(AGENTS), pick(PLACES)];
        trail.push(`click(${agent},${place})`);
        one.click(say(agent, place), place);
        open = { place, who: say(agent, place) };
      },
      plain() {
        const place = pick(PLACES);
        trail.push(`plain(${place})`);
        one.state().setDraft(place);
        open = { place, who: null };
      },
      resume() {
        const place = pick(PLACES);
        trail.push(`resume(${place})`);
        one.state().resumeDraft(place);
        open = { place, who: model.get(place)[0]?.who ?? null };
      },
      type() {
        if (!open) return;
        const words = `字${(typed += 1)}`;
        trail.push(`type(${words})`);
        one.state().writeDraft(one.state().draft, words);
        model.set(open.place, [{ who: open.who, words }, ...model.get(open.place).filter((kept) => !same(kept.who, open.who))]);
      },
      erase() {
        if (!open) return;
        trail.push('erase');
        one.state().writeDraft(one.state().draft, '');
        model.set(open.place, model.get(open.place).filter((kept) => !same(kept.who, open.who)));
      },
      close() {
        trail.push('close');
        if (int(2)) one.state().setDraft(null);
        else one.state().setActive(null);
        open = null;
      },
      async send() {
        if (!open) return;
        trail.push('send');
        await send();
      },
      async hurried() {
        if (!open) return;
        trail.push('send…');
        await send(() => steps[pick(['click', 'click', 'plain', 'resume', 'close'])]());
      },
      /** 框住的那一片拉大拉小：正写的字跟着走，那边同一个对象的话接在前面。 */
      resize() {
        if (!open) return;
        const place = pick(PLACES);
        trail.push(`resize(${place})`);
        one.state().resizeDraft(place);
        const words = held()?.words;
        if (words !== undefined && place !== open.place) {
          const other = model.get(place).find((kept) => same(kept.who, open.who));
          model.set(open.place, model.get(open.place).filter((kept) => !same(kept.who, open.who)));
          model.set(place, [...model.get(place).filter((kept) => !same(kept.who, open.who)), { who: open.who, words: other ? `${other.words}\n${words}` : words }]);
        } else if (words !== undefined) {
          model.set(place, [...model.get(place).filter((kept) => !same(kept.who, open.who)), { who: open.who, words }]);
        }
        open = { place, who: open.who };
      },
      moveOn() {
        const [agent, place] = [pick(AGENTS), pick(PLACES)];
        trail.push(`moveOn(${agent},${place})`);
        next(agent, place);
      },
      async reload() {
        trail.push('reload');
        one.comments.stop();
        one = await page(t, at);
        open = null;
      },
    };
    const names = ['click', 'click', 'click', 'plain', 'resume', 'type', 'type', 'type', 'erase', 'close', 'send', 'send', 'hurried', 'resize', 'moveOn', 'reload'];
    const check = () => {
      if (open) {
        assert.equal(one.state().draft, open.place, why());
        assert.equal(one.shown(), held()?.words ?? '', why());
        assert.equal(one.comments.markOf(one.state(), open.place)?.say, open.who?.say, why());
      }
      const kept = one.state().drafts.map(({ anchor, text, mark, operation }) => `${anchor}|${mark?.say ?? ''}|${text}|${operation ?? ''}`).sort();
      const wanted = [...model].flatMap(([place, list]) => list.map(({ who, words, operation }) => `${place}|${who?.say ?? ''}|${words}|${operation ?? ''}`)).sort();
      assert.deepEqual(kept, wanted, why());
    };
    for (let n = 0; n < 80; n += 1) {
      await steps[pick(names)]();
      check();
    }
    for (const place of PLACES) {
      while (model.get(place).length > 0) {
        one.state().resumeDraft(place);
        open = { place, who: model.get(place)[0].who };
        check();
        await send();
        check();
      }
    }
    assert.deepEqual(one.state().drafts, [], why());
    one.comments.stop();
  }
});

test('问题在别处处理掉了：旧卡片点现成的答法，卡片换成现在的样子，说的是模块那一句', async (t) => {
  const at = world();
  const question = { id: 'q1', anchor: '一段', label: '一段', status: 'open', mark: { session: 'A', choices: ['保留', '删掉'] }, messages: [{ id: 'm1', author: { kind: 'agent', name: '助手' }, text: '这段还要吗？', at: '2026-12-28T00:00:00Z' }] };
  at.threads.push(question);
  const calls = [];
  const one = await page(t, at, {
    reply: async () => {
      calls.push('reply');
      throw Object.assign(new Error('这个问题已经处理过了，要答先重新打开'), { code: 'conflict' });
    },
    setResolved: async () => {
      calls.push('setResolved');
      return structuredClone(question);
    },
  });
  assert.equal(one.state().threads[0].status, 'open');
  question.status = 'resolved';
  assert.equal(await one.comments.reply('q1', '保留', { choice: true }), false);
  assert.equal(one.state().threads[0].status, 'resolved');
  assert.deepEqual(calls, ['reply']);
  assert.deepEqual(one.told.map((toast) => toast.description), ['这个问题已经处理过了，要答先重新打开']);
});
