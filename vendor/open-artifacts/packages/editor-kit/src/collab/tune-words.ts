// 已修改（Coda Artifacts）：新增文件。采纳之后那一行小字里的取值怎么说，白板和文档共用。见 vendor/open-artifacts/CHANGES.md。
/** 每个控件写成「名字：值」：光看这一行就知道哪一项是什么。 */
import type { ProposalControl, ProposalInputs } from '@openartifactsai/runtime';

/** 手输的字最多写这么多个（按字形数，表情不会切开）。 */
const WORDS_MAX = 12;
/** 一行里最多说几项。 */
const SAID = 3;

/** 端点词自己带着程度的（「都摆正」「更紧」）不再加「偏」。 */
const toward = (end: string): string => (/^[偏都更最很]/.test(end) ? end : `偏${end}`);
const leaning = (ends: readonly [string, string], part: number): string => (part < 0.45 ? toward(ends[0]) : part > 0.55 ? toward(ends[1]) : '居中');

const clipped = (text: string): string => {
  const letters = [...new Intl.Segmenter().segment(text)].map((one) => one.segment);
  return letters.length > WORDS_MAX ? `${letters.slice(0, WORDS_MAX).join('')}…` : text;
};

/** 取的是哪个值；说不出来的（换一版、色板里没有的）回空。 */
function valueOf(control: ProposalControl, value: unknown): string {
  switch (control.kind) {
    case 'slider':
      return control.ends ? leaning(control.ends, (Number(value) - control.min) / (control.max - control.min)) : `${Math.round(Number(value) * 1000) / 1000}${control.unit ? ` ${control.unit}` : ''}`;
    case 'pad': {
      const { x, y } = value as { x: number; y: number };
      const said = [leaning(control.x.ends, x), leaning(control.y.ends, y)];
      return said[0] === said[1] ? said[0]! : said.join('、');
    }
    case 'choice':
      return control.options.find((option) => option.value === value)?.label ?? '';
    case 'toggle':
      return value ? '开' : '关';
    case 'color':
      return control.swatches.find((swatch) => swatch.value === value)?.label ?? '';
    case 'seed':
      return '';
    case 'text':
      return String(value) === '' ? '（空）' : clipped(String(value).replace(/\s+/g, ' '));
    default:
      return String(value);
  }
}

/** 一个控件现在的取值；说不出来的回空。 */
export function tuneWords(control: ProposalControl, value: unknown): string {
  const said = valueOf(control, value);
  return said && `${control.label}：${said}`;
}

/** 这几个控件取了什么，一行；`inputs` 里没有的按控件现在的值。 */
export function adoptedWords(controls: readonly ProposalControl[], inputs: ProposalInputs): string {
  return controls.map((control) => tuneWords(control, inputs[control.id] ?? control.value)).filter(Boolean).slice(0, SAID).join(' · ');
}
