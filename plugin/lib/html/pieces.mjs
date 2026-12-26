// 网页里一行常写着好几条声明、好几个属性，甚至整份挤成一行：「采纳」挑哪些是拨过的控件管的时候，按这里切出来的一段段认
// （proposal/reach.mjs），不按整行。认段要用的几样网页自己的东西都在这里，归法本身不认识网页。
//
// `;`、`{`、`}`、引号、`>` 各自单独一段（接哪几段都不会少掉一个分号、花括号、引号），`<`、样式注释开头前面和结尾后面、
// 下一个属性前面也切；这些前面和行尾的空白另算一段，值后面跟没跟空格不算改了值。不管它是不是在字符串、注释、data: 地址、
// 脚本里：多切一刀只是段更碎一点；少切一刀会把没拨的和拨过的捆在一起写进去。
import { pulled } from './pulled.mjs';

const CUT = /(?<=[;{}"'>]|\*\/)|(?=[;{}"'><]|\/\*)|(?<!\s)(?=\s+(?:[;{}"'><]|\/\*|$|[^\s"'<>;{}=/]+=))/;

// 声明那一段管的是哪个属性（`padding: 4px` 是 padding）；不像声明的回答 ''。
const property = (piece) => /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:/.exec(piece)?.[1] ?? '';

export const pieces = Object.freeze({
  /** 这一次拨动了的要写的东西都在归好的那一份里（见 pulled.mjs）。 */
  pulled,
  /** 一行（不带换行符）切成的几段，拼回去一个字不差。 */
  split: (line) => line.split(CUT),
  /** 去掉值的样子：冒号后面的值不算。拨控件只换值，两边这一串本来就一样。 */
  shape: (piece) => piece.replace(/:[^;{}<>"'\n]*/g, ':'),
  /** 两段写的是不同的属性：认不成一个。 */
  clash: (one, other) => property(one) !== '' && property(other) !== '' && property(one) !== property(other),
  /** 人也在同一处添了东西时还接得住的几段：带着自己分号的声明，或者花括号配得上的整条规则。 */
  standsAlone(group) {
    const depth = group.reduce((open, piece) => (piece === '{' ? open + 1 : piece === '}' && open >= 0 ? open - 1 : open), 0);
    return depth === 0 && (group[0] === ';' || group.at(-1) === ';' || group.at(-1) === '}');
  },
});
