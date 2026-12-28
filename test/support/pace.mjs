// 量一件活慢不慢：数「拍」，不数毫秒。
// 一拍是这台机器这会儿跑一段固定的活用掉的处理器时间，空着的时候差不多一毫秒。活和拍子挨着量，只算这条线程自己用掉的：
// 别的程序把处理器抢走不算，换到慢的核上两边一起慢。按毫秒定的上限在几套测试叠着跑时会误红，按拍定的不会；
// 该快的变成平方级，拍数照样成百倍地涨。

const PAGE = '<p class="x">一段平常的字，中间有 a &amp; b。</p>\n'.repeat(4800);

/** 固定的那段活：逐字看一长串，切下几段、记几笔，和要量的那些差不多。 */
function fixed() {
  const seen = new Map();
  let sum = 0;
  for (let from = 0, at = 0; at < PAGE.length; at += 1) {
    const code = PAGE.charCodeAt(at);
    sum = (sum * 31 + code) | 0;
    if (code !== 60 && code !== 62) continue;
    const piece = PAGE.slice(from, at);
    seen.set(piece, (seen.get(piece) ?? 0) + 1);
    from = at + 1;
  }
  return sum + seen.size;
}

/** 这条线程到现在用掉的处理器时间，毫秒。 */
const used = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

const took = (work) => {
  const from = used();
  work();
  return used() - from;
};

/** 这会儿一拍多长：量五遍取中间那遍，正好赶上收拾内存的那一遍不作数。 */
const beat = () => [0, 0, 0, 0, 0].map(() => took(fixed)).sort((one, two) => one - two)[2];

for (let n = 0; n < 20; n += 1) fixed(); // 先跑热

/** 这件活用了几拍：够快一次就算快；`under` 拍以内就不再试。 */
export function beats(work, under, tries = 5) {
  let best = Infinity;
  for (let n = 0; n < tries && best >= under; n += 1) {
    const before = beat();
    const spent = took(work);
    best = Math.min(best, spent / ((before + beat()) / 2));
  }
  return best;
}
