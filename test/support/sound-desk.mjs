// 走带的测试用：假的声音设备，放出来的都收在内存里。
import assert from 'node:assert/strict';

/** 假的声音设备和假的钟。每条增益各收各的，收的是过增益以前的。 */
export function soundDesk(RATE) {
  const STEP = RATE / 100; // 一步 10 毫秒
  let ms = 0, frame = 0;
  const jobs = new Set(), sources = new Set(), log = [], out = new Map();
  const node = (more) => ({ connect(to) { this.to = to; }, disconnect() { this.to = null; }, ...more });
  const context = {
    state: 'suspended', destination: node({}), onstatechange: null, made: 0, closed: false, slow: 40,
    // WebKit 的钟在同一段代码里也会往前走：`creep` 开着，每看一眼多几帧。
    creep: 0, crept: 0,
    get currentTime() { context.crept = Math.min(STEP - 1, context.crept + context.creep); return (frame + context.crept) / RATE; },
    async resume() { const turn = this.turn = {}; await new Promise((done) => timing.after(context.slow, done)); if (this.turn === turn && this.state !== 'running' && !this.blocked) { this.state = 'running'; this.onstatechange?.(); } },
    async suspend() { this.turn = null; if (this.state !== 'suspended') { this.state = 'suspended'; this.onstatechange?.(); } },
    async close() { this.closed = true; },
    createBuffer(channels, length) { const data = Array.from({ length: channels }, () => new Float32Array(length)); return { length, data, copyToChannel(from, n) { data[n].set(from); } }; },
    createGain() {
      const gain = node({ gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime(value) { this.value = value; } }, heard: [] });
      out.set(gain, gain.heard);
      return gain;
    },
    createBufferSource() {
      const one = node({
        end: Infinity,
        start(when, offset, length) { Object.assign(one, { c: Math.round(when * RATE), offset: Math.round(offset * RATE), length: Math.round(length * RATE) }); sources.add(one); log.push(['start', one.to]); assert.ok(one.c >= frame, '排在过去了'); },
        stop(when = 0) { one.end = Math.max(frame, Math.round(when * RATE)); log.push(['stop', one.to]); },
      });
      context.made += 1;
      return one;
    },
  };
  const timing = {
    now: () => ms,
    every(each, run) { const job = { at: ms + each, each, run }; jobs.add(job); return () => jobs.delete(job); },
    after(wait, run) { const job = { at: ms + wait, run }; jobs.add(job); return () => jobs.delete(job); },
  };
  const settle = async () => { for (let n = 0; n < 12; n += 1) await null; };
  async function pass(wait) {
    for (const until = ms + wait; ms < until;) {
      await settle();
      if (context.state === 'running') {
        for (const one of sources) {
          const end = Math.min(one.end, one.c + one.length);
          for (let c = Math.max(frame, one.c); c < Math.min(end, frame + STEP); c += 1) if (one.to) one.to.heard[c] = (one.to.heard[c] ?? 0) + one.buffer.data[0][one.offset + c - one.c];
        }
        frame += STEP;
        context.crept = 0;
        for (const one of [...sources]) if (frame >= Math.min(one.end, one.c + one.length)) { sources.delete(one); one.onended?.(); }
      }
      ms += 10;
      for (const job of [...jobs]) if (jobs.has(job) && ms >= job.at) { if (job.each) job.at += job.each; else jobs.delete(job); job.run(); }
    }
    await settle();
  }
  return { context, timing, pass, sources, log, out, frame: () => frame, settle };
}
