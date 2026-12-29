// 测试台里「按 ↑ 当场开始」的假后端：默认叫不动（和没给这组权限的后端一样，别的步骤照旧走留话），`on()` 以后叫得动。
// 收不收、怎么答和单测用的是同一个（test/support/platform.mjs）。
import { platform } from '../test/support/platform.mjs';

export function mockStart() {
  const world = platform();
  const ours = world.listing;
  const starts = {
    world,
    told: [], // 留过的话：[会话, 文字]
    archived: new Set(), // 归档了的会话
    others: [], // 台子的会话清单里没有、这一步要用的会话
    on() { Object.assign(world, { listing: ours, answers: () => 'ok' }); },
    off() {
      Object.assign(world, { listing: { workflows: [] }, answers: () => 'ok' });
      starts.archived.clear();
      starts.others = [];
    },
    /** 接到测试台自己的 `coda` 上。 */
    wrap: (coda) => ({
      ...coda,
      query: (resource, name, input) => (name === 'workflows' ? world.query(resource.id) : coda.query(resource, name, input)),
      call: (...args) => world.call(...args),
      list: async (...args) => [...await coda.list(...args), ...starts.others].map((one) => (starts.archived.has(one.id) ? { ...one, status: { ...one.status, archived: true } } : one)),
      tell: (...said) => {
        starts.told.push(said);
        return coda.tell(...said);
      },
    }),
  };
  starts.off();
  return starts;
}
