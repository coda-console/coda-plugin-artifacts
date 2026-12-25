// 已修改（Coda Artifacts）：新增文件。在框里就地换几处的字、属性、样式块，能整个还原。见 vendor/open-artifacts/CHANGES.md。
/**
 * 哪几处、换成什么由 `plugin/lib/html/patch.mjs` 算。一批里有一处对不上（网页自己改过、不在了、不止一份），就一处都不换。
 * `class` 和行内样式网页常常自己加东西，只动要换的那几项，别的留着。
 */
import type { Change } from './inside-talk.ts';
import { attr, create, dataOf, drop, dropAttr, firstChild, insertBefore, isElement, isText, localName, makeText, nextSibling, setAttr, setData } from './inside-dom.ts';
import { stampOf } from './inside-find.ts';

/** 换上一处；回答怎么还原。 */
type Undo = () => void;
type Plan = () => Undo;

/** 第 `gap` 个空当里的字：带编号的下一层和注释是界线，脚本加进来的不算。有两段以上的说不准，回答 undefined。 */
function wordsAt(el: Element, gap: number): { text: Text | null; before: Node | null } | undefined {
  let at = 0;
  let text: Text | null = null;
  let kid = firstChild(el);
  for (; kid; kid = nextSibling(kid)) {
    if (isText(kid)) {
      if (at !== gap || dataOf(kid) === '') continue;
      if (text) return undefined;
      text = kid;
    } else if (!isElement(kid) || stampOf(kid) >= 0) {
      if (at === gap) break;
      at += 1;
    }
  }
  return at === gap ? { text, before: kid } : undefined;
}

function planWords(el: Element, gap: number, from: string, to: string): Plan | null {
  const found = wordsAt(el, gap);
  if (!found || (found.text ? dataOf(found.text) : '') !== from) return null;
  return () => {
    let { text } = found;
    const made = text === null;
    if (!text) {
      text = makeText(document, to);
      insertBefore(el, text, found.before);
    } else setData(text, to);
    const put = text;
    return () => {
      if (dataOf(put) !== to) return; // 网页自己又改过，听它的
      if (made) drop(put);
      else setData(put, from);
    };
  };
}

const put = (el: Element, name: string, value: string | null): void => (value === null ? dropAttr(el, name) : setAttr(el, name, value));
const tokens = (text: string | null): string[] => (text ?? '').split(/\s+/).filter(Boolean);

/** `class`：去掉不要的，加上新的。 */
function mergeClass(now: string | null, from: string | null, to: string | null): string {
  const [old, next] = [tokens(from), tokens(to)];
  const kept = tokens(now).filter((one) => !old.includes(one) || next.includes(one));
  return [...kept, ...next.filter((one) => !old.includes(one) && !kept.includes(one))].join(' ');
}

/** 行内样式：只动两边不一样的那几项。 */
function mergeStyle(now: string | null, from: string | null, to: string | null): string {
  const read = (text: string | null): CSSStyleDeclaration => {
    const probe = create('i');
    setAttr(probe, 'style', text ?? '');
    return probe.style;
  };
  const [live, old, next] = [read(now), read(from), read(to)];
  const same = (name: string): boolean => old.getPropertyValue(name) === next.getPropertyValue(name) && old.getPropertyPriority(name) === next.getPropertyPriority(name);
  for (const name of [...old]) if (!same(name) && !next.getPropertyValue(name)) live.removeProperty(name);
  for (const name of [...next]) if (!same(name)) live.setProperty(name, next.getPropertyValue(name), next.getPropertyPriority(name));
  return live.cssText;
}

function planAttr(el: Element, name: string, from: string | null, to: string | null): Plan | null {
  const merge = name === 'class' ? mergeClass : name === 'style' ? mergeStyle : null;
  if (!merge && attr(el, name) !== from) return null;
  return () => {
    const was = attr(el, name);
    put(el, name, !merge || was === from ? to : merge(was, from, to));
    const mine = attr(el, name);
    return () => {
      const is = attr(el, name);
      if (is === mine) put(el, name, was);
      else if (merge) put(el, name, merge(is, to, from));
    };
  };
}

export function createPatcher(copies: (n: number) => Element[]) {
  let undos: Undo[] = [];
  const revert = (): void => {
    for (const undo of undos.reverse()) undo();
    undos = [];
  };
  return {
    /** 上一次试的先还原，再换上这一批；换不上回答 false，这时是没试过的样子。 */
    apply(changes: Change[]): boolean {
      revert();
      const plans: Plan[] = [];
      for (const change of changes) {
        const [el, more] = copies(change.n);
        if (!el || more || localName(el) !== change.tag) return false;
        const plan = 'gap' in change ? planWords(el, change.gap, change.from, change.to) : planAttr(el, change.name, change.from, change.to);
        if (!plan) return false;
        plans.push(plan);
      }
      for (const plan of plans) undos.push(plan());
      return true;
    },
    settle(): void {
      undos = [];
    },
  };
}
