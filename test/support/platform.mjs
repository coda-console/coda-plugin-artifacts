// 假后端里「起插件自带的那条流程、带一句话」的一半：照真的做——同一个编号、同样的字算同一次，换了字就拒绝；收下了的进 `taken`，这就是聊天里的那些「你」。
// `answers(第几次, 这一次)` 说这一次怎样，默认都收：
//   ok       收了，照常回答
//   lost     收了，回答丢在路上
//   gone     没收，连接断了（那边说不准，回答和 lost 分不出来）
//   mute     收了，一直不回答；muted 是没收、也不回答
//   refuse   一定没收（effects: none）；forbidden 是没有这组权限
//   die      收了，回答之前这个进程就停了（stopped 置上，之后什么都不回答）
import { START_WORKFLOW } from '../../plugin/lib/host/coda.mjs';

const fail = (code, message, more) => Promise.reject(Object.assign(new Error(message), { code, ...more }));
const never = () => new Promise(() => {});

export function platform({ answers = () => 'ok', flows, listing } = {}) {
  const ours = { id: 'flow-1', spec: { workflow: START_WORKFLOW, plugin: 'coda-artifacts' } };
  const world = {
    answers,
    /** workflows 查询的回答；Error 照抛。 */
    listing: listing ?? { workflows: flows ?? [{ id: 'flow-0', spec: { workflow: START_WORKFLOW, plugin: 'somebody' } }, { id: 'flow-2', spec: { workflow: START_WORKFLOW, plugin: null } }, ours] },
    calls: [], // 叫过的每一次：{ session, message, id }
    taken: [], // 收下的，一个编号一条
    asked: 0,
    query(session) {
      world.asked += 1;
      return world.listing instanceof Error ? Promise.reject(world.listing) : Promise.resolve(structuredClone(world.listing));
    },
    async call(resource, operation, input, options) {
      if (resource.kind !== 'coda/workflow@1' || resource.id !== ours.id || operation !== 'run') throw new Error(`不该起的流程：${JSON.stringify(resource)} ${operation}`);
      const one = { session: input.session, message: input.message, id: options.id };
      world.calls.push(one);
      const how = await world.answers(world.calls.length, one);
      if (how === 'refuse') return fail('invalid_state', '现在做不了', { effects: 'none' });
      if (how === 'forbidden') return fail('forbidden', '插件没有做这件事的权限');
      if (how === 'gone') return fail('connection_lost', '断线了', { effects: 'unknown' });
      if (how === 'muted') return never();
      const before = world.taken.find((each) => each.id === one.id);
      if (before && (before.message !== one.message || before.session !== one.session)) return fail('idempotency_conflict', '调用编号已经用于不同的内容', { effects: 'none' });
      if (!before) world.taken.push(one);
      if (how === 'lost') return fail('connection_lost', '断线了', { effects: 'unknown' });
      if (how === 'mute' || how === 'die') return never();
      return { run: `run-${one.id}`, status: { state: 'running' }, ...(before ? { reused: true } : {}) };
    },
  };
  return world;
}
