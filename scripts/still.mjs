/** 一秒六十帧时是十秒。 */
const FRAMES = 600;
/** 画面一帧一帧出得极慢时的兜底。 */
const MOST_MS = 120_000;

/**
 * 拿进页面里跑的一段：等 `look` 停稳，回答它那时的样子。`look` 是页面里一个函数的源码，回答位置，这会儿量不到就回空。
 *
 * 连着四帧一样才算停稳；等多久也按画过几帧算。按秒数等，机器忙、十几秒才画得出几帧时，早就停着的也会被说成没停稳。
 *
 * `gone`：量不到时是接着等（`wait`），还是马上回空（`none`）。`what`：没停稳时说给人看的，是哪一样。
 */
export const untilStill = (look, { gone = 'wait', what = '' } = {}) => `(async () => {
  const look = ${look};
  const began = performance.now();
  for (let last = null, same = 0, drawn = 0; ; drawn += 1) {
    const now = look();
    if (!now && ${gone === 'none'}) return null;
    const seen = now ? JSON.stringify(now) : null;
    same = seen && seen === last ? same + 1 : 0;
    if (same >= 3) return now;
    const spent = performance.now() - began;
    if (drawn >= ${FRAMES} || spent > ${MOST_MS}) {
      throw new Error('画过 ' + drawn + ' 帧（' + Math.round(spent / 1000) + ' 秒）还没停稳' + ${JSON.stringify(what && `：${what}`)} + (seen ? '' : '，一直量不到'));
    }
    last = seen;
    await new Promise((done) => requestAnimationFrame(done));
  }
})()`;
