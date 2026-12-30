// 假后端里 `wake` 的一半：把一句话交给会话，闲着就开一轮，正忙就排在这一轮后面。照真的来：
// - 同一个编号、同样的字算同一次：答过的照存下的答，不论是收下了、归档了还是失败；还没答完时又来问，等的是同一次；换了字、换了会话、换了操作就拒绝。
// - 入参只有 `text`：多一个字段、超过 4000 字、只有空白都拒绝。没有别的操作，起流程的那组接口也没有。
// - 传了 `timeout` 又没赶上的，这个编号从此一直答「放弃了」。产品不传，`calls` 里留着每次带了什么。
// - 归档了的答 `told: false`，不开始，也不把它拉出来。`old` 里的会话（升级以前就开着、人还没再说过话的）收下、答 `true`，可是不开始。
// - 会话看到的字前面有一截来源；几条攒在一起的，一轮读完（`rounds`）。
//
// `answers(第几次, 这一次)` 说这一次怎样，默认都收：
//   ok       收了，照常回答
//   mute     收了，回答没等到（人这边等到点为止）；muted 是连平台都没到，也没有回答
//   hang     同 mute，可是到不到点由测试自己管；die 是收了，回答之前这个进程就停了（之后什么都不回答）
//   cut      收了，回答在路上断了：叫的一头得到一个没有 effects 的错。halted 是插件的宿主正停（`interrupted`）。都不是平台答的话，同一个编号再问，得到存下的那一句
//   slow     收了，要等 `world.finish()` 才答；同一个编号再来问的，一起等
//   refuse   一定没收，当场挡下（effects: none），不存；forbidden 是没有这组权限；抛一个错也算这种
//   reject   一定没收，存下了：同一个编号以后都是这一句
//   lost     出了错，说不准收没收（effects: unknown），存下了；其实收了。gone 是其实没收
//   archived 会话归档了（`archived(会话)` 说归档了的也是）
const fail = (code, message, more) => Object.assign(new Error(message), { code, ...more });
const never = () => new Promise(() => {});
const unanswered = new WeakSet(); // 回答没到的几个错：不是平台说的
const dropped = (error) => { unanswered.add(error); return error; };
const NONE = { effects: 'none' };

/** 会话看到的字：平台在前面写明是哪个插件说的。 */
export const asHeard = (text) => `插件「Coda Artifacts」：${text.trim()}`;
/** 随人的话一起带走时的样子：一条一个「- 」，后面几行缩进两格。 */
export const asCarried = (texts) => ['[Coda] 你上一轮之后，这个会话里还发生了这些（顺带告诉你，不需要查询）：', ...texts.map((text) => `- ${asHeard(text).replaceAll('\n', '\n  ')}`)].join('\n');

