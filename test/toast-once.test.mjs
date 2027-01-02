// 同一句提示屏上只留一张：标题、说明都一样的用同一个编号交给组件库，还在屏上的那张就接着用、时间重新算，不再添一张。
import assert from 'node:assert/strict';
import test from 'node:test';
import { onceEach } from '../vendor/open-artifacts/packages/ui/src/toast-once.ts';

/** 假的组件库：同编号的换掉原来那张、时间重算（它自己就是这么做的），没给编号的另发一个。 */
function shelf() {
  const shown = new Map();
  let next = 0;
  const manager = {
    add(options) {
      const id = options.id ?? `lib-${++next}`;
      const had = shown.get(id);
      shown.set(id, { ...had, ...options, id, restarted: had ? had.restarted + 1 : 0 });
      return id;
    },
    close: (id) => void shown.delete(id),
  };
  return { toast: onceEach(manager), shown: () => [...shown.values()] };
}
const KEPT = { title: '记下了，助手还没动', description: '攒好了在「批注」里一起发。' };

test('同样的标题加说明：只有一张，时间重新算；收了再来是新的一张', () => {
  const { toast, shown } = shelf();
  const ids = [KEPT, { ...KEPT }, { ...KEPT }].map((one) => toast.add(one));
  assert.equal(new Set(ids).size, 1, '回答的是同一个编号，拿它照样收得掉');
  assert.deepEqual(shown().map(({ title, restarted }) => [title, restarted]), [[KEPT.title, 2]]);
  toast.close(ids[0]);
  toast.add(KEPT);
  assert.deepEqual(shown().map(({ restarted }) => restarted), [0]);
});

test('只有标题的也一样；标题或说明有一个不同的各是一张，标题和说明不会串', () => {
  const { toast, shown } = shelf();
  for (const one of [{ title: '甲' }, { title: '甲' }, { title: '甲', description: '乙' }, { title: '甲', description: '丙' }, { title: '甲乙' }, { title: '乙', description: '甲' }]) toast.add(one);
  assert.equal(shown().length, 5);
});

test('同一句换了记号、时长：照后来的，不留前一次的', () => {
  const { toast, shown } = shelf();
  toast.add({ title: '甲', type: 'error', timeout: 9000 });
  toast.add({ title: '甲' });
  assert.deepEqual(shown().map(({ type, timeout }) => [type, timeout]), [[undefined, undefined]]);
});

test('带按钮的、要人关掉才走的、自己定了编号的：照旧各是一张，也不和会走的那张并', () => {
  const { toast, shown } = shelf();
  const button = { title: '甲', actionProps: { children: '撤销' } };
  const stays = { title: '甲', timeout: 0 };
  for (const one of [button, button, stays, stays, { title: '甲' }]) toast.add(one);
  assert.equal(shown().length, 5);
  assert.equal(toast.add({ title: '甲', id: '自己的' }), '自己的');
  assert.equal(shown().length, 6);
});
