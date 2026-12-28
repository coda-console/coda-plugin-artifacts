// 测试用的撤销：`/act`、`/steps`，和采纳、恢复记进那一栈，都记在内存里。产品那份（steps.mjs）还没合进来，图片页面的测试先用它；合进来就删掉这一份。
import { BufferError } from '../../plugin/lib/errors.mjs';
import { between, layersOf, matrixOf, sawOf } from '../../plugin/lib/image/doc.mjs';
import { heldBy, itemsOf, putItem, sayOf } from '../../plugin/lib/image/items.mjs';

const LAYER = 'layers/';
const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
const equal = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/**
 * `buffer()`：真插件的缓冲层；`pictureOf(文件编号, 原料编号)` → { px, of: [宽, 高] }：放进来的图多大（转过的换成转好的编号）；
 * `changed(文件编号)`：写成了一批；`refuse(图层)`：不能改就回答为什么。
 * 回答 { act(编号, 请求体), of(编号, 栈, 原图) → 还能撤什么, counted(真的处理函数, 编号, 请求, 其余, 'commit' 或 'history')：采纳、恢复照真的做，多记一步 }。
 */
export function stepsAside({ buffer, pictureOf, changed = () => {}, refuse = () => null }) {
  const stacks = new Map();
  const receipts = new Map();

  const sayStep = (step) => (step ? { say: step.say } : null);
  const stackOf = (id, name, src) => {
    const key = `${id} ${name}`;
    if (stacks.get(key)?.src !== src) stacks.set(key, { src, undo: [], redo: [] });
    return stacks.get(key);
  };
  const stepsOf = (stack) => ({ undo: sayStep(stack.undo.at(-1)), redo: sayStep(stack.redo.at(-1)) });
  /** 一个动作 → 几份文档的新样子。 */
  async function change(id, body, documents) {
    const path = LAYER + body.layer;
    const layer = documents.get(path);
    const gone = (id) => new BufferError('missing_document', '那一层已经不在了，这一步没做', { paths: [{ path: LAYER + id }] });
    const over = (id, skip) => {
      const all = layersOf(documents).filter((one) => one.id !== skip);
      const at = id === undefined ? all.length - 1 : all.findIndex((one) => one.id === id);
      if (at < 0) throw gone(id);
      return { in: null, ord: between(all[at].place.ord, all[at + 1]?.place.ord ?? null) };
    };
    if (body.do === 'add') {
      if (layer) throw new BufferError('invalid', `已经有 ${body.layer} 了`);
      const { fit, ...data } = structuredClone(body.data);
      if (data.px) {
        const { of: [w, h], ...used } = await pictureOf(id, data.px);
        Object.assign(data, used, { of: [w, h] });
        if (fit) {
          const k = Math.min(fit[2] / w, fit[3] / h);
          data.size = [w, h].map((v) => Math.max(1, Math.round(v * k)));
          data.at = [0, 1].map((i) => Math.round(fit[i] + (fit[i + 2] - data.size[i]) / 2));
        }
      }
      if (data.area) data.area.about = [{ layer: 'photo', was: matrixOf(documents.get('layers/photo')), saw: sawOf(documents.get('layers/photo')) }];
      return { [path]: { ...data, by: 'person', place: over(body.after) } };
    }
    if (!layer) throw gone(body.layer);
    if (layer.kind === 'photo' && body.do !== 'hide') throw new BufferError('invalid', '原图动不了');
    if (body.do === 'move') return { [path]: { ...layer, at: body.to } };
    if (body.do === 'order') return { [path]: { ...layer, place: over(body.after, body.layer) } };
    if (body.do === 'hide') return { [path]: putItem(path, layer, 'hidden', body.hidden || undefined) };
    if (body.do === 'remove') return { [path]: null };
    if (body.do === 'set') return { [path]: Object.entries(body.set).reduce((now, [item, value]) => putItem(path, now, item, value ?? undefined), layer) };
    throw new BufferError('invalid', `不认识的动作：${body.do}`);
  }
  /** 照头一行取的名字；字改了、名字原来就是照字取的，跟着改（撤销、重做也是）。 */
  const nameOf = (t) => {
    const all = [...t.trim().split('\n')[0].trim()];
    return all.length > 9 ? `${all.slice(0, 8).join('')}…` : all.join('');
  };
  const renamed = (documents, after) => Object.fromEntries(Object.entries(after).map(([path, data]) => {
    const was = documents.get(path);
    return [path, data?.text && was?.text && was.text.t !== data.text.t && was.name === nameOf(was.text.t) ? { ...data, name: nameOf(data.text.t) } : data];
  }));
  /** 一步记成一项一项：{ path, item, was, now }，undefined 是没有。 */
  function log(stack, documents, after, say) {
    const before = new Map(Object.keys(after).map((path) => [path, documents.get(path) ?? null]));
    const items = [];
    for (const [path, data] of Object.entries(after)) {
      const was = before.get(path);
      if (!was || !data) {
        if (was || data) items.push({ path, item: '', was: was ?? undefined, now: data ?? undefined });
        continue;
      }
      const [a, b] = [itemsOf(path, was), itemsOf(path, data)];
      for (const item of new Set([...a.keys(), ...b.keys()])) if (!equal(a.get(item), b.get(item))) items.push({ path, item, was: a.get(item), now: b.get(item) });
    }
    if (items.length === 0) return;
    stack.undo.push({ items, say: say ?? sayOf(before, new Map(Object.entries(after))) });
    stack.redo = [];
  }
  /** 退一步：只退还停在这一步留下的样子上的那几项。 */
  function back({ items }, again, documents) {
    const changes = {};
    const skipped = [];
    for (const { path, item, was, now } of items) {
      const [from, to] = again ? [was, now] : [now, was];
      const layer = path.startsWith(LAYER) ? path.slice(LAYER.length) : path;
      const current = documents.get(path);
      const skip = (why) => skipped.push({ layer, item: item === '' ? null : item, by: 'agent', why });
      if (item === '') {
        if (from === undefined ? current !== undefined : !equal(current, from)) skip('后来又改过');
        else if (to === undefined && heldBy(documents, path).some((one) => documents.get(one).by === 'agent')) skip('有一块圈着它');
        else changes[path] = to ?? null;
      } else if (!current || !equal(itemsOf(path, current).get(item), from)) skip(current ? '后来又改过' : '这一层没了');
      else changes[path] = putItem(path, changes[path] ?? current, item, to);
    }
    return { changes, skipped };
  }
  /** 采纳、恢复由真的模块做，这里只多记一步。 */
  async function counted(real, id, request, more, action) {
    const { stack } = await request.clone().json();
    const now = async () => new Map((await buffer().snapshot(id)).documents.map(({ path, data }) => [path, data]));
    const before = await now();
    const answer = await real(request, more);
    if (!answer.ok || !stack) return answer;
    const after = await now();
    const paths = [...new Set([...before.keys(), ...after.keys()])].filter((path) => !equal(before.get(path), after.get(path)));
    log(stackOf(id, stack, after.get('canvas').src), before, Object.fromEntries(paths.map((path) => [path, after.get(path) ?? null])), action === 'commit' ? '采纳了一块面板' : '回到以前的一版');
    if (paths.length > 0) changed(id);
    return answer;
  }
  async function act(id, body) {
    const key = `${id} ${body.writeId}`;
    if (receipts.has(key)) return receipts.get(key);
    const { documents: list, version } = await buffer().snapshot(id);
    const documents = new Map(list.map(({ path, data }) => [path, data]));
    const why = refuse(documents);
    if (why) throw new BufferError('read_only', why);
    if (body.src !== documents.get('canvas').src) throw new BufferError('stale', '图在外面换过，这一步没做', { current: version });
    const stack = stackOf(id, body.stack, body.src);
    const write = (changes) => buffer().write(id, Object.entries(changes).map(([path, data]) => (data ? { op: 'set', path, data } : { op: 'delete', path })), { actor: 'person', session: body.session, origin: body.origin, writeId: body.writeId });
    let receipt;
    let undone;
    if (body.do === 'undo' || body.do === 'redo') {
      const step = stack[body.do].pop();
      const { epoch, seq } = await buffer().snapshot(id);
      const { changes, skipped } = step ? back(step, body.do === 'redo', documents) : { changes: {}, skipped: [] };
      const done = Object.keys(changes).length > 0;
      receipt = done ? await write(renamed(documents, changes)) : { epoch, seq, documents: {}, hashes: {}, named: [], version };
      if (done) stack[body.do === 'undo' ? 'redo' : 'undo'].push(step);
      undone = { undone: { done, say: step?.say ?? null, skipped } };
    } else {
      const after = renamed(documents, await change(id, body, documents));
      receipt = await write(after);
      log(stack, documents, after);
    }
    const answer = { ...receipt, steps: stepsOf(stack), ...undone };
    receipts.set(key, answer);
    if (receipt.named.length > 0) changed(id);
    return answer;
  }
  return { act, counted, of: (id, name, src) => stepsOf(stackOf(id, name, src)) };
}
