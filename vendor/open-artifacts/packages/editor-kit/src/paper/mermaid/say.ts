// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 图画不出来的原因 → 一句大白话和第几行（从图那一段的第一行数起）。 */
import type { Trouble } from '../figures.ts';

/** Mermaid 抛出来的：认语法的那几种带着 `hash`。 */
interface Thrown {
  name?: string;
  message?: string;
  hash?: { token?: string | number; text?: string; expected?: readonly string[]; loc?: { first_line?: number } };
}

/** Mermaid 先删掉开头的设置、整行的注释和空行才去认，报的行号照删过的数。回答剩下的每一行和它原来是第几行。 */
function kept(source: string): [string, number][] {
  const code = source.replace(/\r\n?/g, '\n');
  let left = code.split('\n').map((line, n): [string, number] => [line, n + 1]);
  const front = /^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s.exec(code);
  if (front) left = left.slice(front[0].split('\n').length - 1);
  // 一段一段的设置（%%{…}%%）删掉字、不删行。
  let inside = false;
  left = left.map(([line, n]) => {
    let out = '';
    for (let i = 0; i < line.length;) {
      if (line.startsWith(inside ? '}%%' : '%%{', i)) {
        inside = !inside;
        i += 3;
      } else {
        if (!inside) out += line[i];
        i += 1;
      }
    }
    return [out, n];
  });
  // 删一行注释时，紧挨在上面的空行也一起删掉。
  const isNote = (line: string): boolean => /^\s*%%(?!\{)[^\n]+/.test(line);
  const full: [string, number][] = [];
  let blanks: [string, number][] = [];
  for (const one of left) {
    if (one[0].trim() === '') blanks.push(one);
    else {
      if (!isNote(one[0])) full.push(...blanks, one);
      blanks = [];
    }
  }
  while (full.length > 0 && full[0]![0].trim() === '') full.shift();
  return full;
}

const SHAPE_TOKEN = /^(?:PS|PE|SQS|SQE|DIAMOND_START|DIAMOND_STOP)$/;

export function say(error: unknown, source: string): Trouble {
  const { name = '', message = String(error), hash = {} } = (error ?? {}) as Thrown;
  const left = kept(source);
  if (left.length === 0) return { line: null, words: '这一段图还是空的。' };
  if (/Edge limit|Maximum text size/i.test(message)) return { line: null, words: TOO_BIG };
  if (/YAMLException/.test(name) || /beginning with ---/.test(message)) return { line: source.split('\n').findIndex((one) => one.trim() === '---') + 1, words: '开头两行 --- 中间的设置写坏了。' };
  if (/No diagram type detected/.test(message)) return { line: left[0]![1], words: `不认识「${left[0]![0].trim().slice(0, 20)}」，第一行要写图的种类，比如 flowchart TD。` };
  if (/only be one root|only one root/.test(message)) {
    const root = /\("(.+?)"\)/.exec(message)?.[1] ?? '';
    return { line: (root && left.findLast(([line]) => line.includes(root))?.[1]) || null, words: `「${root}」没有缩进，导图只能有一个中心。` };
  }

  const last = left.length;
  const told = hash.loc?.first_line ?? Number(/(?:error on line|on line) (\d+)/i.exec(message)?.[1] ?? NaN);
  // 不是语法的错：是 Mermaid 自己没画成，不说人写错了。
  if (!Number.isFinite(told) && !hash.token && !/parse|syntax|lexical|invalid|expect/i.test(message)) return { line: null, words: FAILED };
  const row = Number.isFinite(told) ? left[Math.min(Math.max(1, told), last) - 1] : undefined;
  const text = row?.[0].trim() ?? '';
  const at = (words: string): Trouble => ({ line: row?.[1] ?? null, words });
  const { token, expected } = hash;
  if (token === 'end' || (/\bend$/.test(text) && /got 'end'/.test(message))) return at('end 是收尾用的词，不能当名字，换一个或加引号。');
  if (SHAPE_TOKEN.test(String(token))) return at(`字里有「${hash.text}」，要给这几个字加上英文引号。`);
  if (/[：；，（）【】“”]/.test(text.replace(/"[^"]*"/g, '')) && !text.includes(':')) return at('用了中文标点，换成英文的。');
  if (((token === 1 || /EOF/.test(String(token))) && told > last) || /EOF_IN_STRUCT/.test(String(token))) return at(expected?.some((one) => one.includes("'end'")) ? '到这里还没写完，少一个 end。' : '到这里还没写完，括号没关上。');
  if ((text.match(/"/g)?.length ?? 0) % 2 === 1) return at('少了一个引号。');
  if (expected?.some((one) => /^'(?:SQE|PE|DIAMOND_STOP)'$/.test(one))) return at('括号没关上。');
  if (/unexpected character/.test(message)) return at(`「${/->([\s\S]+?)<-/.exec(message)?.[1] ?? text.slice(0, 10)}」这里写得不对，中文名字常要加英文引号。`);
  return at('这里写得不对，画不出来。');
}

export const FAILED = '这张图画不出来。';
export const TOO_BIG = '这张图太大，先不画。';
export const REACHES_OUT = '图里引了外面的图片或样式，这里不去取，所以不画。';
