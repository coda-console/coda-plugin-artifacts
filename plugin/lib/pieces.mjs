// 把一大段文字切成块：切在哪只看那一处前后的字（滚动哈希），所以同一段内容挪了位置、前后的字改了，中间切出来的还是同样的块。
// 版本记录按块存大段内容（blobs.mjs）：换掉的图片换回来、同一张图用两次、整个贴进来的脚本库挪了地方，都不再存一遍。
// 切法改了，已经存下的照样读得出来（读的一方只管按清单接起来），只是和旧的块对不上、要多存一份。

/** 至少多少字才切；短的整段放着更省。 */
export const SPLIT_CHARS = 16 * 1024;
const MIN = 8 * 1024;
const MAX = 128 * 1024;
const MASK = 0x7fff0000; // 高 15 位都是 0 才切：到了 MIN 之后平均再走 32K 字
const REACH = 32; // 滚动哈希只记得住最近这么多个字

// 每个字节对一个固定的 32 位数（xorshift 生成，种子写死）。
const GEAR = new Int32Array(256);
for (let i = 0, x = 0x9e3779b9 | 0; i < 256; i += 1) {
  for (let k = 0; k < 4; k += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
  }
  GEAR[i] = x;
}

/** 依次接起来就是 `text` 的几块；不切开占两个位置的字。 */
export function pieces(text) {
  const out = [];
  let start = 0;
  while (start < text.length) {
    const last = Math.min(start + MAX, text.length);
    let end = last;
    let hash = 0;
    for (let i = start + MIN - REACH; i < last; i += 1) {
      const code = text.charCodeAt(i);
      hash = (hash << 1) + GEAR[(code ^ (code >>> 8)) & 255] | 0;
      if ((hash & MASK) === 0 && i >= start + MIN) {
        end = i + 1;
        break;
      }
    }
    if (end < text.length && (text.charCodeAt(end) & 0xfc00) === 0xdc00) end += 1;
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}
