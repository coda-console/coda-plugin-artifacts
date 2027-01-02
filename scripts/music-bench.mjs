// 音乐走查用的样本和页面：声音全是合成的，名字是编的。
import { audio, clip, daw, lane, project, track, wav } from '../test/fixtures/music/make.mjs';

const RATE = 22_050, BEAT = 0.5;

/** 一段合成的录音：`note(第几秒)` → { hz, loud, noise }，样子各不一样，波形看得出谁是谁。 */
function recording(seconds, seed, note, rate = RATE) {
  const frames = Math.round(rate * seconds), bytes = wav({ frames: 1, rate }), head = Buffer.from(bytes.subarray(0, 44)), data = Buffer.alloc(frames * 2);
  let [x, phase] = [seed, 0];
  for (let i = 0; i < frames; i += 1) {
    const { hz, loud, noise = 0 } = note(i / rate);
    x = (Math.imul(x, 1_103_515_245) + 12_345) >>> 0;
    phase += hz / rate;
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, loud * ((1 - noise) * Math.sin(2 * Math.PI * phase) + noise * ((x >>> 16) / 32_768 - 1)))) * 30_000), i * 2);
  }
  head.writeUInt32LE(36 + data.length, 4);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const beats = (t) => t / BEAT, decay = (t, every, fast) => Math.exp(-fast * ((beats(t) % every) * BEAT)), pick = (list, n) => list[Math.floor(n) % list.length];
const swell = (t, long) => Math.sin(Math.PI * Math.min(1, (t % long) / long)) ** 0.5;

/** `moving`：哪条轨的音量有自动化管着。八条轨、二十四小节、每分钟 120 拍：循环的、音符的、静音的、挂着效果的、中间空着的都有。 */
export function song({ loud = 0.9, moving = '' } = {}) {
  const files = {
    'drums.wav': recording(4, 1, (t) => ({ hz: 60 + 90 * decay(t, 2, 30), loud: Math.max(0.95 * decay(t, 2, 9), 0.5 * decay(t + BEAT, 2, 14), 0.28 * decay(t, 0.5, 40)), noise: beats(t) % 2 < 1 ? 0.15 : 0.8 })),
    'bass.wav': recording(16, 2, (t) => ({ hz: pick([55, 55, 65, 49], beats(t) / 4), loud: 0.75 * decay(t, 1, 4) })),
    'guitar.wav': recording(24, 3, (t) => ({ hz: pick([220, 262, 330, 196], beats(t) / 2), loud: 0.6 * decay(t, pick([1, 0.5, 1.5, 1], beats(t) / 4), 5), noise: 0.1 })),
    'keys.wav': recording(16, 4, (t) => ({ hz: pick([262, 330, 392, 294], beats(t) / 4), loud: 0.5 * swell(t, 2) })),
    'voice.wav': recording(36, 5, (t) => ({ hz: pick([392, 440, 494, 440, 330], beats(t) / 1.5), loud: beats(t) % 8 > 6.6 ? 0.01 : 0.7 * swell(t, pick([0.75, 1.5, 1], beats(t) / 4)) })),
    'choir.wav': recording(12, 6, (t) => ({ hz: 294, loud: 0.45 * swell(t, 4) })),
    'noise.wav': recording(8, 7, (t) => ({ hz: 900, loud: 0.35 * (t / 8) ** 2, noise: 0.9 })),
  };
  const sound = (name) => audio(name, files[name].length / 2 / RATE, { rate: RATE });
  const put = (name, time, duration, file, more = {}) => clip({ name, time, duration, ...more }, sound(file));
  const names = ['鼓', '贝斯', '吉他', '键盘', '主唱', '和声', '弦乐', '氛围'];
  return daw(project({
    tracks: names.map((name, n) => track({ id: `t${n + 1}`, name, type: name === '弦乐' ? 'notes' : 'audio', volume: [loud, 0.8, 0.6, 0.7, 1, 0.5, 0.7, 0.4][n], mute: name === '氛围', channel: name === '吉他' ? '<Devices><BuiltinDevice deviceName="混响" deviceRole="audioFX"/></Devices>' : '' })).join(''),
    lanes: [
      put('鼓点循环', 0, 64, 'drums.wav', { playStart: 0, loopStart: 0, loopEnd: 4 }) + put('鼓点循环', 72, 24, 'drums.wav', { playStart: 0, loopStart: 0, loopEnd: 4 }),
      put('贝斯 主歌', 8, 32, 'bass.wav') + put('贝斯 副歌', 48, 32, 'bass.wav'),
      put('分解和弦', 0, 48, 'guitar.wav') + put('扫弦', 56, 40, 'guitar.wav'),
      put('铺底', 16, 32, 'keys.wav') + put('铺底 2', 64, 32, 'keys.wav'),
      put('主唱 第一遍', 16, 72, 'voice.wav'),
      put('和声', 40, 24, 'choir.wav') + put('和声 2', 72, 24, 'choir.wav'),
      clip({ name: '弦乐', time: 32, duration: 48 }, '<Notes><Note time="0" duration="2" key="60" channel="0"/><Note time="4" duration="2" key="64" channel="0"/></Notes>'),
      put('风声', 80, 16, 'noise.wav'),
    ].map((clips, n) => lane(`t${n + 1}`, clips, `t${n + 1}` === moving ? `<Points><Target parameter="${moving}-vol"/><RealPoint time="0" value="1"/><RealPoint time="8" value="0.5"/></Points>` : '')).join(''),
  }), files);
}
/** 很大的一份：四十条轨，一共两千个片段。 */
export function crowd() {
  const file = recording(8, 9, (t) => ({ hz: 220, loud: 0.8 * decay(t, 1, 6) })), ids = Array.from({ length: 40 }, (_, n) => `t${n + 1}`);
  return daw(project({
    tracks: ids.map((id, n) => track({ id, name: `第 ${n + 1} 条` })).join(''),
    lanes: ids.map((id, n) => lane(id, Array.from({ length: 50 }, (_, k) => clip({ name: `片段 ${k + 1}`, time: k * 8 + (n % 4), duration: 7, playStart: k % 4 }, audio('a.wav', 8, { rate: RATE }))).join(''))).join(''),
  }), { 'a.wav': file });
}
export const single = ({ seconds = 92.4, loud = 0.7, rate = RATE } = {}) => recording(seconds, 12, (t) => ({ hz: pick([262, 294, 330, 392], t / 0.8), loud: t % 11 > 9.5 ? 0.02 : loud * swell(t, pick([0.8, 1.6, 1.1], t / 3)) }), rate);
