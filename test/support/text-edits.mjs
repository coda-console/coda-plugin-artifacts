// 随机性质测试用的改动：一串打字、删改、整段换掉、改回以前的样子，带 CRLF、混用换行、没有末尾换行、表情、很长的一行、跨过 4 KiB 的涨缩。
const PIECES = ['缓冲层', 'word', ' ', '\n', '\r\n', '\r', '\t', '😀', '👨‍👩‍👧', 'é', '## 标题\n', '"引号"\\', '\u2028', '，'];

export const piece = (rng, count) => Array.from({ length: count }, () => rng.pick(PIECES)).join('');

/** 在 `text` 上做一步随机改动；`earlier` 是之前出现过的样子。回答新的样子（和原来可能一样）。 */
export function mutate(rng, text, earlier) {
  // 按下标切可能切开表情的代理对，文件里写不下这样的文字（validate 拒收）。
  return step(rng, text, earlier).toWellFormed();
}

function step(rng, text, earlier) {
  const at = rng.int(text.length + 1);
  switch (rng.int(12)) {
    case 0: return text.slice(0, Math.max(0, at - 1 - rng.int(12))) + text.slice(at); // 退格
    case 1: return text.slice(0, at) + piece(rng, 1 + rng.int(200)) + text.slice(at + rng.int(300)); // 换掉一段
    case 2: return rng.pick(earlier); // 改回以前的样子
    case 3: return piece(rng, 800 + rng.int(3000)); // 整份重写
    case 4: return text.slice(0, rng.int(600)); // 删到很短（4 KiB 以下）
    case 5: return `${text}${'长'.repeat(1500 + rng.int(3000))}`; // 一个很长的行
    case 6: { // 改隔得远的两处
      const far = rng.int(text.length + 1);
      const [a, b] = [Math.min(at, far), Math.max(at, far)];
      return `${text.slice(0, a)}${piece(rng, 3)}${text.slice(a, b)}${piece(rng, 3)}${text.slice(b)}`;
    }
    default: return text.slice(0, at) + piece(rng, 1 + rng.int(6)) + text.slice(at); // 打字
  }
}
