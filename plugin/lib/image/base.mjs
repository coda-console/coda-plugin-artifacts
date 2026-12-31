// 阴影、高光要用的底图：拿没裁的那张缩 8 倍，把那一层底下的几层合一次，再过一遍引导滤波（tone.mjs 的 around）。页面和后台跑同一份，不引 node: 模块。
// 只看底下的层，和那一层自己的杆、透明度、圈都无关。画的时候怎么从画布找到底图上的一处，在 scene.mjs。
import { render } from './core.mjs';
import { layersOf, shown } from './doc.mjs';
import { scene } from './scene.mjs';
import { around, usesBase } from './tone.mjs';

/** 底图缩到几分之一。料要的是这一档：照片 `⌈宽 ÷ 8⌉ × ⌈高 ÷ 8⌉` 整张，没裁过；字和小图照缩 8 倍各取一份。 */
export const BASE_N = 8;

/**
 * 画 `only` 说的那几层（不给就是全画），要先备好哪几层的底图：从下往上，[层…]。
 * 阴影或高光不是 0、没藏着、圈着的东西没停用、不是全透明的才要。上面那层的底图里有下面那层，所以下面那层要的也在里面，哪怕这回不画它。
 */
export function needing(documents, only = () => true) {
  const all = layersOf(documents).filter((layer) => layer.kind === 'adjust' && usesBase(layer.adjust) && layer.opacity !== 0 && shown(documents, layer));
  return all.slice(0, all.findLastIndex((layer) => only(layer)) + 1);
}

/**
 * 层编号 → 底图 { w, h, a, b, key }，Map，交给 `scene` 的 `bases`。`only` 见 needing。
 * - `pieceOf(层)`：缩 8 倍的料，写法和 `scene` 的一样；照片可以回切好的几块。只给认准的：没到的回 null，不许拿别的档、旧的字顶着。
 *   底下有一样没到，这一层和它上面的都不做，不在回的那份里：没有半张的底图。
 * - `was`：上回回的那一份。底下画的一样没变（`key` 是那份合成单子，每份料连它是哪一份一起认），就还是原来那个对象，不重算。
 */
export function basesOf(documents, { pieceOf, only, was }) {
  const { w, h } = documents.get('canvas'), whole = Math.ceil(w / BASE_N) * Math.ceil(h / BASE_N), layers = layersOf(documents), pieces = new Map(), made = new Map();
  const arrived = (layer) => {
    if (!pieces.has(layer.id)) pieces.set(layer.id, pieceOf(layer));
    return pieces.get(layer.id);
  };
  const came = (layer) => {
    if (layer.kind === 'adjust' || layer.hidden) return true;
    const got = [arrived(layer) ?? []].flat();
    return layer.kind === 'photo' ? got.reduce((sum, piece) => sum + piece.w * piece.h, 0) === whole : got.length > 0;
  };
  for (const { id } of needing(documents, only)) {
    const under = new Set(layers.slice(0, layers.findIndex((layer) => layer.id === id)));
    if (![...under].every(came)) break;
    const below = new Set([...under].map((layer) => layer.id)), [doc, get] = scene(documents, { n: BASE_N, only: (layer) => below.has(layer.id), pieceOf: arrived, bases: made });
    const key = JSON.stringify(doc), old = was?.get(id);
    made.set(id, old?.key === key ? old : { ...around({ w: doc.w, h: doc.h, data: render(doc, get, 0, 0, doc.w, doc.h) }), key });
  }
  return made;
}