export function platform({ answers = () => 'ok', archived = () => false } = {}) {
  const book = new Map(); // 编号 → { session, text, ended（存下的结果，Promise） }
  const waiting = new Map(); // 会话 → 收下了还没读的几条
  const running = new Map(); // 会话 → 正在跑的轮
  let turns = 0;
  let finish;
  const finished = new Promise((resolve) => { finish = resolve; });
  const world = {
    answers,
    archived,
    old: new Set(),
    calls: [], // 叫过的每一次：{ session, message, id, options }
    taken: [], // 收下的，一个编号一条
    rounds: [], // 开过的每一轮：{ session, turn, words }
    running, // 会话 → 正在跑的轮
    finish,
    /** 会话的轮次变了：`turn` 是 null 是停下了。 */
    onTurn() {},
    /** 会话开始一轮（人说了话，或者有收下的）：等着的几条一起读。 */
    begin(session) {
      const turn = `turn-${(turns += 1)}`;
      running.set(session, turn);
      world.rounds.push({ session, turn, words: (waiting.get(session) ?? []).map(asHeard).join('\n\n') });
      waiting.delete(session);
      world.old.delete(session);
      world.onTurn(session, turn);
      return turn;
    },
    /** 这一轮做完；有等着的就接着开下一轮。 */
    end(session) {
      running.delete(session);
      world.onTurn(session, null);
      if (waiting.has(session) && !world.old.has(session)) world.begin(session);
    },
    /** `unheard()`：这一次等不到回答了，人这边该到点了（mock-coda.mjs 接）。怎么答的记在这一次的 `answer`：taken、archived、refused、unsure（答了、说不准）、silent（没答、回答没到）。 */
    async call(resource, operation, input, options = {}, unheard = () => {}) {
      const one = { session: resource?.id, message: input?.text, id: options.id, options };
      const noted = (answer) => Object.defineProperty(one, 'answer', { value: answer, configurable: true }); // 比对两次叫的一样不一样时不算它
      noted('silent');
      try {
        const answer = await answered(one, resource, operation, input, options, unheard);
        noted(answer.told ? 'taken' : 'archived');
        return answer;
      } catch (error) {
        noted(unanswered.has(error) ? 'silent' : error.effects === 'none' && error.code !== 'idempotency_conflict' ? 'refused' : 'unsure');
        throw error;
      }
    },
  };
  async function answered(one, resource, operation, input, options, unheard) {
    const { id, timeout } = options;
    if (resource?.kind !== 'coda/thread@1' || operation !== 'wake') throw fail('not_found', `没有这个操作：${resource?.kind} ${operation}`, NONE);
    const { text, ...more } = input ?? {};
    const { session } = one;
    world.calls.push(one);
    const how = await Promise.resolve().then(() => world.answers(world.calls.length, one)).catch((error) => { throw Object.assign(error, NONE, error); });
    if (how === 'refuse') throw fail('invalid_state', '现在做不了', NONE);
    if (how === 'forbidden') throw fail('forbidden', '插件没有做这件事的权限', NONE);
    if (how === 'muted') {
      unheard();
      return never();
    }
    const before = book.get(id);
    if (before && (before.session !== session || before.text !== text)) throw fail('idempotency_conflict', '调用编号已经用于不同的内容', NONE);
    if (!before) {
      const take = () => {
        world.taken.push(one);
        waiting.set(session, [...waiting.get(session) ?? [], text]);
        if (!running.has(session) && !world.old.has(session)) world.begin(session);
        return { told: true };
      };
      const run = () => {
        if (Object.keys(more).length > 0) throw fail('invalid_input', `不认识的字段：${Object.keys(more)}`, NONE);
        if (typeof text !== 'string' || !text.trim() || text.length > 4000 || text.includes('\0')) throw fail('invalid_input', '字不合格', NONE);
        if (how === 'reject') throw fail('not_found', '插件不在这个会话的目录里生效', NONE);
        if (how === 'archived' || world.archived(session)) return { told: false };
        if (how === 'gone') throw fail('internal', '出错了', { effects: 'unknown' });
        const answer = take();
        if (how === 'lost') throw fail('internal', '出错了', { effects: 'unknown' });
        return answer;
      };
      const entry = { session, text };
      entry.ended = Promise.resolve().then(run);
      if (how === 'slow') entry.ended = entry.ended.then((answer) => finished.then(() => answer));
      if (timeout !== undefined) {
        let late;
        entry.ended = Promise.race([entry.ended, new Promise((_, reject) => { late = setTimeout(() => reject(fail('gave_up', '叫的一方放弃了这一次', { effects: 'unknown' })), timeout); })]).finally(() => clearTimeout(late));
      }
      entry.ended.catch(() => {});
      book.set(id, entry);
    }
    const { ended } = book.get(id);
    if (['cut', 'halted'].includes(how)) {
      await ended.catch(() => {});
      throw dropped(how === 'cut' ? new Error('连接断了') : fail('interrupted', '插件宿主停了', { effects: 'unknown' }));
    }
    if (['mute', 'hang', 'die'].includes(how)) {
      await ended.catch(() => {});
      if (how === 'mute') unheard();
      return never();
    }
    return structuredClone(await ended);
  }
  return world;
}
