// 网页放进客户端的隔离框里跑（白板的网页卡片、整页打开的网页共用）：先在模块里核对内容、记一笔（模块的 pages.mjs、frames.mjs），可以跑就换成框的地址。
// 连不上、写不进就抛错，页面先不跑。客户端的接口（window.coda.embed）有没有、叫什么，只写在这里。形状见 editor-kit/src/frame/start.ts 的 FrameHost。
import { ArtifactError } from '../errors.mjs';
import { call, SERVICE } from '../service.mjs';

/**
 * 这里放不放得了隔离框。客户端有这个接口就是 yes。没有时分两种：老客户端的 window.coda 上连这个名字都没有，更新了就有（update）；
 * 访客打开的视图、好友分享的界面里名字在、值是 undefined，更新也没有（no）。
 */
export function framesOf(coda) {
  if (typeof coda?.embed === 'function') return 'yes';
  return coda && !('embed' in coda) ? 'update' : 'no';
}

/** 网页里、正文里的链接交给系统的浏览器：视图的框自己跳走就回不来了。只收网页地址。 */
export async function openLink(url) {
  if (!/^https?:\/\//i.test(url)) throw new ArtifactError('invalid', '只能打开网页地址');
  await window.coda.open(url);
}

/** 起跑记录的后半截：在观察哪几张、报到、挂连接。 */
const ledger = (signal) => ({
  watch: (request) => call('files/frames/watch', request), // 不跟着页面中止：被收起来那一下正要靠它划掉
  pulse: (request) => call('files/frames/pulse', request, { signal }),
  /** 挂上连接，回答一个松开它的函数。挂不上也不要紧，只是好好关掉时认不出来。 */
  hold(run) {
    const held = new AbortController();
    void fetch(`${SERVICE}files/frames/hold/${run}`, { signal: held.signal }).then((answer) => answer.text()).catch(() => {});
    return () => held.abort();
  },
});

/** 只记账、不开框：要跑的在页面自己手里、也可能把页面卡死的（文档里的图）。不看客户端有没有隔离框。`request` 里没有 `card`、`version`。 */
export const connectStarts = ({ signal }) => ({
  here: 'yes',
  async start(request) {
    const answer = await call('files/frames/start', request, { signal });
    return answer.go ? { go: true, url: '' } : answer;
  },
  ...ledger(signal),
});

/** `id`：文件编号；`signal`：这份文件卸下就停。 */
export const connectFrames = ({ id, signal }) => ({
  here: framesOf(globalThis.window?.coda),
  /** `request`：{ card?, version?, run, turn, key, each?, watching, force? }，没有 `card` 是整页，有 `each` 的只记账。可以跑时回答 { go: true, url }，`url` 是框的地址，每次都是新的。
   *  `over()`：页面等过了头，不用再要地址；答案照给，它好把模块记的那一笔划掉。 */
  async start(request, over = () => false) {
    if (request.each) return connectStarts({ signal }).start(request); // 白板卡片里的图：和网页排同一个队，只记账
    const { path, ...answer } = await call('files/frames/start', { ...request, file: id }, { signal });
    if (!answer.go) return answer;
    return { go: true, url: over() ? '' : (await window.coda.embed(`${SERVICE}files/${path}`)).url };
  },
  ...ledger(signal),
});
