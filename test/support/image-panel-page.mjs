// 图片的一页上开着一块面板，不开浏览器：真的工具交出面板、真的宿主那一头试算和采纳；画布不在，盖上去的直接看文档。
import { writeFile } from 'node:fs/promises';
import { sha256 } from '../../plugin/lib/files.mjs';
import { nodeSpawn } from '../../plugin/skills/board/scripts/node-spawn.mjs';
import { connectComments } from '../../plugin/view/host/capabilities/comments.mjs';
import { image } from '../../plugin/view/host/formats/image.mjs';
import { createLink } from '../../plugin/view/host/link.mjs';
import { editorSource } from './editor.mjs';
import { imageEnv } from './image-env.mjs';
import { pngOf } from './image-files.mjs';
import { waitFor as wait } from './mock-coda.mjs';
import { random } from './random.mjs';

const { createPanels } = await editorSource()('image-editor/src/panels');
const png = (w, h, seed = 1) => pngOf({ w, h, bits: 8, type: 6, samples: new Array(w * h * 4).fill(seed % 256) }, random(seed));
/** 不算图：写回去的只要一份文档一个样。 */
const plainDesk = () => ({
  async out({ documents, to }) {
    const bytes = png(8, 6, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
    await writeFile(to, bytes);
    return { hash: sha256(bytes), pixels: sha256(bytes) };
  },
  text: async () => null, busy: () => false, close: async () => {},
});
/** 内容变了，面板隔一会儿（150 毫秒）才重新看一遍：歇满这么多拍，那一遍已经起步了。 */
const HEARD = 20;
const waitFor = (check, what) => wait(check, what, 8000);

/** `layers`：助手先放上去的几层 { 号: 文档 }；面板开着。 */
export async function open(t, { layers, controls, compute, spawn = nodeSpawn }) {
  const e = await imageEnv(t, { '图.png': png(600, 400) }, { desk: plainDesk() });
  await e.open();
  await e.call('write', { writes: Object.entries(layers).map(([id, data]) => ({ op: 'set', path: `layers/${id}`, data })) });
  const real = globalThis.fetch, { id } = e, it = { e, covers: [], going: 0, commits: 0, asked: 0 };
  globalThis.fetch = async (url, init = {}) => {
    const route = `/${String(url).replace('coda-view://service/', '').replace(/^files\//, '')}`;
    it.asked += 1;
    const asks = /\/steps\?stack=([^&]+)/.exec(route);
    if (asks) it.stack = decodeURIComponent(asks[1]); // 这一页的撤销栈叫什么
    if (route.endsWith('/commit')) it.commits += 1;
    it.going += 1;
    return Promise.resolve(e.ask(init.method ?? 'GET', route, init.body === undefined ? undefined : JSON.parse(init.body))).finally(() => (it.going -= 1));
  };
  t.after(() => { globalThis.fetch = real; });
  const offered = await e.call('propose', { at: Object.keys(layers).slice(0, 1), title: '摆一摆', controls, compute });
  let close = async () => {};
  /** 连上，打开面板。再叫一次就是这一页重新载入：手上什么都没记着，都从模块那头问。 */
  it.load = async () => {
    await close();
    const link = createLink(), comments = connectComments({ id, session: 's1', link });
    const caps = await image.connect({ id, session: 's1', link, comments, history: { capability: { restore: async () => {} } }, reportAs: () => () => {}, spawn });
    const own = caps.proposals.capability, host = { ...own, compute: (...given) => ((it.going += 1), own.compute(...given).finally(() => (it.going -= 1))) };
    const take = (event) => {
      comments.take(event);
      for (const one of [caps.layers, caps.proposals]) one.take(event);
    };
    take({ type: 'connection', connected: true });
    take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
    const off = await e.buffer.connect(id, {}, { send: take, end() {} });
    it.over = null;
    const desk = { layers: caps.layers.capability, sight: { list: () => [], boxOnPaper: () => null }, still: () => null, cover: (over) => { it.over = over; } };
    await waitFor(() => desk.layers.ready() && own.list().length > 0, '面板到了');
    const panels = createPanels(host, desk, () => {}, () => {});
    it.reopen = () => {
      it.panel?.close();
      it.panel = panels.open(offered.proposal, () => {});
    };
    close = async () => {
      it.panel.close();
      panels.stop();
      off?.();
      for (const one of [caps.proposals, caps.layers, comments]) one.close();
      it.panel = null;
    };
    Object.assign(it, { host, layers: desk.layers, again: () => caps.layers.again() });
    it.reopen();
  };
  t.after(() => close());
  await it.load();
  const act = async (action) => {
    if (!(await it.layers.act(action))) throw new Error(`没做成：${JSON.stringify(action)}`);
    await it.calm(HEARD);
  };
  const seen = () => (it.over ? it.over(it.layers.docs()) : it.layers.docs());
  let last = { now: null, same: 0 };
  return Object.assign(it, {
    id,
    /** 眼前的每一份；这一层。 */
    seen, at: (layer) => seen().get(`layers/${layer}`),
    kept: async (layer) => (await e.documents()).get(`layers/${layer}`),
    calm: (beats = 4) => waitFor(() => {
      const now = JSON.stringify([it.panel.state(), [...seen()], it.asked]);
      last = { now, same: last.now === now ? last.same + 1 : 0 };
      return !it.panel.state().busy && it.going === 0 && last.same >= beats;
    }, '歇下来'),
    async dial(inputs) {
      for (const [control, value] of Object.entries(inputs)) it.panel.set(control, value);
      await it.calm();
    },
    act, undo: () => act({ do: 'undo' }), redo: () => act({ do: 'redo' }),
    async adopt() {
      const had = it.commits;
      if (!it.panel.state().ready) throw new Error(it.panel.state().problem ?? '没有可采纳的');
      it.panel.adopt();
      await waitFor(() => (it.commits > had && !it.panel.state().busy) || it.panel.state().problem, '采纳了');
      if (it.panel.state().problem) throw new Error(it.panel.state().problem);
      await it.calm(HEARD);
    },
  });
}
