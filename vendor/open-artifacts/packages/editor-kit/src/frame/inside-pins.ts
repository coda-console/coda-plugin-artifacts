// 已修改（Coda Artifacts）：新增文件。标记摆在哪：框里的手照它画，外面照它算出标记占着哪一块（贴着选中的条要让开）。见 vendor/open-artifacts/CHANGES.md。
/** 标记的中心离那样东西右上角多少：一整样的在外面、齐着顶。 */
export const OUT = { x: 17, y: 1 };
/** 说的是几个字的：在这几个字的右上，尖角在左下。后面多半还有字，齐着顶会盖住它们。 */
export const ABOVE = { x: 13, y: -14 };
/** 摆到一起了，一个比一个低这么多。 */
export const STACK = 30;
/** 多选时打的勾，中心离那样东西右上角多少；连白边半径多大（空处的圆点也这么大）。画和认都照它。 */
export const TICK = { x: 3, y: -3, r: 12 };
