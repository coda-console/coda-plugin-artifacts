// 测试台里「交给会话」的假后端：收不收、怎么答和单测用的是同一个（test/support/platform.mjs）。
// 平常照测试台自己给的 `tell(会话, 字)` 答：同一个编号只问它一次，回答 { told: false } 是归档了，抛错是一定没收；一步要别的答法就换 `world.answers`，走完 `reset()`。
import { platform } from '../test/support/platform.mjs';

/** `turns`：台子自己那个会话的轮次（turns-rig.mjs），`rest()` 停下以后走完 `reset()` 会接着开。 */
export function mockStart(turns) {
  const archived = new Set(); // 归档了的会话
  const world = platform({ archived: (session) => archived.has(session) });
  const answers = new Map(); // 调用编号 → tell 的回答
  const limits = new Set(); // 模块还在等的那几次交出
  let tell = () => ({ told: true });
  const usual = async (_, { session, message, id }) => {
    if (archived.has(session)) return 'archived';
    if (!answers.has(id)) answers.set(id, Promise.resolve().then(() => tell(session, message)));
    return (await answers.get(id))?.told === false ? 'archived' : 'ok';
  };
  const starts = {
    world,
    archived,
    turns,
    others: [], // 台子的会话清单里没有、这一步要用的会话
    reset() {
      world.answers = usual;
      world.old.clear();
      archived.clear();
      if (turns?.resting) turns.end();
      starts.others = [];
    },
    /** 给 activate 的：一次交出等到什么时候。平台说了不会再答的，过一小会儿就算到点，不真等 25 秒。 */
    options: {
      handLimit() {
        const limit = new AbortController();
        limits.add(limit);
        return Object.assign(limit.signal, { stop: () => limits.delete(limit) });
      },
      // 看它开始没有的钟走快十倍：不真等 8 秒。
      clock: {
        now: () => Date.now() * 10,
        after(ms, run) {
          const timer = setTimeout(run, ms / 10);
          return () => clearTimeout(timer);
        },
      },
    },
    /** 接到测试台自己的 `coda` 上。 */
    wrap({ tell: own, ...coda }) {
      if (own) tell = own;
      return {
        ...coda,
        call: (resource, operation, input, options) => world.call(resource, operation, input, options, () => { for (const limit of limits) setTimeout(() => limit.abort(), 300); }),
        list: async (...args) => [...await coda.list(...args), ...starts.others].map((one) => (archived.has(one.id) ? { ...one, status: { ...one.status, archived: true } } : one)),
      };
    },
  };
  starts.reset();
  return starts;
}

/** 聊天里那条字点了哪几条的名。 */
export const itemsIn = (words) => [...words.matchAll(/^\[Coda Artifacts 批注 (t-[0-9a-f]{12}#\d+)\]$/gm)].map(([, item]) => item);
/** 会话 `session` 照聊天里那条 `words` 能知道的全部：那几句字，加每一条的附注。只是看，不算它来读过。 */
export async function learnt(comments, id, words, session) {
  const notes = await Promise.all(itemsIn(words).map(async (item) => {
    const [thread, round] = item.split('#');
    const { messages } = await comments.withNote(id, structuredClone(await comments.thread(id, thread)), Number(round), session);
    return messages.map((one) => one.pluginNote).filter(Boolean);
  }));
  return [words, ...notes.flat()].join('\n');
}
