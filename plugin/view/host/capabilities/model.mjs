// 要点一下才下的大件（模块的 lib/models.mjs，docs/module-api.md 第 25 节）在页面这头：到哪一步了、开始、停、人自己挑一个文件交上去。形状见 capabilities.ts 的 ModelDownload。
// - 到哪一步只认事件流里的 { type: 'model' }：连上先来一次，之后一变就来。还没来过是 null，不当成「没下」；POST 的回答里也带着状态，可能比事件旧，不拿来用。
// - 页面关了、换了一份文件，正在下的照样下。
import { asJson, call, exchange } from '../service.mjs';

const RETRY_MS = [250, 500, 1000, 2000, 5000];
const SLICE = 1024 * 1024;
const TRIES = 6;
/** 开始、停最多等多久；交一片（最后一片要把整份核一遍）最多等多久。 */
const LIMITS = { act: 10_000, slice: 60_000 };

const random = () => Math.random().toString(36).slice(2, 8).padEnd(4, '0');

/** `name`：哪一样东西。`signal`：这份文件关了。`ask`、`raw`：service.mjs 的 call、exchange；它们和两样时限测试换掉。 */
export function connectModel({ name, signal, ask = call, raw = exchange, retryMs = RETRY_MS, limits = LIMITS }) {
  const base = `files/models/${name}`;
  const listeners = new Set();
  let now = null;
  const act = async (what) => void (await ask(`${base}/${what}`, {}, { signal, limit: limits.act }));

  /** 一片片按顺序交；没听到回答的那一片原样再交。 */
  async function send(blob) {
    let [upload, unsure, again] = [`${random()}${random()}`, false, false];
    for (let at = 0, tries = 0; ;) {
      const end = Math.min(blob.size, at + SLICE), last = end === blob.size;
      try {
        const answer = await raw(`${base}/file?upload=${upload}&at=${at}${last ? '&done=1' : ''}`, blob.slice(at, end), { signal, limit: limits.slice, read: asJson });
        if (last) return { accepted: answer.accepted };
        [at, tries, unsure] = [end, 0, false];
      } catch (error) {
        if (signal.aborted) throw error;
        if (error.code === 'invalid' && unsure && !again) {
          // 没听到回答的那一次其实收下了，再交就接不上：换个编号从头交一遍，才说得准是不是要的那份。
          [upload, unsure, again, at, tries] = [`${random()}${random()}`, false, true, 0, 0];
          continue;
        }
        if (!error.unknown || ++tries >= TRIES) throw error;
        unsure = true;
        await new Promise((resolve) => setTimeout(resolve, retryMs[Math.min(tries, retryMs.length) - 1]));
      }
    }
  }

  return {
    take({ type, model }) {
      if (type !== 'model' || model?.name !== name) return;
      now = model;
      for (const listener of [...listeners]) listener();
    },
    close: () => listeners.clear(),
    capability: {
      now: () => now,
      start: () => act('start'),
      stop: () => act('stop'),
      file: send,
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}
