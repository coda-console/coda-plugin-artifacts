// 往网页文件里写一次整份的新文字（看旧版本时「恢复这一样」用）。一定对着写之前看到的那一份（ifMatch）：别处先改了就不写，拿最新的再问一遍怎么改。
// - 没收到回答：用同一个编号原样重发，模块认得，不会写两遍；一直没回答，到 GIVE_UP_MS 为止，说不确定写进去没有。
// - 写的过程照 text.mjs 的说法报给外壳（write-start、write-end、write-failed、checked），栏上那一行字是同一套。
import { fromEvent, fromSnapshot } from '../../../lib/text/sync.mjs';
import { ArtifactError } from '../errors.mjs';
import { call } from '../service.mjs';

const TRY_MS = 10_000; // 一次请求最多等这么久
const AGAIN_MS = 1000; // 没回答的隔这么久再发
const GIVE_UP_MS = 30_000;
const UNSURE = '没连上，不确定写进去没有。连上以后看一眼现在的。';

/** `id`、`session`、`path`、`signal`、`report` 同 text.mjs；`request`、`timing` 测试换。回答 { take(event), rewrite }。 */
export function connectPageWrite({ id, session, path, signal, report = () => {}, request = call, timing: { tryMs = TRY_MS, againMs = AGAIN_MS, giveUpMs = GIVE_UP_MS } = {} }) {
  const base = `files/files/${id}`;
  const origin = `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; // 视图不是安全上下文，没有 crypto.randomUUID
  let latest = null; // { text, hash }
  let count = 0;

  const ask = async (route, body) => {
    const abort = new AbortController();
    const stop = () => abort.abort(new Error('这份网页已经关上了'));
    const timer = setTimeout(() => abort.abort(new Error(`${tryMs / 1000} 秒没有回答`)), tryMs);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    try {
      return await request(`${base}/${route}`, body, { signal: abort.signal });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  };
  const nap = () => new Promise((done) => setTimeout(done, againMs));

  /** 写成了是 true，对不上依据是 false；别的抛出。 */
  async function write(text, ifMatch) {
    const body = { writes: [{ op: 'set', path, data: { text }, ifMatch }], session, origin, writeId: `${origin}-${++count}` };
    const until = Date.now() + giveUpMs;
    let unsure = false;
    const known = () => {
      if (unsure) report({ type: 'checked' });
      unsure = false;
    };
    for (;;) {
      report({ type: 'write-start' });
      try {
        const receipt = await ask('write', body);
        known();
        report({ type: 'write-end', receipt });
        return true;
      } catch (error) {
        const conflict = error.code === 'conflict';
        report({ type: 'write-failed', error, paths: [path], unknown: Boolean(error.unknown), merging: !error.unknown, parked: false });
        if (error.unknown) unsure = true;
        else {
          known();
          if (conflict) return false;
          throw new ArtifactError(error.code === 'locked' ? 'locked' : 'unavailable', error.message);
        }
        if (signal?.aborted || Date.now() + againMs > until) {
          known();
          throw new ArtifactError('unavailable', UNSURE);
        }
        await nap();
      }
    }
  }

  return {
    take(event) {
      const next = event.type === 'snapshot' ? fromSnapshot(event, path) : fromEvent(event, path);
      if (next) latest = next.text === null ? null : { text: next.text, hash: next.hash };
    },
    /** `edit(现在的整份文字)` 回答改好的整份，不写是 null；别处抢先改了会拿新的再问。写成了是 true，没写是 false；写不进去抛出。 */
    async rewrite(edit) {
      let from = latest;
      while (from) {
        const next = edit(from.text);
        if (next === null || next === from.text) return false;
        if (await write(next, from.hash)) return true;
        const now = fromSnapshot(await ask('snapshot'), path);
        from = now.text === null ? null : { text: now.text, hash: now.hash };
      }
      throw new ArtifactError('not_found', '文件不在了，放回来才能恢复');
    },
  };
}
