// 阴影、高光要用的底图：拿没裁的那张缩 8 倍，把那一层底下的几层合一次，再过一遍引导滤波（tone.mjs 的 around）。页面和后台跑同一份，不引 node: 模块。
// 只看底下的层，和那一层自己的杆、透明度、圈都无关。画的时候怎么从画布找到底图上的一处，在 scene.mjs。
import { render } from './core.mjs';
import { layersOf, shown, wantsBase } from './doc.mjs';
import { scene } from './scene.mjs';
import { around } from './tone.mjs';

/** 底图缩到几分之一。料要的是这一档：照片 `⌈宽 ÷ 8⌉ × ⌈高 ÷ 8⌉` 整张，没裁过；字和小图照缩 8 倍各取一份。 */
export const BASE_N = 8;

/**
 * 画 `only` 说的那几层（不给就是全画），要先备好哪几层的底图：从下往上，[层…]。
 * 哪一层自己要，见 doc.mjs 的 wantsBase。上面那层的底图里有下面那层，所以下面那层要的也在里面，哪怕这回不画它。
 */
export function needing(documents, only = () => true) {
  const all = layersOf(documents).filter((layer) => wantsBase(documents, layer));
  return all.slice(0, all.findLastIndex((layer) => only(layer)) + 1);
}

/**
 * 层编号 → 底图 { w, h, a, b, key }，Map，交给 `scene` 的 `bases`。`only` 见 needing。
 * - `pieceOf(层)`：缩 8 倍的料，写法和 `scene` 的一样；照片可以回切好的几块。只给认准的：没到的回 null，不许拿别的档、旧的字顶着。
 * - `maskOf(层)`：和 `scene` 的一样，按像素存的圈要它。
 *   底下有一样没到，这一层和它上面的都不做，不在回的那份里：没有半张的底图。
 * - `was`：上回回的那一份。底下画的一样没变（`key` 是那份合成单子，每份料连它是哪一份一起认），就还是原来那个对象，不重算。
 */
export function basesOf(documents, how) {
  const steps = basing(documents, how);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** 一样的活，做完一层停一下，交出做到几成；全做完了回那份 Map。后台用它：几十层叠着要算好几秒，半路要看有没有喊停。 */
export function* basing(documents, { pieceOf, maskOf = () => null, only, was }) {
  const { w, h } = documents.get('canvas'), whole = Math.ceil(w / BASE_N) * Math.ceil(h / BASE_N), layers = layersOf(documents), pieces = new Map(), made = new Map();
  const arrived = (layer) => {
    if (!pieces.has(layer.id)) pieces.set(layer.id, pieceOf(layer));
    return pieces.get(layer.id);
  };
  const came = (layer) => {
    if (layer.area?.type === 'pixels' && shown(documents, layer) && !maskOf(layer)) return false;
    if (layer.kind === 'adjust' || layer.hidden) return true;
    const got = [arrived(layer) ?? []].flat();
    return layer.kind === 'photo' ? got.reduce((sum, piece) => sum + piece.w * piece.h, 0) === whole : got.length > 0;
  };
  const wanted = needing(documents, only);
  for (const { id } of wanted) {
    const under = new Set(layers.slice(0, layers.findIndex((layer) => layer.id === id)));
    if (![...under].every(came)) break;
    const below = new Set([...under].map((layer) => layer.id)), [doc, get] = scene(documents, { n: BASE_N, only: (layer) => below.has(layer.id), pieceOf: arrived, maskOf, bases: made });
    const key = JSON.stringify(doc), old = was?.get(id);
    made.set(id, old?.key === key ? old : { ...around({ w: doc.w, h: doc.h, data: render(doc, get, 0, 0, doc.w, doc.h) }), key });
    yield made.size / wanted.length;
  }
  return made;
}
