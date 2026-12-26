// 送给助手的编号：上一次没听到准话，人原样再点，沿用那次的编号，模块认得出是同一次，不送第二封（docs/module-api.md 第 10 节「发给 agent」）。
// 听到了准话（送到、没送到都算），或送达清单里说那个编号送到了，就忘掉：之后再点是有意再发，换新的。只记在这一页，不自动再交。
import { unheard } from './service.mjs';

/** 新的操作编号。视图不是安全上下文，没有 crypto.randomUUID。 */
export const newOperation = () => `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export function createNumbers() {
  const open = new Map(); // 送的是什么 → 还没听到准话的那次的编号
  const forget = (what, operation) => open.get(what) === operation && open.delete(what);
  return {
    /** 送一次。`what` 一样就是同一样东西；`given`：已经有编号的（写下的那一句的）用它的。 */
    async send(what, go, given) {
      const operation = given ?? open.get(what) ?? newOperation();
      open.set(what, operation);
      try {
        const answer = await go(operation);
        forget(what, operation);
        return answer;
      } catch (error) {
        if (!unheard(error)) forget(what, operation);
        throw error;
      }
    },
    /** 模块的送达清单 { threads, ask } 来了：送到了的都忘掉。 */
    heard({ threads = {}, ask = null }) {
      const told = new Set([...Object.values(threads), ask].filter((one) => one?.result === 'told').map((one) => one.operation?.id));
      for (const [what, operation] of open) if (told.has(operation)) open.delete(what);
    },
  };
}
