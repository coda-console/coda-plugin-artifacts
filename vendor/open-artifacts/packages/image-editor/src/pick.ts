// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 点一下给出哪一圈：人说过先不下的当场放一个圆；没下好的先等小卡（pick-gate.ts）；下好了去认（pick-ask.ts）。 */
import { disc, type Asked, type Picked, type Picker } from './area-draft.ts';
import { LOST, type PickAsk } from './pick-ask.ts';
import type { PickGate } from './pick-gate.ts';

/** 同一下最多回头等几次：文件一直是坏的，别来回要。 */
const TURNS = 3;
/** 等过这么多毫秒还没来，说一句。 */
const LONG = 1000;

export interface PickHost {
  gate: Pick<PickGate, 'way' | 'wait' | 'gone'>;
  ask: PickAsk;
  say(text: string): void;
  /** 过这么多毫秒叫一声；回答的函数是不用叫了。 */
  late?(run: () => void, ms: number): () => void;
}
const timer = (run: () => void, ms: number): (() => void) => {
  const one = setTimeout(run, ms);
  return () => clearTimeout(one);
};

export function createPicker({ gate, ask, say, late = timer }: PickHost): Picker {
  /** 去认，久了说一句；来了、作废了，说的那句就收掉。 */
  async function patient(asked: Asked): ReturnType<PickAsk> {
    let told = false;
    const off = late(() => {
      if (asked.signal.aborted) return;
      told = true;
      say('头一下要先看一遍照片，稍等');
    }, LONG);
    const hush = (): void => {
      off();
      if (told) say('');
      told = false;
    };
    asked.signal.addEventListener('abort', hush);
    return ask(asked).finally(hush);
  }
  async function find(asked: Asked): Promise<Picked> {
    const { p, photo, mode, within, signal } = asked;
    for (let i = 0; i < TURNS; i += 1) {
      if (gate.way() !== 'ready' && !await gate.wait(p, signal)) return 'left';
      if (signal.aborted) return 'left';
      // 不用问就知道的
      if (!photo) return { why: '这里没有照片' };
      if (mode === 'add' && within) return { why: '这儿已经在里面了' };
      if (mode === 'sub' && !within) return { why: '这儿本来就不在里面' };
      const found = await patient(asked);
      if (found !== 'gone') return found;
      gate.gone();
    }
    return { why: LOST };
  }
  return (asked) => (gate.way() === 'off' ? disc(asked) : find(asked));
}
