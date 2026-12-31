// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 点一下给出哪一圈：人说过先不下的当场放一个圆；没下好的先等小卡（pick-gate.ts）；下好了去认（pick-ask.ts）。 */
import { disc, type Asked, type Picked, type Picker } from './area-draft.ts';
import type { PickGate } from './pick-gate.ts';

/** 去认一次。`gone`：模块说点选没下（409）。 */
export type PickAsk = (asked: Asked) => Promise<Picked | 'gone'>;

/** 同一下最多回头等几次：文件一直是坏的，别来回要。 */
const TURNS = 3;

export function createPicker({ gate, ask }: { gate: Pick<PickGate, 'way' | 'wait' | 'gone'>; ask: PickAsk }): Picker {
  async function find(asked: Asked): Promise<Picked> {
    for (let i = 0; i < TURNS; i += 1) {
      if (gate.way() !== 'ready' && !await gate.wait(asked.p, asked.signal)) return 'left';
      if (asked.signal.aborted) return 'left';
      const found = await ask(asked);
      if (found !== 'gone') return found;
      gate.gone();
    }
    return { why: '这一下没做成，再点一下' };
  }
  return (asked) => (gate.way() === 'off' ? disc(asked) : find(asked));
}
